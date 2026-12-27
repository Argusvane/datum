import type { FormSigningSettings } from "@argusvane/datum-submissions";
import { describe, expect, it } from "vitest";

import type { Answer } from "./helpers/passkey-book.js";
import { runOnPasskeyHost, type HostRun, type PasskeyHostOptions } from "./helpers/passkey-host.js";

// The TypeScript submissions service behind the routes a host has, held to the kit's signature cases as the Spring Boot
// example is: the fixture form takes no signature (SUB-14), and its copy takes one under `signing` (PKY-09 onwards). The
// signing block says `told`, which is the form's own unless a test makes the two differ.
const run = (
  signing: FormSigningSettings,
  told: FormSigningSettings = signing,
  answered: (status: number, body: unknown) => Answer = (status, body) => [status, body],
  off?: string
): Promise<HostRun> =>
  runOnPasskeyHost(
    {
      ...{ signing, told },
      answered: ({ route, answer }) => (route === "submissions" ? answered(...answer) : answer),
      ...(off === undefined ? {} : { off })
    },
    off === undefined ? "SUB-14,PKY-09" : "PKY-09"
  );

const STATEMENT = "I confirm that these answers are mine.";

describe("the signature cases against the TypeScript submissions service", () => {
  it.each([
    ["required, over a statement", { mode: "required", statement: STATEMENT }],
    ["optional", { mode: "optional" }],
    ["over the submission alone", { mode: "optional", scope: "submission", statement: STATEMENT }],
    ["over the values alone", { mode: "required", scope: "values" }]
  ] as const)("passes a form whose signature is %s", async (_what, signing) => {
    const result = await run(signing);
    expect(result.statuses, result.out).toEqual(["SUB-14:PASS", "PKY-09:PASS"]);
    expect(result.code).toBe(0);
  });

  it.each([
    ["the form's scope is another", { mode: "required", scope: "values" }, { mode: "required" }],
    ["the form's statement is another", { mode: "required", statement: "Other." }, { mode: "required" }],
    ["the form takes none", { mode: "off" }, { mode: "optional" }],
    ["the form requires none", { mode: "optional" }, { mode: "required" }]
  ] as const)("fails a host whose signing block says otherwise: %s", async (_what, signing, told) => {
    const result = await run(signing, told);
    expect(result.statuses, result.out).toEqual(["SUB-14:PASS", "PKY-09:FAIL"]);
  });

  it.each([
    ["/api/submissions", "the submissions route is off"],
    ["/api/submissions/validate", "the validate route is off"]
  ])("skips PKY-09 where %s is not served", async (route, message) => {
    const result = await run({ mode: "required" }, undefined, undefined, route);
    expect(result.out).toContain(message);
    expect(result.statuses, result.out).toEqual(["PKY-09:SKIP"]);
  });

  it.each([
    ["signature.stale", "another scope: expected HTTP 409"],
    ["signature.unknown", "a passkey nobody has: expected HTTP 422"],
    ["signature.required", "unsigned: expected HTTP 422"]
  ])("fails a host that takes what is %s", async (code, message) => {
    const result = await run({ mode: "required" }, undefined, (status, body) =>
      JSON.stringify(body).includes(code) ? [200, {}] : [status, body]
    );
    expect(result.out).toContain(message);
    expect(result.statuses).toContain("PKY-09:FAIL");
  });
});

/** The cases from PKY-10 on, which sign with the kit's own passkey. */
const SIGNED = Array.from({ length: 18 }, (_none, at) => `PKY-${at + 10}`);
const OWNERS: PasskeyHostOptions = {
  signing: { mode: "required", statement: STATEMENT },
  userVerification: "required",
  register: true,
  otherForm: "datum-tck-other-signing-form",
  limits: { form: 100, address: 600 },
  dryRun: true
};
/** What the package itself holds a signature to. */
const PACKAGE_FLAGS = ["--passkey-owners", "--signing-window", "600"];
const OWNERS_FLAGS = [
  ...[...PACKAGE_FLAGS, "--passkey-flood"],
  ...["--revoke-path", "/revoke", "--other-signing-form", "datum-tck-other-signing-form"]
];
/** The cases on what the package leaves to its host: revoking, a second form, the end of a challenge, the limits. */
const HOSTS_OWN = ["PKY-23", "PKY-24", "PKY-25", "PKY-26", "PKY-27"];
/** A challenge that PKY-25 can wait for the end of; the other cases have no use for one so short. */
const SHORT: Partial<PasskeyHostOptions> = { lifetime: 2 };
/** A test that runs PKY-25 several times waits for that many challenges to end. */
const WAITS = 30_000;
const ownersOf = (id: string): PasskeyHostOptions => ({ ...OWNERS, ...(id === "PKY-25" ? SHORT : {}) });
const all = (skipped: Record<string, true> = {}): string[] =>
  SIGNED.map((id) => `${id}:${skipped[id] === true ? "SKIP" : "PASS"}`);

describe("the cases signed with the kit's passkey against the TypeScript submissions service", () => {
  it.each([
    ["required, over a statement", { mode: "required", statement: STATEMENT }],
    ["optional", { mode: "optional" }],
    ["over the submission alone", { mode: "optional", scope: "submission", statement: STATEMENT }],
    ["over the values alone", { mode: "required", scope: "values" }]
  ] as const)("passes a form whose signature is %s", async (_what, signing) => {
    const result = await runOnPasskeyHost({ signing }, SIGNED.join(","), PACKAGE_FLAGS);
    const absent = ["PKY-19", ...HOSTS_OWN].map((id) => [id, true as const]);
    const skipped = Object.fromEntries(absent) as Record<string, true>;
    if (signing.mode === "optional") skipped["PKY-18"] = true;
    expect(result.statuses, result.out).toEqual(all(skipped));
    expect(result.code).toBe(0);
    expect(result.left).toBe(0);
    expect(result.out).toContain("the dry run is off");
  });

  it("skips the rules no flag says the host has", async () => {
    const flagged = ["PKY-20", "PKY-21", ...HOSTS_OWN];
    const result = await runOnPasskeyHost({ signing: { mode: "required" } }, flagged.join(","));
    expect(result.statuses, result.out).toEqual(flagged.map((id) => `${id}:SKIP`));
    expect(result.out).toContain("the host does not check a passkey's owner (--passkey-owners)");
    expect(result.out).toContain("the host names no signing window (--signing-window)");
    expect(result.out).toContain("the host names no route that revokes a passkey (--revoke-path)");
    expect(result.out).toContain("the host names no other form that makes passkeys (--other-signing-form)");
    expect(result.out).toMatch(/a challenge of this host holds (299|300) s: this case waits 30 s at most/);
    expect(result.out).toContain("the host's limits are not the passkeys cases' to spend (--passkey-flood)");
  });

  it("passes the dry run where the host has one", async () => {
    const result = await runOnPasskeyHost({ signing: { mode: "optional" }, dryRun: true }, "PKY-19");
    expect(result.statuses, result.out).toEqual(["PKY-19:PASS"]);
  });

  it.each([false, true])(
    "passes every case, visitors may sign: %s",
    async (anonymous) => {
      const result = await runOnPasskeyHost({ ...OWNERS, ...SHORT, anonymous }, SIGNED.join(","), OWNERS_FLAGS);
      expect(result.statuses, result.out).toEqual(all());
      expect(result.left).toBe(0);
    },
    WAITS
  );

  it("passes the browser without passkeys where the form accepts it", async () => {
    const signing = { mode: "required", unavailable: "accept" } as const;
    const result = await runOnPasskeyHost({ signing }, "PKY-18");
    expect(result.statuses, result.out).toEqual(["PKY-18:PASS"]);
  });

  it("skips what it cannot sign for where the submissions route is off", async () => {
    const result = await runOnPasskeyHost({ signing: { mode: "required" }, off: "/api/submissions" }, SIGNED.join(","));
    expect(result.out).toContain("the submissions route is off");
    expect(result.statuses, result.out).toEqual(SIGNED.map((id, at) => `${id}:${at < 4 ? "PASS" : "SKIP"}`));
  });

  it.each([
    ["behind", -5_000],
    ["ahead of", 3_600_000]
  ])(
    "PKY-25 waits by the host's clock where that is %s the kit's",
    async (_what, clockAhead) => {
      const result = await runOnPasskeyHost({ ...OWNERS, ...SHORT, clockAhead }, "PKY-25", OWNERS_FLAGS);
      expect(result.statuses, result.out).toEqual(["PKY-25:PASS"]);
    },
    WAITS
  );

  // Every refusal a case waits for, turned into a 200 one at a time: the case must see each of them.
  it.each([
    ["PKY-10", 7],
    ["PKY-11", 8],
    ["PKY-12", 2],
    ["PKY-13", 8],
    ["PKY-14", 3],
    ["PKY-15", 15],
    ["PKY-16", 2],
    ["PKY-17", 2],
    ["PKY-18", 3],
    ["PKY-20", 3],
    ["PKY-21", 2],
    ["PKY-22", 2],
    ["PKY-23", 4],
    ["PKY-24", 1],
    ["PKY-25", 2]
  ] as const)(
    "%s fails a host that takes any one of the %i requests it refuses",
    async (id, refusals) => {
      const taking = async (which: number): Promise<{ result: HostRun; seen: number }> => {
        let seen = 0;
        const result = await runOnPasskeyHost(
          {
            ...ownersOf(id),
            answered: ({ route, answer }) => {
              // The runner's request for "/" and the case's own probe of the submissions route (415) are no rule of it.
              if (answer[0] < 400 || answer[0] === 415 || route === "/") return answer;
              seen += 1;
              return seen === which ? [200, {}] : answer;
            }
          },
          id,
          OWNERS_FLAGS
        );
        return { result, seen };
      };
      const good = await taking(0);
      expect(good.result.statuses, good.result.out).toEqual([`${id}:PASS`]);
      expect(good.seen).toBe(refusals);
      for (let which = 1; which <= refusals; which += 1) {
        const { result } = await taking(which);
        expect(result.statuses, `refusal ${which}: ${result.out}`).toEqual([`${id}:FAIL`]);
        expect(result.left, `refusal ${which}: passkeys left`).toBe(0);
        expect(result.code).toBe(1);
      }
    },
    WAITS
  );

  /** The answer with these members of its body changed. */
  const but = ([status, body]: Answer, changed: object): Answer => [status, { ...(body as object), ...changed }];
  /** The answer with these members of each listed passkey changed. */
  const each = ([status, body]: Answer, changed: object): Answer => {
    const { passkeys } = body as { passkeys: object[] };
    return [status, { ...(body as object), passkeys: passkeys.map((entry) => ({ ...entry, ...changed })) }];
  };

  it.each<[string, string, string, Partial<PasskeyHostOptions>]>([
    [
      "PKY-10",
      "excludes no passkey",
      "the next challenge does not exclude the passkey",
      {
        answered: ({ route, answer }) =>
          route.endsWith("/challenge") ? but(answer, { excludeCredentials: [] }) : answer
      }
    ],
    [
      "PKY-10",
      "answers a registration with another key",
      "the registration: publicKey",
      { answered: ({ route, answer }) => (route.endsWith("/register") ? but(answer, { publicKey: "AA==" }) : answer) }
    ],
    [
      "PKY-10",
      "says a new passkey was used",
      "a passkey never used: lastUsed",
      {
        answered: ({ route, answer }) =>
          route.endsWith("/passkeys") ? each(answer, { lastUsed: "2026-01-01T00:00:00Z" }) : answer
      }
    ],
    [
      "PKY-10",
      "lists a member no document names",
      "the members of the person's list",
      { answered: ({ route, answer }) => (route.endsWith("/passkeys") ? each(answer, { counter: 1 }) : answer) }
    ],
    [
      "PKY-10",
      "lists everyone's passkeys",
      "the other person's list has the passkey",
      { broken: "lists-everyones-passkeys" }
    ],
    ["PKY-12", "lists a deleted passkey", "a deleted passkey is listed", { broken: "lists-removed-passkeys" }],
    [
      "PKY-12",
      "says an unused passkey was kept",
      "the status",
      { answered: ({ method, answer }) => (method === "DELETE" ? but(answer, { status: "removed" }) : answer) }
    ],
    [
      "PKY-13",
      "gives a time in milliseconds",
      "expires is not in epoch seconds",
      {
        answered: ({ route, answer }) =>
          route.endsWith("/check-challenge") ? but(answer, { expires: Date.now() }) : answer
      }
    ],
    [
      "PKY-13",
      "asks for any passkey",
      "allowCredentials is not the one passkey",
      {
        answered: ({ route, answer }) =>
          route.endsWith("/check-challenge") ? but(answer, { allowCredentials: [] }) : answer
      }
    ],
    [
      "PKY-13",
      "asks for less verification than it wants",
      "without user verification: expected HTTP 200",
      {
        answered: ({ route, answer }) =>
          route.endsWith("/check-challenge") ? but(answer, { userVerification: "preferred" }) : answer
      }
    ],
    ...(
      [
        ["PKY-13", "believes the origin beside a signature", "from another origin", "believes-the-origin-label"],
        ["PKY-15", "believes the origin beside a signature", "another origin", "believes-the-origin-label"],
        ["PKY-13", "believes the rpId beside a signature", "for another relying party", "believes-the-rp-id-label"],
        ["PKY-15", "believes the rpId beside a signature", "another relying party", "believes-the-rp-id-label"]
      ] as const
    ).map(([id, what, message, broken]): [string, string, string, Partial<PasskeyHostOptions>] => [
      id,
      what,
      `${message}: expected HTTP 422`,
      { broken }
    ]),
    ...(
      [
        ["PKY-13", "moves a counter on what it refused", "a good assertion", "counts-refused-signatures"],
        ["PKY-15", "moves a counter on what it refused", "as it should be", "counts-refused-signatures"],
        ["PKY-13", "refuses a counter of 0", "a passkey that keeps no counter", "refuses-a-counter-of-zero"],
        ["PKY-14", "refuses a counter of 0", "a passkey that keeps no counter, again", "refuses-a-counter-of-zero"]
      ] as const
    ).map(([id, what, message, broken]): [string, string, string, Partial<PasskeyHostOptions>] => [
      id,
      what,
      `${message}: expected HTTP 200`,
      { broken }
    ]),
    ...(["PKY-13", "PKY-14"] as const).map((id): [string, string, string, Partial<PasskeyHostOptions>] => [
      id,
      "does not say when a passkey was used",
      "the list's lastUsed is not ISO 8601",
      { answered: ({ route, answer }) => (route.endsWith("/passkeys") ? each(answer, { lastUsed: null }) : answer) }
    ]),
    [
      "PKY-14",
      "gives a receipt without a digest",
      "no digest",
      {
        answered: ({ route, answer }) =>
          route === "submissions" && answer[0] === 200 ? but(answer, { digest: "" }) : answer
      }
    ],
    [
      "PKY-16",
      "says a passkey a submission names was deleted",
      "the status of a passkey a stored submission names",
      { answered: ({ method, answer }) => (method === "DELETE" ? but(answer, { status: "deleted" }) : answer) }
    ],
    ["PKY-16", "lists a removed passkey", "a removed passkey is listed", { broken: "lists-removed-passkeys" }],
    [
      "PKY-17",
      "wants a verification its block does not ask for",
      "a signature without user verification: expected HTTP 200",
      { told: { ...OWNERS.signing, userVerification: "preferred" } }
    ],
    [
      "PKY-18",
      "refuses the browser its block accepts",
      "a browser without passkeys: expected HTTP 200",
      { told: { ...OWNERS.signing, unavailable: "accept" } }
    ],
    [
      "PKY-19",
      "uses a signature up in a dry run",
      "the document delivered after its dry run",
      { broken: "dry-run-uses-up" }
    ],
    [
      "PKY-19",
      "rejects a good document in a dry run",
      "the outcome of a signed document",
      { answered: ({ route, answer }) => (route.endsWith("/test") ? but(answer, { outcome: "rejected" }) : answer) }
    ],
    [
      "PKY-19",
      "gives no verdict in a dry run",
      "no signature verdict",
      { answered: ({ route, answer }) => (route.endsWith("/test") ? but(answer, { signature: null }) : answer) }
    ],
    [
      "PKY-19",
      "accepts every dry run",
      "another scope: the outcome",
      {
        answered: ({ route, answer }) =>
          route.endsWith("/test") ? but(answer, { outcome: "accepted", signature: {} }) : answer
      }
    ],
    [
      "PKY-23",
      "does not say that a passkey was revoked",
      "the person's list: revoked",
      { answered: ({ route, answer }) => (route.endsWith("/passkeys") ? each(answer, { revoked: false }) : answer) }
    ],
    [
      "PKY-23",
      "offers a form a revoked passkey",
      "the form's list has a revoked passkey",
      { broken: "offers-revoked-passkeys" }
    ],
    [
      "PKY-23",
      "looks at a revoked passkey's token first",
      "a check with no challenge: expected HTTP 409",
      { broken: "looks-at-the-token-first" }
    ],
    [
      "PKY-24",
      "does not say where a passkey was made",
      "made at datum-tck-other-signing-form: formId",
      { answered: ({ route, answer }) => (route.endsWith("/passkeys") ? each(answer, { formId: null }) : answer) }
    ],
    [
      "PKY-24",
      "offers a form another form's passkey",
      "has a passkey made at datum-tck-other-signing-form",
      { broken: "offers-any-form-the-passkey" }
    ],
    [
      "PKY-24",
      "takes a passkey made at another form",
      "a passkey made at another form: expected HTTP 422",
      { broken: "signs-for-any-form" }
    ],
    [
      "PKY-25",
      "takes a challenge that has expired",
      "a registration that came too late: expected HTTP 400",
      { ...SHORT, broken: "takes-late-tokens" }
    ],
    ...(
      [
        ["PKY-26", "never says 429 for a check-challenge", "a check-challenge, after 120", "counts-no-check-challenge"],
        ["PKY-26", "counts before it knows the form", "expected HTTP 403", "counts-before-the-form-is-known"],
        ["PKY-26", "counts the account with a form", "a challenge for the account", "counts-an-account-with-a-form"],
        [
          "PKY-26",
          "looks at the token before its limit",
          "a registration at the form",
          "looks-at-a-registration-first"
        ],
        ["PKY-26", "names no time to come back", "Retry-After", "says-no-retry-after"],
        ["PKY-27", "counts what it has read", "a body over 64 KiB: expected HTTP 429", "counts-after-the-body"],
        ["PKY-27", "counts its routes apart", "a submission from the same address", "counts-the-routes-apart"],
        ["PKY-27", "names no time to come back", "Retry-After", "says-no-retry-after"]
      ] as const
    ).map(([id, what, message, broken]): [string, string, string, Partial<PasskeyHostOptions>] => [
      id,
      what,
      message,
      { broken }
    ]),
    // What is not throttled, answered as if it were.
    ...(
      [
        ["PKY-26", "throttles the check", "webauthn/passkeys/{id}/check", "/check"],
        ["PKY-26", "throttles the DELETE", "webauthn/passkeys/{id}", "the DELETE"],
        ["PKY-27", "throttles the check", "webauthn/passkeys/{id}/check", "/check"]
      ] as const
    ).map(([id, what, route, message]): [string, string, string, Partial<PasskeyHostOptions>] => {
      let limited = false;
      const answered: PasskeyHostOptions["answered"] = (exchange) => {
        limited ||= exchange.answer[0] === 429;
        return limited && exchange.route === route
          ? [429, { errors: [{ code: "flood", message: "Too many requests. Try again later." }] }]
          : exchange.answer;
      };
      return [id, what, message, { answered }];
    })
  ])("%s fails a host that %s", async (id, _what, message, changed) => {
    const result = await runOnPasskeyHost({ ...OWNERS, ...changed }, id, OWNERS_FLAGS);
    expect(result.statuses, result.out).toEqual([`${id}:FAIL`]);
    expect(result.out).toContain(message);
  });

  // PKY-12 and PKY-18 send nothing here that is taken but the registration, which every case needs; PKY-27 none at all.
  it.each(SIGNED.filter((id) => !["PKY-12", "PKY-18", "PKY-27"].includes(id)))(
    "%s fails a host that refuses the last request it takes",
    async (id) => {
      const posts = /register$|check$|submissions$|test$/;
      const failing = async (which: number): Promise<{ result: HostRun; seen: number }> => {
        let seen = 0;
        const result = await runOnPasskeyHost(
          {
            ...ownersOf(id),
            answered: ({ method, route, answer }) => {
              if (method !== "POST" || !posts.test(route) || answer[0] >= 400) return answer;
              seen += 1;
              return seen === which ? [422, { errors: [{ code: "signature.invalid" }] }] : answer;
            }
          },
          id,
          OWNERS_FLAGS
        );
        return { result, seen };
      };
      const { result, seen } = await failing(0);
      expect(result.statuses, result.out).toEqual([`${id}:PASS`]);
      expect(seen).toBeGreaterThan(0);
      const last = await failing(seen);
      expect(last.result.statuses, last.result.out).toEqual([`${id}:FAIL`]);
    },
    WAITS
  );
});
