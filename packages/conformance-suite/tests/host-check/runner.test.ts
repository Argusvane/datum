import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runHostCheckCli } from "../../src/host-check/cli.js";
import { decide, selectCases, SelectionError, type CapabilitySummary } from "../../src/host-check/runner.js";
import { controlValues, envelope, wrapped } from "../../src/host-check/fixtures.js";
import type { HostCheckReport } from "../../src/host-check/report.js";
import {
  errorEntry,
  dryRunReport,
  GOLDEN_CTL01_VALUES,
  startMockHost,
  stopsAttacks,
  type MockHost,
  type Leniency,
  type MockHostOptions,
  type SeenRequest
} from "./helpers/mock-host.js";

const hosts: MockHost[] = [];
afterEach(async () => {
  while (hosts.length > 0) await hosts.pop()?.close();
});

async function host(options: MockHostOptions = {}): Promise<MockHost> {
  const started = await startMockHost(options);
  hosts.push(started);
  return started;
}

async function check(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await runHostCheckCli(argv, {
    stdout: (text) => void (out += text),
    stderr: (text) => void (err += text)
  });
  return { code, out, err };
}

const ALL_N1 = "submissions,submissions-test,inspect,conventions,forms,data-sources,assets,flood";

describe("datum-host-check against a good host", () => {
  it("passes the 57 cases of the capabilities the mock serves, exit 0, and writes report.json and report.md", async () => {
    const good = await host({ pdf: "up" });
    const out = mkdtempSync(join(tmpdir(), "datum-host-check-report-"));
    try {
      const result = await check([
        "--endpoint",
        good.url,
        "--capabilities",
        `flood,${ALL_N1}`,
        "--header",
        "Authorization=Bearer secret-value",
        "--out",
        out
      ]);
      expect(result.code, result.out + result.err).toBe(0);
      expect(result.out).toContain("== PASS: 57 passed, 0 failed, 1 skipped");
      const report = JSON.parse(readFileSync(join(out, "report.json"), "utf8")) as HostCheckReport;
      expect(report.verdict).toBe("PASS");
      expect(report.summary).toMatchObject({ pass: 57, fail: 0, skip: 1 });
      // Flood last, whatever order --capabilities named it in; each group by @Order.
      expect(report.results.map((result) => result.id)).toEqual([
        "SUB-01",
        "SUB-02",
        "SUB-03",
        "SUB-04",
        "SUB-05",
        "SUB-06",
        "SUB-07",
        "SUB-08",
        "SUB-09",
        "SUB-10",
        "SUB-11",
        "SUB-12",
        "SUB-13",
        "SUB-14",
        "SUB-15",
        "SUB-16",
        "DRY-01",
        "DRY-02",
        "DRY-03",
        "DRY-04",
        "DRY-05",
        "DRY-06",
        "DRY-07",
        "INS-01",
        "INS-02",
        "INS-03",
        "INS-04",
        "INS-05",
        "CNV-01",
        "CNV-02",
        "CNV-03",
        "CNV-04",
        "CNV-05",
        "FRM-01",
        "FRM-02",
        "FRM-03",
        "FRM-04",
        "FRM-05",
        "FRM-06",
        "FRM-07",
        "FRM-08",
        "FRM-09",
        "FRM-10",
        "FRM-11",
        "DAT-01",
        "DAT-02",
        "DAT-03",
        "DAT-04",
        "AST-01",
        "AST-02",
        "AST-03",
        "AST-04",
        "AST-05",
        "AST-06",
        "FLD-01",
        "FLD-02",
        "FLD-03",
        "FLD-04"
      ]);
      expect(report.capabilities.map((summary) => summary.capability)).toEqual([
        "submissions",
        "submissions-test",
        "inspect",
        "conventions",
        "forms",
        "data-sources",
        "assets",
        "flood"
      ]);
      expect(report.host.preflight.ok).toBe(true);
      expect(report.results[0]?.exchanges[0]).toMatchObject({ method: "POST", path: "/api/submissions", status: 200 });
      expect(JSON.stringify(report)).not.toContain("secret-value");
      expect(report.host.headerNames.all).toEqual(["Authorization"]);
      const markdown = readFileSync(join(out, "report.md"), "utf8");
      expect(markdown).toContain("# Datum host check: PASS");
      expect(markdown).toContain("| FLD-01 |");
      // The flood case stopped at the first 429.
      const exchanges = report.results.find((result) => result.id === "FLD-01")?.exchanges ?? [];
      const flood = exchanges.filter((exchange) => exchange.path === "/api/submissions");
      expect(flood.at(-1)?.status).toBe(429);
      expect(flood.filter((exchange) => exchange.status === 429)).toHaveLength(1);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
    // The dot-segment spellings left the kit as written.
    const targets = good.seen.map((entry) => entry.target);
    expect(targets).toContain("/datum/assets/b1d2c3/sub/../datum-builder.js");
    expect(targets).toContain("/datum/assets/b1d2c3/%2e%2e/manifest.json");
    expect(targets).toContain("/api/forms/datum-security-suite@1/definition");
  });

  it("skips FRM-04 when the builder is on, and fails it when a host with the builder off serves the author's copy", async () => {
    const builderHost = await host({ builderEnabled: true });
    const skipped = await check([
      "--endpoint",
      builderHost.url,
      "--capabilities",
      "forms",
      "--builder-enabled",
      "--only",
      "FRM-04"
    ]);
    expect(skipped.out).toContain("SKIP FRM-04");
    const leaking = await host({
      fault: (request, response) => {
        if (
          request.method === "GET" &&
          request.target.startsWith("/api/forms/datum-security-suite/definition?public=false")
        ) {
          response.writeHead(200, { "Content-Type": "application/json", ETag: '"abc"' });
          response.end('{"id":"datum-security-suite"}');
          return true;
        }
        return false;
      }
    });
    const failed = await check(["--endpoint", leaking.url, "--capabilities", "forms", "--only", "FRM-04"]);
    expect(failed.code).toBe(1);
    expect(failed.out).toContain("FAIL FRM-04");
  });

  it("runs FRM-11 with the builder on: as a visitor without a build form, and for the author's copy too with one", async () => {
    const args = ["--capabilities", "forms", "--builder-enabled", "--only", "FRM-11"];
    const servesTheCurrent = (query: string): Promise<MockHost> =>
      host({
        builderEnabled: true,
        fault: (request, response) => {
          if (!request.target.includes(`${query}sha256=`)) return false;
          response.writeHead(200, { "Content-Type": "application/json", ETag: '"current"' });
          response.end("{}");
          return true;
        }
      });
    const good = await host({ builderEnabled: true });
    const passed = await check(["--endpoint", good.url, ...args]);
    expect(passed.code, passed.out).toBe(0);
    const open = await servesTheCurrent("?");
    const failed = await check(["--endpoint", open.url, ...args]);
    expect(failed.code).toBe(1);
    expect(failed.out).toMatch(/FAIL FRM-11[\s\S]*\?sha256=[0-9a-f]{64}: expected HTTP 400/);

    const build = [...args, "--build-form", "datum-security-suite"];
    const both = await check(["--endpoint", good.url, ...build]);
    expect(both.code, both.out).toBe(0);
    const author = await servesTheCurrent("?public=false&");
    const refused = await check(["--endpoint", author.url, ...build]);
    expect(refused.code).toBe(1);
    expect(refused.out).toMatch(/FAIL FRM-11[\s\S]*\?public=false&sha256=[0-9a-f]{64}: expected HTTP 400/);
  });

  it("fails FRM-05 on a host that answers a write as the builder does while it is off", async () => {
    const writing = await host({
      fault: (request, response) => {
        if (request.method !== "PUT") return false;
        response.writeHead(422, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        response.end('{"errors":[{"code":"definition.id.invalid","message":"No id."}]}');
        return true;
      }
    });
    const failed = await check(["--endpoint", writing.url, "--capabilities", "forms", "--only", "FRM-05"]);
    expect(failed.code).toBe(1);
    expect(failed.out).toContain("FAIL FRM-05");
    expect(failed.out).toMatch(/PUT \/forms\/datum-security-suite: expected HTTP 401/);
  });

  it("fails FLD-02 on a host without the address limit: every unparseable body is 400 bad_document", async () => {
    const open = await host({ addressLimit: 0 });
    const result = await check(["--endpoint", open.url, "--capabilities", "flood", "--only", "FLD-02"]);
    expect(result.code).toBe(1);
    expect(result.out).toContain("FAIL FLD-02");
    expect(result.out).toMatch(/expected HTTP 429/);
    const bodies = open.seen.filter(
      (entry) =>
        entry.method === "POST" &&
        entry.target === "/api/submissions" &&
        entry.body.toString() === "{" &&
        entry.headers["content-type"] === "application/json"
    );
    expect(bodies).toHaveLength(400);
  });

  it("fails FLD-01 on a host whose verify route does not count a file that is no PDF", async () => {
    const uncounted = await host({
      pdf: "up",
      fault: (request, response) => {
        if (request.target !== "/api/pdf/verify") return false;
        response.writeHead(400, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        response.end(JSON.stringify(coded("pdf.notAPdf", 400)));
        return true;
      }
    });
    const result = await check(["--endpoint", uncounted.url, "--capabilities", "flood", "--only", "FLD-01"]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/FAIL FLD-01[\s\S]*after 62 requests to \/pdf\/verify: expected HTTP 429/);
    const counted = await host({ pdf: "up" });
    expect((await check(["--endpoint", counted.url, "--capabilities", "flood"])).code).toBe(0);
  });

  it("fails FLD-01 on a host without a per-form limit, at the limits for a host whose sign-in is slow", async () => {
    const limits = { pdf: "up", addressLimit: 130 } as const;
    const unlimited = await host({ ...limits, floodLimit: Number.POSITIVE_INFINITY });
    const result = await check(["--endpoint", unlimited.url, "--capabilities", "flood", "--only", "FLD-01"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL FLD-01[\s\S]*after 120 submissions: expected HTTP 429/);
    const good = await host({ ...limits, floodLimit: 10 });
    const passed = await check(["--endpoint", good.url, "--capabilities", "flood"]);
    expect(passed.code, passed.out).toBe(0);
    expect(passed.out).toContain("4 passed, 0 failed, 0 skipped");
    // The last route FLD-01 asks has its 62 tries left inside the address limit, so a missing count shows there too.
    const posts = good.seen.filter(
      (entry) => entry.method === "POST" && entry.headers["content-type"] !== "text/plain"
    );
    const beforeVerify = posts.findIndex((entry) => entry.target === "/api/pdf/verify");
    expect(beforeVerify).toBeGreaterThan(0);
    expect(beforeVerify + 62).toBeLessThanOrEqual(limits.addressLimit);
  });

  it("fails FLD-03 on a host whose PDF routes look at the body before the address, and skips it when they are off", async () => {
    const early = await host({
      pdf: "up",
      fault: (request, response) => {
        if (request.target !== "/api/pdf" || request.body.length <= 1024 * 1024) return false;
        response.writeHead(413, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        response.end(JSON.stringify(coded("bad_document", 413)));
        return true;
      }
    });
    const result = await check(["--endpoint", early.url, "--capabilities", "flood"]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/FAIL FLD-03[\s\S]*a huge body from an address over its limit: expected HTTP 429/);
    const off = await host();
    const skipped = await check(["--endpoint", off.url, "--capabilities", "flood"]);
    expect(skipped.code).toBe(0);
    expect(skipped.out).toMatch(/SKIP FLD-03[\s\S]*the PDF routes are off/);
  });

  it.each([
    ["no-form-limit", /FAIL FLD-01[\s\S]*after 62 requests to \/inspect: expected HTTP 429/],
    ["own-form-count", /FAIL FLD-01[\s\S]*a dry run of the form whose limit the questions spent: expected HTTP 429/],
    ["no-address-limit", /FAIL FLD-04[\s\S]*after 400 questions that do not parse: expected HTTP 429/],
    ["address-read-only", /FAIL FLD-04[\s\S]*after 400 questions that do not parse: expected HTTP 429/]
  ] as const)("fails a host whose inspect route is counted wrongly: %s", async (inspectFlaw, message) => {
    const flawed = await host({ inspectFlaw });
    const result = await check(["--endpoint", flawed.url, "--capabilities", "flood"]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(message);
  });

  it("signs in only on the questions and the dry run, on a host that keeps them for a person", async () => {
    // The routes an application may keep for its form authors, refused before the limits count the request.
    const authors = ["/api/inspect", "/api/submissions/test"];
    const guarded = await host({
      pdf: "up",
      fault: (request, response) => {
        if (!authors.includes(request.target) || request.headers.authorization === "Bearer ada") return false;
        response.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        response.end(JSON.stringify(coded("unauthorized", 401)));
        return true;
      }
    });
    const person = ["--person-header", "Authorization=Bearer ada"];
    const result = await check(["--endpoint", guarded.url, "--capabilities", "flood", ...person]);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("4 passed, 0 failed, 0 skipped");
    const posts = guarded.seen.filter((entry) => entry.method === "POST");
    const signedIn = posts.filter((entry) => entry.headers.authorization !== undefined);
    expect([...new Set(signedIn.map((entry) => entry.target))].sort()).toEqual(authors);
    expect(posts.filter((entry) => authors.includes(entry.target))).toEqual(signedIn);
  });

  describe("the inspect, dry-run and conventions cases", () => {
    const routes = [
      "/api/inspect",
      "/api/pdf",
      "/api/submissions",
      "/api/submissions/test",
      "/api/submissions/validate"
    ];
    const person = ["--person-header", "Authorization=Bearer ada"];
    const run = (url: string, ...more: string[]): ReturnType<typeof check> =>
      check(["--endpoint", url, "--capabilities", "submissions-test,inspect,conventions", ...more]);
    const guarded = (options: MockHostOptions = {}): Promise<MockHost> =>
      host({
        pdf: "up",
        ...options,
        fault: refusedAs(
          401,
          "unauthorized",
          (request) => routes.includes(request.target) && request.headers.authorization !== "Bearer ada"
        )
      });
    const failures = (out: string): (string | undefined)[] =>
      [...out.matchAll(/^FAIL (\S+)/gm)].map((match) => match[1]);

    it.each([
      ["", {}, []],
      [", with its CSRF token", { csrf: true }, ["--csrf", "cookie:XSRF-TOKEN:X-XSRF-TOKEN"]]
    ] as [string, MockHostOptions, string[]][])(
      "are sent as the person, on a host that asks for a sign-in%s",
      async (_, options, more) => {
        const strict = await guarded(options);
        const result = await run(strict.url, ...person, ...more);
        expect(result.code, result.out).toBe(0);
        // CNV-05 needs the builder.
        expect(result.out).toContain("16 passed, 0 failed, 1 skipped");
        for (const entry of strict.seen.filter((seen) => seen.method === "POST"))
          expect(entry.headers.authorization, entry.target).toBe("Bearer ada");
      }
    );

    it("send to every route the other capabilities bring as the person, whose own cases stay a visitor's", async () => {
      const strict = await guarded();
      const only = "SUB-04,PDF-06,CNV-01,CNV-02,CNV-03,CNV-04";
      const { out } = await check(
        ["--endpoint", strict.url, "--capabilities", "submissions,pdf,conventions", "--only", only].concat(person)
      );
      expect(failures(out), out).toEqual(["SUB-04"]);
      const signedIn = strict.seen.filter((entry) => entry.headers.authorization !== undefined);
      expect([...new Set(signedIn.map((entry) => entry.target))].sort()).toEqual([
        "/api/pdf",
        "/api/submissions",
        "/api/submissions/validate"
      ]);
    });

    it("are a visitor's when the run names no person", async () => {
      const open = await host();
      const result = await run(open.url);
      expect(result.code, result.out).toBe(0);
      expect(open.seen.filter((entry) => entry.headers.authorization !== undefined)).toEqual([]);
      const refused = await run((await guarded()).url);
      expect(refused.code).toBe(1);
      expect(failures(refused.out)).toHaveLength(16);
    });

    it("say a route is off when only the person is told so", async () => {
      const off = await host({
        off: ["inspect"],
        fault: refusedAs(
          401,
          "unauthorized",
          (request) => request.target === "/api/inspect" && request.headers.authorization !== "Bearer ada"
        )
      });
      const result = await check(["--endpoint", off.url, "--capabilities", "inspect", ...person]);
      expect(result.code, result.out).toBe(3);
      expect(result.out + result.err).toContain("the inspect route is off");
    });

    const recipe = ["--csrf", "cookie:XSRF-TOKEN:X-XSRF-TOKEN"];
    /** A host that checks the CSRF token and keeps the cookie from the callers `matches` picks. */
    const cookieKeptFrom = (
      matches: (request: SeenRequest) => boolean,
      more: MockHostOptions = {}
    ): Promise<MockHost> =>
      host({
        ...more,
        csrf: true,
        fault: (request, response) => {
          if (request.method !== "GET" || request.target !== "/" || !matches(request)) return false;
          response.writeHead(200, { "Content-Type": "text/html" });
          response.end("<html></html>");
          return true;
        }
      });
    const signedIn = (request: SeenRequest): boolean => request.headers.authorization !== undefined;

    it.each(["submissions-test", "inspect", "conventions"])(
      "end as inconclusive, naming the person, when the person gets no CSRF token cookie (%s)",
      async (capabilities) => {
        const strict = await cookieKeptFrom(signedIn);
        const result = await check(
          ["--endpoint", strict.url, "--capabilities", capabilities].concat(person).concat(recipe)
        );
        expect(result.code, result.out + result.err).toBe(3);
        expect(result.out).toMatch(
          /preflight person-csrf-token: MISSING .* as the person of --person-header sets none: leave XSRF-TOKEN out of a Cookie given with --person-header/
        );
        expect(strict.seen.filter((entry) => entry.method === "POST")).toEqual([]);
      }
    );

    it.each([[[]], [["definition"]]] as [NonNullable<MockHostOptions["off"]>][])(
      "need no CSRF token cookie for a visitor (routes off: %j)",
      async (off) => {
        const strict = await cookieKeptFrom((request) => !signedIn(request), { off });
        const result = await run(strict.url, ...person, ...recipe);
        expect(result.code, result.out + result.err).toBe(0);
        expect(result.out).toContain("16 passed, 0 failed, 1 skipped");
      }
    );
  });

  it("skips FLD-04 when the inspect route is off", async () => {
    const off = await check(["--endpoint", (await host({ off: ["inspect"] })).url, "--capabilities", "flood"]);
    expect(off.code, off.out).toBe(0);
    expect(off.out).toMatch(/SKIP FLD-04[\s\S]*the inspect route is off/);
  });

  it("leaves the recommended address limit (300) a margin over every body POST before FLD-02, across every capability the mock serves", async () => {
    // The CI boot runs these capabilities against one host (flood last).
    const good = await host({ hostContext: true, fault: stopsAttacks });
    const result = await check(["--endpoint", good.url, "--capabilities", `${ALL_N1},hardening,host-context`]);
    expect(result.code, result.out + result.err).toBe(0);
    // What the address counted: the posts of the accepted type (a 415 is never counted).
    const counted = good.seen.filter(
      (entry) =>
        entry.method === "POST" && /^application\/json(; charset="?utf-8|$)/i.test(entry.headers["content-type"] ?? "")
    );
    // The flood case's bodies (FLD-02) are the last run of lone "{" posts to the submit route, but for the one that ends
    // the run (FLD-04).
    const isFlood = (entry: (typeof counted)[number]): boolean =>
      entry.target === "/api/submissions" && entry.body.toString() === "{";
    const end = counted.map(isFlood).lastIndexOf(true, counted.map(isFlood).lastIndexOf(true) - 1) + 1;
    const flood = counted
      .slice(0, end)
      .reverse()
      .findIndex((entry) => !isFlood(entry));
    expect(flood).toBeGreaterThan(0);
    const before = end - flood;
    // The margin is 50: a run of every capability posts well under 300 - 50 bodies, so a new case or capability
    // has to add that many before the recommended limit stops letting a good host through.
    expect(before).toBeLessThan(300 - 50);
    // FLD-02 stops at the first 429, the 301st counted request, so it never posts more than 301 bodies.
    expect(flood).toBeLessThanOrEqual(301);
  });

  it("runs --only cases and asks for --builder-enabled when the host serves the builder", async () => {
    const builderHost = await host({ builderEnabled: true });
    const off = await check(["--endpoint", builderHost.url, "--capabilities", "assets", "--only", "AST-04"]);
    expect(off.code).toBe(1);
    expect(off.out).toMatch(
      /FAIL AST-04[\s\S]*expected HTTP 404, got GET \/datum\/assets\/b1d2c3\/datum-builder.js -> 200/
    );
    const on = await check([
      "--endpoint",
      builderHost.url,
      "--capabilities",
      "assets",
      "--builder-enabled",
      "--only",
      "ast-04"
    ]);
    expect(on.code, on.out).toBe(0);
  });
});

/** The values of a dry run of CTL-01 as DRY-01 and DRY-02 send it, or undefined for any other request. */
function dryRunValues(request: { method: string; target: string; body: Buffer }): Record<string, unknown> | undefined {
  if (request.method !== "POST" || request.target !== "/api/submissions/test") return undefined;
  return request.body.toString() === wrapped(envelope("CTL-01")) ? controlValues("CTL-01") : undefined;
}

/** A fault that answers CTL-01's dry run with the good report after `change`; CTL-02 and the probes get the mock's own answer. */
function dryRunFault(change: (report: Record<string, unknown>) => void): NonNullable<MockHostOptions["fault"]> {
  return (request, response) => {
    const values = dryRunValues(request);
    if (values === undefined) return false;
    const report = dryRunReport(values, [], { values: GOLDEN_CTL01_VALUES });
    change(report);
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(report));
    return true;
  };
}

/** A fault that refuses the requests `matches` picks with one Datum error. */
function refusedAs(
  status: number,
  code: string,
  matches: (request: SeenRequest) => boolean
): NonNullable<MockHostOptions["fault"]> {
  return (request, response) => {
    if (!matches(request)) return false;
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify({ errors: [errorEntry(status, code)] }));
    return true;
  };
}

describe("datum-host-check against a host that reads JSON leniently", () => {
  const faults: [Leniency, string][] = [
    ["a repeated member", "a repeated member"],
    ["a number", "the number 1e999"],
    ["a surrogate", "a lone surrogate"],
    ["depth", "300 nested arrays"],
    ["a NUL in a name", "a NUL in a member's name"],
    ["a NUL byte", "a NUL byte in a text"],
    ["UTF-8", "a byte that is not UTF-8"],
    ["a byte order mark", "a byte order mark"]
  ];
  const routes: [string, string][] = [
    ["submissions", "/submissions"],
    ["submissions-test", "/submissions/test"],
    ["inspect", "/inspect"]
  ];
  for (const [leniency, what] of faults) {
    it.each(routes)(`CNV-02 fails on ${what} (%s)`, async (capability, route) => {
      const lenient = await host({ readsLeniently: [leniency] });
      const { code, out } = await check(["--endpoint", lenient.url, "--capabilities", `${capability},conventions`]);
      expect(code, out).toBe(1);
      expect([...out.matchAll(/^FAIL (\S+)/gm)].map((match) => match[1])).toEqual(["CNV-02"]);
      // 200: the body is good but for the fault, so nothing else refuses it.
      expect(out).toContain(`${route}: ${what}: expected HTTP 400, got POST /api${route} -> 200`);
    });
  }

  it("CNV-02 fails on the check route too", async () => {
    const lenient = await host({
      readsLeniently: ["a number"],
      // The delivery is refused as it should be, so the case goes on to the check.
      fault: (request, response) =>
        request.target === "/api/submissions" && request.body.includes("1e999")
          ? refusedAs(400, "bad_document", () => true)(request, response)
          : false
    });
    const argv = ["--endpoint", lenient.url, "--capabilities", "submissions,conventions"];
    const { code, out } = await check(argv);
    expect(code, out).toBe(1);
    expect(out).toContain("/submissions/validate: the number 1e999: expected HTTP 400");
  });
});

/** The body FLD-01 posts until the host refuses. */
const flooding = wrapped(envelope("CTL-02"));

/** A fault that answers a POST to `target` whose body `matches` with this status and body. */
function answers(
  target: string,
  matches: (body: string) => boolean,
  status: number,
  body: unknown
): NonNullable<MockHostOptions["fault"]> {
  return (request, response) => {
    if (request.method !== "POST" || request.target !== target || !matches(request.body.toString())) return false;
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body));
    return true;
  };
}

describe("datum-host-check against a host that verifies passkeys", () => {
  /** Signed deliveries answered with `status` and `code`, and a dry run of one with `report`; the passkey routes are on. */
  const passkeys =
    (status: number, code: string, report: unknown): NonNullable<MockHostOptions["fault"]> =>
    (request, response) => {
      const text = request.body.toString();
      const signed = text.includes('"payload":{') || forged(text);
      const answer = (as: number, body: unknown): boolean => {
        response.writeHead(as, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        response.end(JSON.stringify(body));
        return true;
      };
      if (request.target === "/api/webauthn/passkeys" && request.method === "HEAD") {
        response.writeHead(405, { Allow: "GET" }).end();
        return true;
      }
      if (request.target.startsWith("/api/webauthn/passkeys"))
        return request.method === "GET" ? answer(200, { passkeys: [] }) : answer(404, coded("passkey.notFound", 404));
      // What is out of shape is 400 before anybody asks about its signature.
      if (request.method !== "POST" || !signed || text.includes('"signatures":{}')) return false;
      // The answers are judged before the signature.
      if (request.target === "/api/submissions" && text.includes('"name":""'))
        return answer(422, coded("required", 422));
      if (request.target === "/api/submissions") return answer(status, coded(code, status));
      return request.target === "/api/submissions/test" && answer(200, report);
    };
  const run = async (fault: NonNullable<MockHostOptions["fault"]>) =>
    check([
      "--endpoint",
      (await host({ fault })).url,
      "--capabilities",
      "submissions,submissions-test,passkeys",
      "--only",
      "SUB-14,DRY-07,PKY-04"
    ]);

  it("passes one that refuses a signature no passkey made", async () => {
    const result = await run(passkeys(422, "signature.invalid", { outcome: "rejected", stage: "signature" }));
    expect(result.code, result.out + result.err).toBe(0);
  });

  it("fails one that accepts it, or refuses it for something else", async () => {
    const accepted = await run(passkeys(200, "none", { outcome: "accepted", stage: null }));
    expect(accepted.out).toMatch(/FAIL SUB-14[\s\S]*a signed wrapper: expected HTTP 422/);
    expect(accepted.out).toMatch(/FAIL DRY-07[\s\S]*a signed wrapper: outcome/);
    const other = await run(passkeys(422, "required", { outcome: "rejected", stage: "sandbox" }));
    expect(other.out).toMatch(/FAIL SUB-14[\s\S]*a signed wrapper: expected (code )?"?signature\.invalid/);
    expect(other.out).toMatch(/FAIL DRY-07[\s\S]*a signed wrapper: stage/);
  });
});

/** A body whose `signatures` list holds the kit's forged signature. */
const forged = (body: string): boolean => body.includes('"signature":"forged"');
const coded = (code: string, status = 0): unknown => ({ errors: [errorEntry(status, code)] });

describe("datum-host-check against a broken host: one fault at a time fails the case that holds it", () => {
  const faults: {
    name: string;
    caseId: string;
    /** Another case that cannot pass on such a host. */
    also?: string;
    capabilities: string;
    fault: NonNullable<MockHostOptions["fault"]>;
    message: RegExp;
  }[] = [
    {
      name: "a 500 on a submission",
      caseId: "SUB-02",
      capabilities: "submissions",
      fault: (request, response) => {
        if (
          request.method === "POST" &&
          request.target === "/api/submissions" &&
          request.body.toString().includes('"name":""')
        ) {
          response.writeHead(500, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end('{"errors":[{"code":"internal"}]}');
          return true;
        }
        return false;
      },
      message: /wire rule: .*a server error that is not a typed 503/
    },
    {
      name: "a content type of another JSON format read",
      caseId: "CNV-01",
      capabilities: "submissions,conventions",
      fault: refusedAs(
        400,
        "bad_document",
        (request) => request.headers["content-type"] === "application/problem+json"
      ),
      message: /\/submissions as application\/problem\+json: expected HTTP 415/
    },
    {
      name: "a number JSON cannot carry judged as an answer",
      caseId: "CNV-02",
      capabilities: "submissions,conventions",
      fault: refusedAs(422, "number", (request) => request.body.toString().includes("1e999")),
      message: /\/submissions: the number 1e999: expected HTTP 400/
    },
    {
      name: "a body that is no object refused as a bad request",
      caseId: "CNV-03",
      capabilities: "submissions,conventions",
      fault: refusedAs(
        400,
        "bad_request",
        (request) => request.target === "/api/submissions/validate" && request.body.toString() === "[]"
      ),
      message: /the body \[\]: expected code bad_document/
    },
    {
      name: "a chunked body over the limit read",
      caseId: "CNV-04",
      capabilities: "submissions,conventions",
      fault: refusedAs(400, "bad_document", (request) => request.headers["transfer-encoding"] === "chunked"),
      message: /over the limit, chunked: expected HTTP 413/
    },
    {
      name: "a parameter that is not valid, not named",
      caseId: "FRM-08",
      capabilities: "forms",
      fault: refusedAs(400, "bad_request", (request) => request.target.endsWith("?public=banana")),
      message: /field: expected "public", got ""/
    },
    {
      name: "a bare catalogue",
      caseId: "FRM-06",
      capabilities: "forms",
      fault: (request, response) => {
        if (request.method !== "GET" || !request.target.endsWith("/translations")) return false;
        if ("if-match" in request.headers || "if-none-match" in request.headers) return false;
        response.writeHead(200, { "Content-Type": "application/json", ETag: '"empty"' });
        response.end("{}");
        return true;
      },
      message: /no catalog object/
    },
    {
      name: "a catalogue a browser may keep without asking",
      caseId: "FRM-06",
      capabilities: "forms",
      fault: (request, response) => {
        if (request.method !== "GET" || !request.target.endsWith("/translations")) return false;
        if ("if-match" in request.headers || "if-none-match" in request.headers) return false;
        response.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=3600",
          ETag: '"empty"'
        });
        response.end('{"catalog":{}}');
        return true;
      },
      message: /Cache-Control/
    },
    {
      name: "a version asked for by its hash answered with the current one",
      caseId: "FRM-11",
      capabilities: "forms",
      fault: (request, response) => {
        if (!request.target.includes("?sha256=")) return false;
        response.writeHead(200, { "Content-Type": "application/json", ETag: '"current"' });
        response.end("{}");
        return true;
      },
      message: /sha256=[0-9a-f]{64}: expected HTTP 400/
    },
    {
      name: "a refusal that repeats the form asked for",
      caseId: "FRM-03",
      capabilities: "forms",
      fault: (request, response) => {
        if (request.target !== "/api/forms/datum-tck-no-such-form/definition") return false;
        response.writeHead(404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        const message = 'There is no form "datum-tck-no-such-form".';
        response.end(JSON.stringify({ errors: [{ code: "form.notFound", message }] }));
        return true;
      },
      message: /errors\[0\]\.message is .*, not "There is no such form\."/
    },
    {
      name: "a definition read by HEAD",
      caseId: "FRM-09",
      capabilities: "forms",
      fault: (request, response) => {
        if (request.method !== "HEAD") return false;
        response.writeHead(200, { "Content-Type": "application/json" }).end();
        return true;
      },
      message: /definition: expected HTTP 405/
    },
    {
      name: "an If-None-Match without quotes taken for a tag",
      caseId: "FRM-10",
      capabilities: "forms",
      fault: (request, response) => {
        const tag = request.headers["if-none-match"];
        if (tag === undefined || !/^[0-9a-f]{64}$/.test(tag)) return false;
        response.writeHead(304, { ETag: `"${tag}"` }).end();
        return true;
      },
      message: /"If-None-Match":"[0-9a-f]{64}"}: expected HTTP 200/
    },
    {
      name: "a data source read by HEAD",
      caseId: "DAT-01",
      capabilities: "data-sources",
      fault: (request, response) => {
        if (request.method !== "HEAD") return false;
        response.writeHead(200, { "Content-Type": "application/json" }).end();
        return true;
      },
      message: /datum-tck-echo: expected HTTP 405/
    },
    {
      name: "a host.json that does not answer HEAD",
      caseId: "AST-01",
      capabilities: "assets",
      fault: (request, response) => {
        if (request.method !== "HEAD" || request.target !== "/datum/assets/host.json") return false;
        response.writeHead(404).end();
        return true;
      },
      message: /HEAD host\.json: expected HTTP 200/
    },
    {
      name: "a glue script that does not answer HEAD",
      caseId: "AST-03",
      capabilities: "assets",
      fault: (request, response) => {
        if (request.method !== "HEAD" || request.target !== "/datum/assets/datum-host.js") return false;
        response.writeHead(404).end();
        return true;
      },
      message: /HEAD datum-host\.js: expected HTTP 200/
    },
    {
      name: "a bundle whose HEAD may not be stored",
      caseId: "AST-02",
      capabilities: "assets",
      fault: (request, response) => {
        if (request.method !== "HEAD" || request.target !== "/datum/assets/b1d2c3/datum-form.js") return false;
        response.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" }).end();
        return true;
      },
      message: /HEAD datum-form\.js: Cache-Control: expected/
    },
    {
      name: "an If-None-Match whose list holds more than tags",
      caseId: "FRM-10",
      capabilities: "forms",
      fault: (request, response) => {
        const tag = /^("[0-9a-f]{64}"), x$/.exec(request.headers["if-none-match"] ?? "")?.[1];
        if (tag === undefined) return false;
        response.writeHead(304, { ETag: tag }).end();
        return true;
      },
      message: /, x"}: expected HTTP 200/
    },
    {
      name: "an If-Match that a read ignores",
      caseId: "FRM-10",
      capabilities: "forms",
      fault: (request, response) => {
        const tag = request.headers["if-none-match"];
        if (request.headers["if-match"] === undefined || tag === undefined) return false;
        response.writeHead(304, { ETag: tag }).end();
        return true;
      },
      message: /"If-Match":"\\"0{64}\\"".*expected HTTP 409/
    },
    {
      name: "a definition any site may read",
      caseId: "FRM-07",
      capabilities: "forms",
      fault: (request, response) => {
        if (request.headers["origin"] === undefined) return false;
        response.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
        response.end("{}");
        return true;
      },
      message: /is let in: Access-Control-Allow-Origin is "\*"/
    },
    {
      name: "a Datum refusal on a route that is off",
      caseId: "FRM-05",
      capabilities: "forms",
      fault: refusedAs(404, "not_found", (request) => request.target === "/api/forms"),
      message: /not Datum's to answer/
    },
    {
      name: "a data source told an unreadable ?locale as it was sent",
      caseId: "DAT-01",
      capabilities: "data-sources",
      fault: (request, response) => {
        if (!request.target.includes("locale=%21%21bad")) return false;
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ items: [{ value: "locale", label: "!!bad" }] }));
        return true;
      },
      message: /\?locale=!!bad beside Accept-Language: fr-CA: expected "fr-CA", got "!!bad"/
    },
    {
      name: "a data source that never hears the parameters",
      caseId: "DAT-02",
      capabilities: "data-sources",
      fault: (request, response) => {
        if (!request.target.includes("&q=")) return false;
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ items: ["locale", "form", "q"].map((value) => ({ value, label: "" })) }));
        return true;
      },
      message: /the form the provider was told: expected "datum-security-suite", got ""/
    },
    {
      name: "a bundle without its hash as the ETag",
      caseId: "AST-06",
      capabilities: "assets",
      fault: (request, response) => {
        if (request.target !== "/datum/assets/b1d2c3/datum-form.js") return false;
        response.writeHead(200, {
          "Content-Type": "text/javascript",
          "Cache-Control": "public, max-age=31536000, immutable"
        });
        response.end("//");
        return true;
      },
      message: /datum-form.js: no ETag header/
    },
    {
      name: "a bundle under another ETag when gzip is accepted",
      caseId: "AST-06",
      capabilities: "assets",
      fault: (request, response) => {
        if (request.target !== "/datum/assets/b1d2c3/datum-form.js") return false;
        if (request.headers["accept-encoding"] !== "gzip") return false;
        response.writeHead(200, { "Content-Type": "text/javascript", ETag: 'W/"other"' });
        response.end("//");
        return true;
      },
      message: /the hash in the ETag with Accept-Encoding: gzip/
    },
    {
      name: "a mapped type checked as nothing",
      caseId: "SUB-08",
      capabilities: "submissions",
      fault: (request, response) => {
        if (request.target === "/api/submissions" && request.body.toString().includes('"born":"not a date"')) {
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end('{"status":"accepted","id":"r1"}');
          return true;
        }
        return false;
      },
      message: /an answer that is no date: expected HTTP 422/
    },
    {
      name: "an HTML 400 on the API",
      caseId: "SUB-05",
      capabilities: "submissions",
      fault: (request, response) => {
        if (request.body.toString() === '{"document":') {
          response.writeHead(400, { "Content-Type": "text/html" });
          response.end("<html>Bad Request</html>");
          return true;
        }
        return false;
      },
      message: /the body is not JSON/
    },
    {
      name: "a redelivery answered with the first receipt",
      caseId: "SUB-06",
      capabilities: "submissions",
      fault: (request, response) => {
        if (request.method === "POST" && request.body.toString().includes("Grace Hopper")) {
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end(JSON.stringify({ status: "accepted", id: "r1", reference: "x", digest: "d".repeat(64) }));
          return true;
        }
        return false;
      },
      message: /answered with the first record/
    },
    {
      name: "a member beside the document ignored",
      caseId: "SUB-09",
      capabilities: "submissions",
      fault: (request, response) => {
        if (request.target === "/api/submissions" && request.body.toString().endsWith('"other":1}')) {
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end('{"status":"accepted","id":"r1"}');
          return true;
        }
        return false;
      },
      message: /a delivery with another member: expected HTTP 400/
    },
    {
      name: "a bare document taken as a delivery",
      caseId: "SUB-10",
      capabilities: "submissions",
      fault: (request, response) => {
        if (request.target === "/api/submissions" && request.body.toString().startsWith('{"versionContext"')) {
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end('{"status":"accepted","id":"r1"}');
          return true;
        }
        return false;
      },
      message: /a bare document: expected HTTP 400/
    },
    {
      name: "a dry run that takes a member beside the document",
      caseId: "DRY-04",
      capabilities: "submissions-test",
      fault: (request, response) => {
        if (request.target === "/api/submissions/test" && request.body.toString().endsWith('"logLevel":"debug"}')) {
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end('{"outcome":"accepted"}');
          return true;
        }
        return false;
      },
      message: /a dry run with another member: expected HTTP 400/
    },
    {
      name: "a bare document taken as a dry run",
      caseId: "DRY-04",
      capabilities: "submissions-test",
      fault: (request, response) => {
        if (request.target === "/api/submissions/test" && request.body.toString().startsWith('{"versionContext"')) {
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end('{"outcome":"accepted"}');
          return true;
        }
        return false;
      },
      message: /a bare document: expected HTTP 400/
    },
    {
      name: "a digest that is not the canonical document's",
      caseId: "SUB-01",
      capabilities: "submissions",
      fault: answers("/api/submissions", (body) => body === wrapped(envelope("CTL-01")), 200, {
        status: "accepted",
        id: "r1",
        reference: "x",
        digest: "d".repeat(64)
      }),
      message: /digest/
    },
    {
      name: "a document with no version answered as an outdated form",
      caseId: "SUB-11",
      capabilities: "submissions",
      fault: answers(
        "/api/submissions",
        (body) => body.includes('"form":{"id":"datum-security-suite"}'),
        409,
        coded("form.outdated", 409)
      ),
      message: /no version: expected HTTP 400/
    },
    {
      name: "a null locale taken as none on a check",
      caseId: "SUB-12",
      capabilities: "submissions",
      fault: answers("/api/submissions/validate", (body) => body.includes('"locale":null'), 200, {
        accepted: true,
        errors: []
      }),
      message: /a check with a null locale: expected HTTP 400/
    },
    {
      name: "a document of 65 levels judged",
      caseId: "SUB-13",
      capabilities: "submissions",
      fault: answers("/api/submissions/validate", (body) => body.split('"d":').length === 63, 200, {
        accepted: true,
        errors: []
      }),
      message: /a check of 65 levels: expected HTTP 400/
    },
    {
      name: "a signed document taken with its signature unchecked",
      caseId: "SUB-14",
      capabilities: "submissions",
      fault: answers("/api/submissions", (body) => forged(body) && !body.includes('"payload":'), 200, {
        status: "accepted",
        id: "r1"
      }),
      message: /an envelope with a signature: expected HTTP 503/
    },
    {
      name: "a wrapper with a signature in its list taken with it unchecked, the one with none refused",
      caseId: "SUB-14",
      capabilities: "submissions",
      fault: answers("/api/submissions", (body) => forged(body) && body.includes('"payload":'), 200, {
        status: "accepted",
        id: "r1"
      }),
      message: /a signed wrapper: expected HTTP 503/
    },
    {
      name: "an unknown journey that names a null field",
      caseId: "SUB-15",
      capabilities: "submissions",
      fault: answers("/api/submissions", (body) => body.includes('"id":"no-such"'), 422, {
        errors: [{ code: "journey.unknown", field: null }]
      }),
      message: /errors\[0\]\.field is null, not text/
    },
    {
      name: "a scope inside the envelope ignored on a check",
      caseId: "SUB-16",
      capabilities: "submissions",
      fault: answers(
        "/api/submissions/validate",
        (body) => body.split('"scope":').length === 3 && !body.includes('"payload":'),
        200,
        {
          accepted: true,
          errors: []
        }
      ),
      message: /a check with a scope in its envelope: expected HTTP 400/
    },
    {
      name: "a scope in a signed payload answered as a signature this host cannot check",
      caseId: "SUB-16",
      capabilities: "submissions",
      fault: answers(
        "/api/submissions/validate",
        (body) => body.includes('"payload":') && body.split('"scope":').length === 3,
        503,
        coded("signing.not_set_up", 503)
      ),
      message: /a check with a scope in a signed payload: expected HTTP 400/
    },
    {
      name: "a dry run of an unknown journey answered as a refusal",
      caseId: "DRY-05",
      capabilities: "submissions-test",
      fault: answers("/api/submissions/test", (body) => body.includes("not_a_field"), 422, coded("journey.unknown")),
      message: /expected HTTP 200/
    },
    {
      name: "a huge dry run answered 400",
      caseId: "DRY-06",
      capabilities: "submissions-test",
      fault: answers("/api/submissions/test", (body) => body.length > 1024 * 1024, 400, coded("bad_document", 400)),
      message: /a huge body: expected HTTP 413/
    },
    {
      name: "a signed document dry run with its signature unchecked",
      caseId: "DRY-07",
      capabilities: "submissions-test",
      fault: answers("/api/submissions/test", (body) => forged(body) && body.includes('"payload":'), 200, {
        outcome: "accepted"
      }),
      message: /a signed wrapper: expected HTTP 503/
    },
    {
      name: "an envelope's signatures dropped on a dry run",
      caseId: "DRY-07",
      capabilities: "submissions-test",
      fault: answers("/api/submissions/test", (body) => forged(body) && !body.includes('"payload":'), 200, {
        outcome: "accepted"
      }),
      message: /an envelope with a signature: expected HTTP 503/
    },
    {
      name: "an op the inspect route does not know",
      caseId: "INS-01",
      capabilities: "inspect",
      fault: answers(
        "/api/inspect",
        (body) =>
          body.startsWith('{"op":"check","definition":{"') &&
          !body.includes('"form":') &&
          !body.includes('"c39"') &&
          body.length < 1024 * 1024,
        400,
        coded("bad_document", 400)
      ),
      message: /check: expected HTTP 200/
    },
    {
      name: "a form key the inspect route does not take",
      caseId: "INS-02",
      capabilities: "inspect",
      fault: answers(
        "/api/inspect",
        (body) => body === '{"op":"inspect","form":"datum-security-suite"}',
        400,
        coded("bad_document", 400)
      ),
      message: /a form the host serves: expected HTTP 200/
    },
    {
      name: "a form asked about by its public copy",
      caseId: "INS-02",
      capabilities: "inspect",
      fault: answers("/api/inspect", (body) => body === '{"op":"inspect","form":"datum-security-suite"}', 200, {
        ok: true,
        op: "inspect",
        rules: []
      }),
      message: /the definition asked about has no server-secret rule/
    },
    {
      name: "an op nobody documents answered as a failed run",
      caseId: "INS-03",
      capabilities: "inspect",
      fault: answers("/api/inspect", (body) => body.includes('"op":"format"'), 503, coded("wasm.execution_error", 503)),
      message: /an op that is none of the four: expected HTTP 400/
    },
    {
      name: "the program's refusal answered as a failed run",
      caseId: "INS-04",
      capabilities: "inspect",
      fault: answers(
        "/api/inspect",
        (body) => body.endsWith('"definition":{}}'),
        503,
        coded("wasm.execution_error", 503)
      ),
      message: /a definition the program refuses: expected HTTP 200/
    },
    {
      name: "a definition nested too deep answered 400",
      caseId: "INS-05",
      capabilities: "inspect",
      fault: answers("/api/inspect", (body) => body.includes('"c39"'), 400, coded("bad_document", 400)),
      message: /a definition nested too deep: expected HTTP 422/
    },
    {
      name: "a definition without an ETag",
      caseId: "FRM-02",
      also: "FRM-10",
      capabilities: "forms",
      fault: (request, response) => {
        if (request.method === "GET" && request.target === "/api/forms/datum-security-suite/definition") {
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end(
            JSON.stringify({
              id: "datum-security-suite",
              version: "1",
              root: { configuration: { securitySuiteFixture: "1" } }
            })
          );
          return true;
        }
        return false;
      },
      message: /no ETag header/
    },
    {
      name: "a public copy that carries the server-secret rule",
      caseId: "FRM-01",
      capabilities: "forms",
      fault: (request, response) => {
        if (request.target.startsWith("/api/forms/datum-security-suite%401/")) {
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end(JSON.stringify({ id: "datum-security-suite", rules: { run: "server-secret" } }));
          return true;
        }
        return false;
      },
      message: /contains "server-secret"/
    },
    {
      name: "a bundle that is not immutable",
      caseId: "AST-02",
      capabilities: "assets",
      fault: (request, response) => {
        if (
          request.target === "/datum/assets/b1d2c3/datum-form.js" &&
          request.headers["accept-encoding"] === undefined
        ) {
          response.writeHead(200, {
            "Content-Type": "text/javascript",
            "Cache-Control": "no-cache",
            ETag: `"${createHash("sha256").update("//").digest("hex")}"`
          });
          response.end("//");
          return true;
        }
        return false;
      },
      message: /Cache-Control/
    },
    {
      name: "a dot segment that reaches a file",
      caseId: "AST-05",
      capabilities: "assets",
      fault: (request, response) => {
        if (request.target.endsWith("/sub/../../manifest.json")) {
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end("{}");
          return true;
        }
        return false;
      },
      message: /\/sub\/\.\.\/\.\.\/manifest\.json: expected HTTP 400 or 404/
    },
    {
      name: "a flood answer without Retry-After",
      caseId: "FLD-01",
      capabilities: "flood",
      fault: (request, response) => {
        if (
          request.method === "POST" &&
          request.target === "/api/submissions" &&
          request.body.toString() === flooding
        ) {
          response.writeHead(429, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end(JSON.stringify(coded("flood", 429)));
          return true;
        }
        return false;
      },
      message: /no Retry-After header/
    },
    {
      // A Datum 404 means the route is on: the preflight leaves it to FRM-03, as HostTck does (FAIL, not "switch it on").
      name: "an unknown form answered 404 with another Datum code",
      caseId: "FRM-03",
      capabilities: "forms",
      fault: (request, response) => {
        if (request.method === "GET" && request.target === "/api/forms/datum-tck-no-such-form/definition") {
          response.writeHead(404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end('{"errors":[{"code":"not_found"}]}');
          return true;
        }
        return false;
      },
      message: /form\.notFound/
    },
    {
      // The route is on but its handler answers a text/plain body with a typed 404 (an Express or Nest handler mismatch): SUB-04's 415, not a missing switch.
      name: "a text/plain submission answered with a Datum 404",
      caseId: "SUB-04",
      capabilities: "submissions",
      fault: (request, response) => {
        if (
          request.method === "POST" &&
          request.target === "/api/submissions" &&
          request.headers["content-type"] === "text/plain"
        ) {
          response.writeHead(404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end('{"errors":[{"code":"not_found"}]}');
          return true;
        }
        return false;
      },
      message: /expected HTTP 415/
    },
    {
      // The golden values are all there, so DRY-01 passes; the extra member is what DRY-02 refuses.
      name: "a dry-run report with an extra accepted member",
      caseId: "DRY-02",
      capabilities: "submissions-test",
      fault: dryRunFault((report) => void (report["accepted"] = true)),
      message: /the report's members/
    },
    {
      name: "a dry-run report with a list missing",
      caseId: "DRY-02",
      capabilities: "submissions-test",
      fault: dryRunFault((report) => void delete report["serverRules"]),
      message: /the report's members/
    },
    {
      name: "a dry-run report nested under report",
      caseId: "DRY-02",
      capabilities: "submissions-test",
      fault: dryRunFault((report) => {
        const nested = { ...report };
        for (const key of Object.keys(report)) delete report[key];
        report["outcome"] = nested["outcome"];
        report["values"] = nested["values"];
        report["report"] = nested;
      }),
      message: /the report's members/
    },
    {
      name: "a dry-run finding that leaves a key out",
      caseId: "DRY-02",
      capabilities: "submissions-test",
      fault: dryRunFault((report) => void (report["errors"] = [{ field: "name", code: "required" }])),
      message: /the keys of/
    }
  ];

  for (const { name, caseId, also, capabilities, fault, message } of faults) {
    it(`${name}: ${caseId} FAILs, exit 1`, async () => {
      const broken = await host({ fault });
      const result = await check(["--endpoint", broken.url, "--capabilities", capabilities]);
      expect(result.code, result.out).toBe(1);
      expect(result.out).not.toMatch(/^preflight \S+: MISSING/m);
      const failed = [...result.out.matchAll(/^FAIL (\S+)/gm)].map((match) => match[1]);
      expect(failed).toEqual(also === undefined ? [caseId] : [caseId, also]);
      expect(result.out).toMatch(message);
    });
  }
});

describe("--csrf (the cookie-token recipe of the Java example ITs)", () => {
  it("passes the six capabilities against a host that checks the token, sending only the token cookie", async () => {
    const guarded = await host({ csrf: true });
    const result = await check([
      "--endpoint",
      guarded.url,
      "--capabilities",
      ALL_N1,
      "--csrf",
      "cookie:XSRF-TOKEN:X-XSRF-TOKEN"
    ]);
    expect(result.code, result.out).toBe(0);
    const writes = guarded.seen.filter((entry) => entry.method === "POST");
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) expect(write.headers["cookie"]).toMatch(/^XSRF-TOKEN=[^;]+$/);
  });

  it("3, naming --csrf and the cookie, when the host hands out no such cookie; nothing is posted", async () => {
    const plain = await host();
    const result = await check([
      "--endpoint",
      plain.url,
      "--capabilities",
      "submissions",
      "--csrf",
      "cookie:XSRF-TOKEN:X-XSRF-TOKEN"
    ]);
    expect(result.code, result.out).toBe(3);
    expect(result.out).toMatch(/preflight csrf-token: MISSING --csrf names the cookie XSRF-TOKEN/);
    expect(plain.seen.filter((entry) => entry.method !== "GET")).toEqual([]);
  });
});

describe("the exit codes", () => {
  it("3 when the host cannot be reached, with a readable message and no stack", async () => {
    const result = await check(["--endpoint", "http://127.0.0.1:9", "--capabilities", ALL_N1]);
    expect(result.code).toBe(3);
    expect(result.out).toMatch(/cannot reach http:\/\/127\.0\.0\.1:9/);
    expect(result.out + result.err).not.toMatch(/\n\s+at /);
  });

  it("3 when the fixture form is missing or at another version, saying how to install it", async () => {
    const missing = await host({ fixture: false });
    const result = await check(["--endpoint", missing.url, "--capabilities", "forms"]);
    expect(result.code).toBe(3);
    expect(result.out).toMatch(
      /fixture form datum-security-suite is not installed[\s\S]*datum-host-check fixtures --out/
    );
    expect(missing.seen.filter((entry) => entry.method === "POST")).toEqual([]);
    const other = await host({ fixtureVersion: "7" });
    const second = await check(["--endpoint", other.url, "--capabilities", "submissions"]);
    expect(second.code).toBe(3);
    expect(second.out).toMatch(/at version "7"/);
  });

  it("3 when a route the capability needs is off, naming its switch; the probes send nothing the throttle counts", async () => {
    for (const [route, capability, property] of [
      ["submissions", "submissions", "datum.web.api.endpoints.submissions=true"],
      ["validate", "submissions", "datum.web.api.endpoints.validate=true"],
      ["inspect", "inspect", "datum.web.api.endpoints.inspect=true"],
      ["submissions", "flood", "datum.web.api.endpoints.submissions=true"],
      ["definition", "forms", "datum.web.api.endpoints.definition=true"],
      ["inspect", "inspect", "datum.web.api.endpoints.inspect=true"],
      ["data-sources", "data-sources", "datum.web.api.endpoints.data-sources=true"],
      ["assets", "assets", "datum.web.assets.enabled=true"]
    ] as const) {
      const routeOff = await host({ off: [route] });
      const result = await check(["--endpoint", routeOff.url, "--capabilities", capability]);
      expect(result.code, `${route} ${capability}: ${result.out}`).toBe(3);
      expect(result.out).toContain(property);
      expect(
        routeOff.seen.filter((entry) => entry.method === "POST" && entry.headers["content-type"] === "application/json")
      ).toEqual([]);
    }
  });

  it("finds the fixture form through the validate route when the definition route is off", async () => {
    const noDefinition = await host({ off: ["definition"] });
    const passed = await check(["--endpoint", noDefinition.url, "--capabilities", "submissions"]);
    expect(passed.code, passed.out).toBe(0);
    const noForm = await host({ off: ["definition"], fixture: false });
    const missing = await check(["--endpoint", noForm.url, "--capabilities", "submissions"]);
    expect(missing.code).toBe(3);
    expect(missing.out).toMatch(/POST \/api\/submissions\/validate -> 404 form.notFound/);
  });

  it("3 when the dry-run switch is off, naming the switch; the probe sends nothing the throttle counts", async () => {
    const off = await host({ off: ["test"] });
    const result = await check(["--endpoint", off.url, "--capabilities", "submissions-test"]);
    expect(result.code).toBe(3);
    expect(result.out).toContain("datum.web.api.endpoints.test=true");
    const on = await host();
    const passed = await check(["--endpoint", on.url, "--capabilities", "submissions-test"]);
    expect(passed.code, passed.out).toBe(0);
    const asked = on.seen.filter((entry) => entry.target === "/api/submissions/test");
    expect(asked[0]?.headers["content-type"]).toBe("text/plain");
    expect(asked[1]?.body.toString()).toBe(wrapped(envelope("CTL-01")));
  });

  it("3 when the kit's data sources are not wired; 2 when conventions is named without a write route", async () => {
    const bare = await host({ dataSources: false });
    const result = await check(["--endpoint", bare.url, "--capabilities", "data-sources"]);
    expect(result.code).toBe(3);
    expect(result.out).toMatch(/the kit's data sources are not wired/);
    const alone = await check(["--endpoint", bare.url, "--capabilities", "conventions"]);
    expect(alone.code, alone.out).toBe(2);
    expect(alone.out).toMatch(/names no capability with a JSON write route/);
  });

  it("holds a host with problem details on to the problem document, and fails one that answers plain errors", async () => {
    const detailed = await host({ problemDetails: true });
    const passed = await check(["--endpoint", detailed.url, "--capabilities", "problem-details"]);
    expect(passed.code, passed.out).toBe(0);
    // An application whose security takes every copy but the public one for the author's, and answers first.
    const guarded = await host({
      problemDetails: true,
      builderEnabled: true,
      fault: (request, response) => {
        if (!/[?&]public=(?!true$)/.test(request.target)) return false;
        response.writeHead(401);
        response.end();
        return true;
      }
    });
    const visited = await check([
      "--endpoint",
      guarded.url,
      "--capabilities",
      "problem-details",
      "--builder-enabled",
      "--build-form",
      "intake"
    ]);
    expect(visited.code, visited.out).toBe(0);
    const plain = await host();
    const failed = await check(["--endpoint", plain.url, "--capabilities", "problem-details"]);
    expect(failed.code).toBe(1);
    expect(failed.out).toMatch(/the media type: expected "application\/problem\+json"/);
    // A detail of the host's own, over an errors list that says the sentence.
    const worded = await host({
      problemDetails: true,
      fault: (request, response) => {
        if (request.target !== "/api/submissions") return false;
        response.writeHead(400, { "Content-Type": "application/problem+json", "Cache-Control": "no-store" });
        response.end(
          JSON.stringify({
            type: "about:blank",
            title: "Bad Request",
            status: 400,
            detail: "not JSON",
            code: "bad_document",
            errors: [errorEntry(400, "bad_document")]
          })
        );
        return true;
      }
    });
    const detail = await check(["--endpoint", worded.url, "--capabilities", "problem-details"]);
    expect([...detail.out.matchAll(/^FAIL (\S+)/gm)].map((match) => match[1])).toEqual(["PRB-02"]);
    expect(detail.out).toMatch(/400 bad_document: detail/);
  });

  it("2 when a named capability asserted nothing (every case skipped by its assumption), and nothing is sent for it", async () => {
    const good = await host();
    // builder without --build-form: the module's assumption skips every case before any request.
    const result = await check(["--endpoint", good.url, "--capabilities", "builder"]);
    expect(result.code).toBe(2);
    expect(result.out).toContain("builder asserted nothing");
    expect(good.seen).toEqual([]);
    const mixed = await check(["--endpoint", good.url, "--capabilities", "forms,builder"]);
    expect(mixed.code).toBe(2);
  });

  it("2 for usage errors: no capabilities, an unknown option, an id outside the named capabilities", async () => {
    expect((await check(["--endpoint", "http://127.0.0.1:9"])).code).toBe(2);
    expect((await check(["--endpoint", "http://127.0.0.1:9", "--capabilities", "forms", "--bogus"])).code).toBe(2);
    const outside = await check(["--endpoint", "http://127.0.0.1:9", "--capabilities", "forms", "--only", "SUB-01"]);
    expect(outside.code).toBe(2);
    expect(outside.err).toContain("SUB-01 belongs to submissions");
    expect(
      (await check(["--endpoint", "http://127.0.0.1:9", "--capabilities", "forms", "--only", "XYZ-01"])).code
    ).toBe(2);
    // An empty API or WebAuthn path would switch off the JSON half of the wire rules unseen.
    const emptyApi = await check(["--endpoint", "http://127.0.0.1:9", "--capabilities", "forms", "--api-path", ""]);
    expect(emptyApi.code).toBe(2);
    expect(emptyApi.err).toContain("datum.tck.api-path must not be empty");
    expect(
      (await check(["--endpoint", "http://127.0.0.1:9", "--capabilities", "forms", "datum.tck.webauthn-path="])).code
    ).toBe(2);
    expect(() => selectCases(["forms", "assets"], ["FRM-01"], [])).toThrow(SelectionError);
    expect(
      selectCases(["forms"], [], ["frm-02"])
        .cases.get("forms")
        ?.map((entry) => entry.id)
    ).toEqual(["FRM-01", "FRM-03", "FRM-04", "FRM-05", "FRM-06", "FRM-07", "FRM-08", "FRM-09", "FRM-10", "FRM-11"]);
  });

  it("follows HostTck.Outcome: 1 beats 2, 2 when every case of a capability was skipped, 0 only when each one passed something (KitTest)", () => {
    const summary = (
      capability: CapabilitySummary["capability"],
      pass: number,
      fail: number,
      skip: number
    ): CapabilitySummary => ({ capability, pass, fail, skip, exercised: pass > 0 });
    const ok = { ok: true, probes: [] };
    expect(decide(ok, [{ id: "BLD-01", status: "SKIP" }], [summary("builder", 0, 0, 1)]).exitCode).toBe(2);
    expect(decide(ok, [{ id: "FRM-01", status: "PASS" }], [summary("forms", 1, 0, 0)]).exitCode).toBe(0);
    expect(decide(ok, [], []).exitCode).toBe(2);
    expect(
      decide(
        ok,
        [
          { id: "FRM-01", status: "FAIL" },
          { id: "BLD-01", status: "SKIP" }
        ],
        [summary("forms", 0, 1, 0), summary("builder", 0, 0, 1)]
      ).exitCode
    ).toBe(1);
    expect(decide({ ok: false, probes: [{ id: "reachable", status: "missing", message: "x" }] }, [], []).exitCode).toBe(
      3
    );
  });

  it("answers list, explain, --help and --version", async () => {
    const list = await check(["list", "--json"]);
    expect(list.code).toBe(0);
    expect((JSON.parse(list.out) as { cases: unknown[] }).cases).toHaveLength(144);
    const explain = await check(["explain", "sub-06"]);
    expect(explain.code).toBe(0);
    expect(explain.out).toContain("SubmissionsContract#everyDeliveryIsANewSubmission");
    expect((await check(["explain", "NOPE-1"])).code).toBe(2);
    expect((await check(["--help"])).out).toContain("--csrf cookie:");
    expect((await check(["--version"])).out).toMatch(/^datum-host-check \d+\.\d+\.\d+/);
  });

  it("keeps the run's exit code when the report cannot be written; only a passing run then ends 4", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "datum-host-check-unwritable-"));
    try {
      const file = join(scratch, "a-file");
      writeFileSync(file, "");
      const inconclusive = await check([
        "--endpoint",
        "http://127.0.0.1:9",
        "--capabilities",
        "forms",
        "--out",
        join(file, "report")
      ]);
      expect(inconclusive.code).toBe(3);
      expect(inconclusive.err).toMatch(/could not write the report under .*a-file/);
      expect(inconclusive.out + inconclusive.err).not.toMatch(/\n\s+at /);
      const good = await host();
      const passed = await check(["--endpoint", good.url, "--capabilities", "forms", "--out", join(file, "report")]);
      expect(passed.out).toContain("== PASS: 11 passed");
      expect(passed.code).toBe(4);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("never leaves the report folder empty on an inconclusive run", async () => {
    const out = mkdtempSync(join(tmpdir(), "datum-host-check-inconclusive-"));
    try {
      const result = await check(["--endpoint", "http://127.0.0.1:9", "--capabilities", "forms", "--out", out]);
      expect(result.code).toBe(3);
      const report = JSON.parse(readFileSync(join(out, "report.json"), "utf8")) as HostCheckReport;
      expect(report.verdict).toBe("INCONCLUSIVE");
      expect(report.exitCode).toBe(3);
      expect(readFileSync(join(out, "report.md"), "utf8")).toContain("# Datum host check: INCONCLUSIVE");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
