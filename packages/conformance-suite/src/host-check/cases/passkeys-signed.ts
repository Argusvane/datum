import { randomBytes } from "node:crypto";

import { hostCase, type CaseContext, type HostCase } from "../case.js";
import {
  BACKED_UP,
  BACKUP_ELIGIBLE,
  ES256,
  PRESENT,
  SoftwareAuthenticator,
  VERIFIED,
  type Overrides,
  type SignOptions
} from "../crypto/software-authenticator.js";
import { assume, check, expectEqual, expectHeader, expectRefusal, expectSet, expectStatus, textAt } from "../expect.js";
import { controlValues, delivered, envelopeFor, FORM, FORM_B, VERSION } from "../fixtures.js";
import type { Reply } from "../http.js";
import { asBoolean, isRecord, path, shown, type JsonValue } from "../json.js";
import type { Who } from "../target.js";
import {
  JSON_ACCEPT,
  NO_SUCH_FORM,
  PASSKEY_ID,
  post,
  readyBlock,
  refused,
  routeIsOff,
  signingForm,
  webauthn
} from "./passkey-routes.js";

/**
 * PKY-10 onwards: the passkey rules that need a passkey, with the kit's {@link SoftwareAuthenticator} (the Java kit's
 * PasskeysContract, from the same case on). Each case makes the passkeys it needs, on the person's account, so each runs
 * alone, and removes them when it ends, passed or failed: a passkey a stored submission names stays on the host with its
 * label cleared, as the host keeps any.
 */

/** The passkeys a case registered and has not removed. */
const live = new WeakMap<CaseContext, Set<string>>();

/** The case, with the passkeys it left on the person's account removed after it. */
const tidied = (made: HostCase): HostCase => ({
  ...made,
  async run(context) {
    const ids = new Set<string>();
    live.set(context, ids);
    try {
      await made.run(context);
    } catch (error) {
      // The case's own failure or skip is the one to report.
      for (const id of [...ids]) await remove(context, id, "person").catch(() => undefined);
      throw error;
    }
    for (const id of [...ids]) {
      const reply = await remove(context, id, "person");
      check([200, 404].includes(reply.status), () => `a passkey of the case was not removed: ${reply.describe()}`);
    }
  }
});

/** Another origin and another relying party than any host under test has. */
const ELSEWHERE = "https://datum-tck.invalid";
/** The lists and answers of a passkey, member by member. */
const REFERENCE = ["algorithm", "id", "publicKey", "transports"];
const REGISTERED = [...REFERENCE, "createdAt", "label"].sort();
const LISTED = [...REGISTERED, "browser", "formId", "lastUsed", "origin", "revoked"].sort();

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
/** An epoch time in seconds, not in milliseconds: from 2001 to 2286. */
const isEpochSeconds = (value: unknown): boolean => typeof value === "number" && value > 1e9 && value < 1e10;

const members = (value: unknown): string[] => (isRecord(value) ? Object.keys(value).sort() : []);

/** The challenge for a passkey made at `where`: a form, or `{}` for the person's account. */
async function registrationOptions(context: CaseContext, where: Record<string, string>): Promise<unknown> {
  const issued = await post(context, "/challenge", JSON.stringify(where), "person");
  expectStatus(issued, 200, "the challenge");
  return issued.json();
}

/** The body that registers this passkey for these options. */
function registration(
  passkey: SoftwareAuthenticator,
  options: unknown,
  where: Record<string, string>,
  over: Overrides = {}
): { token: string; label: string; credential: Record<string, JsonValue> } & Record<string, unknown> {
  const credential = passkey.register(textAt(options, "challenge"), textAt(options, "user", "id"), over);
  return { ...where, token: textAt(options, "token"), label: "Kit passkey", credential };
}

/** Registers as the person; the passkey of an accepted registration is the case's to remove. */
async function register(context: CaseContext, body: ReturnType<typeof registration>): Promise<Reply> {
  const reply = await post(context, "/register", JSON.stringify(body), "person");
  if (reply.status < 300) live.get(context)?.add(textAt(body.credential, "id"));
  return reply;
}

const authenticator = (context: CaseContext, signing: unknown, counts = true): Promise<SoftwareAuthenticator> =>
  SoftwareAuthenticator.create(textAt(signing, "rpId"), context.target.webAuthnOrigin, counts);

/** A passkey the person registered on their account. */
async function registered(context: CaseContext, signing: unknown, counts = true): Promise<SoftwareAuthenticator> {
  const passkey = await authenticator(context, signing, counts);
  const body = registration(passkey, await registrationOptions(context, {}), {});
  expectStatus(await register(context, body), 201, "the registration");
  return passkey;
}

/** A passkey the person registered at this form. */
async function registeredAt(context: CaseContext, signing: unknown, form: string): Promise<SoftwareAuthenticator> {
  const passkey = await authenticator(context, signing);
  const body = registration(passkey, await registrationOptions(context, { form }), { form });
  expectStatus(await register(context, body), 201, `the registration at ${form}`);
  return passkey;
}

const checkChallenge = (context: CaseContext, id: string, who: Who = "person"): Promise<Reply> =>
  context.http.send("POST", webauthn(context, `/passkeys/${id}/check-challenge`), { who, headers: JSON_ACCEPT });

/** The body that answers this check-challenge with an assertion of the passkey. */
const checkOf = async (passkey: SoftwareAuthenticator, options: unknown): Promise<string> => {
  const assertion = await passkey.assertion(textAt(options, "challenge"));
  return JSON.stringify({ token: textAt(options, "token"), assertion });
};

/** The entry of a passkey in someone's list (of a form's passkeys, with `query`), or undefined. */
async function listed(context: CaseContext, id: string, who: Who, query = ""): Promise<unknown> {
  const reply = await context.http.get(webauthn(context, `/passkeys${query}`), who, JSON_ACCEPT);
  expectStatus(reply, 200, `the list of the ${who}`);
  const passkeys = path(reply.json(), "passkeys");
  check(Array.isArray(passkeys), () => `passkeys is not an array in ${reply.text()}`);
  return passkeys.find((entry) => path(entry, "id") === id);
}

async function remove(context: CaseContext, id: string, who: Who): Promise<Reply> {
  const reply = await context.http.send("DELETE", webauthn(context, `/passkeys/${id}`), { who, headers: JSON_ACCEPT });
  if (who === "person" && reply.status === 200) live.get(context)?.delete(id);
  return reply;
}

/** The flags of a ceremony that did not check it is the person. */
const UNVERIFIED = PRESENT | BACKUP_ELIGIBLE | BACKED_UP;

/** What a delivery of the signing form needs: its block, and how the page signs these answers. */
interface Signer {
  signing: unknown;
  /** The form's document with this name among the answers. */
  answers(name: string): Record<string, JsonValue>;
  /** That document (or one of another form or version) signed by `passkey` as the form's settings say, but for `over`. */
  sign(
    passkey: SoftwareAuthenticator,
    name: string,
    over?: Partial<SignOptions>,
    form?: { id: string; version: string }
  ): Promise<Record<string, JsonValue>>;
  deliver(document: Record<string, JsonValue>, who?: Who, headers?: Record<string, string>): Promise<Reply>;
}

/**
 * The case's signer; the case is skipped when the kit does not know the form's answers, passkeys are not set up or the
 * submissions route is off (asked with a type it refuses before it counts or reads anything).
 */
async function signer(context: CaseContext): Promise<Signer> {
  assume(signingForm(context) === FORM_B, `the signing form is not the kit's ${FORM_B}`);
  const signing = await readyBlock(context);
  const url = context.api("/submissions");
  const typed = await context.http.send("POST", url, { contentType: "text/plain", body: "{}", who: "person" });
  assume(!routeIsOff(typed), "the submissions route is off");
  const answers = (name: string, id: string = FORM_B, version: string = VERSION): Record<string, JsonValue> =>
    envelopeFor(id, version, { ...controlValues("CTL-01"), name });
  const [scope, placement, statement] = ["scope", "placement", "statement"].map((key) => textAt(signing, key)) as [
    string,
    string,
    string
  ];
  return {
    signing,
    answers,
    sign: (passkey, name, over = {}, form = { id: FORM_B, version: VERSION }) =>
      passkey.sign(answers(name, form.id, form.version), { scope, placement, statement, ...over }),
    deliver: (document, who = "person", headers = {}) =>
      context.http.send("POST", url, {
        contentType: "application/json",
        body: delivered(document),
        who,
        headers: { ...JSON_ACCEPT, ...headers }
      })
  };
}

/** The one signature of a signed document, to change after it was made. */
const signatureOf = (document: Record<string, JsonValue>): Record<string, JsonValue> =>
  (document["signatures"] as Record<string, JsonValue>[])[0] as Record<string, JsonValue>;

const MINUTE = 60_000;

/** The longest a challenge may hold for PKY-25 to wait for its end, in seconds. */
const LONGEST_LIFETIME = 30;
/** The most requests PKY-26 sends to meet a per-form limit, and PKY-27 to meet an address limit. */
const FORM_TRIES = 120;
const ADDRESS_TRIES = 700;

const sleepUntil = (epochMs: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, epochMs - Date.now())));

/** Options no host issued, for a registration that is refused before its token is looked at. */
const LATE_OPTIONS = { token: "never-issued", challenge: "AAAA", user: { id: "AAAA" } };

/** 429 flood, with a Retry-After of whole seconds. */
function expectFlood(reply: Reply, what: string): void {
  expectRefusal(reply, 429, "flood", what);
  expectHeader(reply, "Retry-After", /[1-9][0-9]*/, what);
}

/** Asks until the answer is a 429, at most `tries` times; every answer before it has this status. */
async function askUntilFlood(ask: () => Promise<Reply>, tries: number, before: number, what: string): Promise<void> {
  expectStatus(await ask(), before, `${what}, the first request`);
  let last = await ask();
  for (let sent = 2; sent < tries && last.status !== 429; sent += 1) {
    expectStatus(last, before, `${what}, request ${sent}`);
    last = await ask();
  }
  expectFlood(last, `${what}, after ${tries} requests`);
}

const CASES: readonly HostCase[] = [
  hostCase({
    id: "PKY-10",
    capability: "passkeys",
    order: 1610,
    oracle: "PasskeysContract#aPersonRegistersAPasskeyOnceAndItIsTheirsAlone",
    expects:
      "a passkey of the kit's own, registered as the person (at the signing form where the block says register, else on the account) -> 201 {id, transports, algorithm, publicKey, label, createdAt}; the spent token -> 400 passkey.challenge; the person's list has it with every documented member, unused and not revoked, the form's list with {id, transports, algorithm, publicKey}, and the next challenge excludes it; the same credential, and the same key under another id -> 409 passkey.exists; the other person has it in no list, and their DELETE, check-challenge and check of it, like a visitor's DELETE -> 404 passkey.notFound",
    async run(context) {
      const signing = await readyBlock(context);
      const form = signingForm(context);
      const where: Record<string, string> = asBoolean(path(signing, "register")) ? { form } : {};
      const passkey = await authenticator(context, signing);
      const body = registration(passkey, await registrationOptions(context, where), where);
      const reply = await register(context, body);
      expectStatus(reply, 201, "the registration");
      const holds = (entry: unknown, expected: string[], what: string): void => {
        expectSet(members(entry), expected, `the members of ${what}`);
        expectEqual(path(entry, "id"), passkey.id, `${what}: id`);
        expectEqual(path(entry, "algorithm"), ES256, `${what}: algorithm`);
        expectEqual(path(entry, "publicKey"), passkey.publicKey, `${what}: publicKey`);
        check(Array.isArray(path(entry, "transports")), () => `${what}: transports is no list in ${shown(entry)}`);
        if (!expected.includes("label")) return;
        expectEqual(path(entry, "label"), "Kit passkey", `${what}: label`);
        check(ISO.test(textAt(entry, "createdAt")), () => `${what}: createdAt is not ISO 8601 in ${shown(entry)}`);
      };
      holds(reply.json(), REGISTERED, "the registration");
      const own = await listed(context, passkey.id, "person");
      holds(own, LISTED, "the person's list");
      expectEqual(path(own, "lastUsed"), null, "a passkey never used: lastUsed");
      expectEqual(path(own, "revoked"), false, "the person's list: revoked");
      holds(await listed(context, passkey.id, "person", `?form=${form}`), REFERENCE, "the form's list");

      expectRefusal(await register(context, body), 400, "passkey.challenge", "the spent token");
      const next = await registrationOptions(context, where);
      const excluded = path(next, "excludeCredentials");
      check(
        Array.isArray(excluded) && excluded.some((entry) => path(entry, "id") === passkey.id),
        () => `the next challenge does not exclude the passkey: ${shown(excluded)}`
      );
      const same = registration(passkey, next, where);
      expectRefusal(await register(context, same), 409, "passkey.exists", "the same passkey");
      const renamed = passkey.withCredentialId(randomBytes(16).toString("base64url"));
      const again = registration(renamed, await registrationOptions(context, where), where);
      expectRefusal(await register(context, again), 409, "passkey.exists", "the same key under another id");

      for (const query of ["", `?form=${form}`]) {
        const theirs = await listed(context, passkey.id, "other-person", query);
        check(theirs === undefined, () => `the other person's list has the passkey: ${shown(theirs)}`);
      }
      const route = `/passkeys/${passkey.id}`;
      for (const [what, answer] of [
        ["the other person's DELETE", await remove(context, passkey.id, "other-person")],
        ["a visitor's DELETE", await remove(context, passkey.id, "visitor")],
        [
          "the other person's check-challenge",
          await context.http.send("POST", webauthn(context, `${route}/check-challenge`), {
            who: "other-person",
            headers: JSON_ACCEPT
          })
        ],
        ["the other person's check", await post(context, `${route}/check`, "{}", "other-person")]
      ] as const) {
        expectRefusal(answer, 404, "passkey.notFound", what);
      }
      check((await listed(context, passkey.id, "person")) !== undefined, "the passkey is gone from the person's list");
    }
  }),
  hostCase({
    id: "PKY-11",
    capability: "passkeys",
    order: 1611,
    oracle: "PasskeysContract#aRegistrationThatDoesNotVerifyIsRefusedAndStoresNothing",
    expects:
      "a registration over another challenge, from another origin, for another relying party, of another type, from a cross-origin frame, with no person present, backed up without being backup eligible, or reporting another public key than the authenticator's -> 422 passkey.invalid, and the passkey is in no list; the same passkey registered as it should be -> 201",
    async run(context) {
      const signing = await readyBlock(context);
      const form = signingForm(context);
      const where: Record<string, string> = asBoolean(path(signing, "register")) ? { form } : {};
      const passkey = await authenticator(context, signing);
      for (const [what, over] of [
        ["another challenge", { challenge: randomBytes(32).toString("base64url") }],
        ["another origin", { origin: ELSEWHERE }],
        ["another relying party", { rpId: "datum-tck.invalid" }],
        ["another type", { type: "webauthn.get" }],
        ["a cross-origin frame", { crossOrigin: true }],
        ["no person present", { flags: VERIFIED | BACKUP_ELIGIBLE | BACKED_UP }],
        ["backed up and not eligible", { flags: PRESENT | VERIFIED | BACKED_UP }],
        ["another public key", { publicKey: (await authenticator(context, signing)).publicKey }]
      ] as [string, Overrides & { challenge?: string; publicKey?: string }][]) {
        const options = await registrationOptions(context, where);
        const { challenge = textAt(options, "challenge"), publicKey = passkey.publicKey, ...rest } = over;
        const body = registration(passkey, { ...(options as object), challenge }, where, rest);
        body.credential["publicKey"] = publicKey;
        expectRefusal(await register(context, body), 422, "passkey.invalid", what);
      }
      const stored = await listed(context, passkey.id, "person");
      check(stored === undefined, () => `a passkey that was refused is listed: ${shown(stored)}`);
      const good = registration(passkey, await registrationOptions(context, where), where);
      expectStatus(await register(context, good), 201, "as it should be");
    }
  }),
  hostCase({
    id: "PKY-12",
    capability: "passkeys",
    order: 1612,
    oracle: "PasskeysContract#aPasskeyThatSignedNothingIsDeleted",
    expects:
      "DELETE of the person's own passkey, which signed nothing -> 200 {id, status: deleted}; it leaves the person's list and the form's, and DELETE and check-challenge of it -> 404 passkey.notFound",
    async run(context) {
      const signing = await readyBlock(context);
      const passkey = await registered(context, signing);
      const reply = await remove(context, passkey.id, "person");
      expectStatus(reply, 200, "the DELETE");
      expectSet(members(reply.json()), ["id", "status"], "the members of the DELETE's answer");
      expectEqual(path(reply.json(), "id"), passkey.id, "the id");
      expectEqual(path(reply.json(), "status"), "deleted", "the status");
      for (const query of ["", `?form=${signingForm(context)}`]) {
        const left = await listed(context, passkey.id, "person", query);
        check(left === undefined, () => `a deleted passkey is listed: ${shown(left)}`);
      }
      expectRefusal(await remove(context, passkey.id, "person"), 404, "passkey.notFound", "a second DELETE");
      const asked = await context.http.send("POST", webauthn(context, `/passkeys/${passkey.id}/check-challenge`), {
        who: "person",
        headers: JSON_ACCEPT
      });
      expectRefusal(asked, 404, "passkey.notFound", "a check-challenge");
    }
  }),
  hostCase({
    id: "PKY-13",
    capability: "passkeys",
    order: 1613,
    oracle: "PasskeysContract#theCheckRouteTestsAPasskeyAndHoldsItsCounter",
    expects:
      "POST .../check-challenge of the person's passkey -> 200 {challenge, token, expires (epoch seconds), rpId, allowCredentials: [that passkey], userVerification}; POST .../check without an assertion -> 400 passkey.bad_request; with an assertion over another challenge, signed for another origin or another relying party (the unsigned origin and rpId beside it are the host's own), or by another key -> 422 passkey.check; a good one, made before those -> 200 {ok: true, lastUsed (epoch seconds)}, so a refused one did not move the counter, and the list says when it was used; its token again -> 400 passkey.challenge; one without user verification -> 422 passkey.check where the check-challenge says required, else 200; a counter that did not go up -> 422 passkey.counter; two assertions of a passkey that keeps no counter (always 0) -> 200 each",
    async run(context) {
      const signing = await readyBlock(context);
      const passkey = await registered(context, signing);
      const route = `/passkeys/${passkey.id}`;
      const ask = async (of = route): Promise<unknown> => {
        const issued = await context.http.send("POST", webauthn(context, `${of}/check-challenge`), {
          who: "person",
          headers: JSON_ACCEPT
        });
        expectStatus(issued, 200, "the check-challenge");
        return issued.json();
      };
      const answer = (options: unknown, assertion: JsonValue, of = route): Promise<Reply> =>
        post(context, `${of}/check`, JSON.stringify({ token: textAt(options, "token"), assertion }), "person");

      const options = await ask();
      const named = ["allowCredentials", "challenge", "expires", "rpId", "token", "userVerification"];
      expectSet(members(options), named, "the members of the check-challenge");
      expectEqual(path(options, "rpId"), path(signing, "rpId"), "rpId");
      check(isEpochSeconds(path(options, "expires")), () => `expires is not in epoch seconds in ${shown(options)}`);
      const allowed = path(options, "allowCredentials");
      check(
        Array.isArray(allowed) && allowed.length === 1 && path(allowed, 0, "id") === passkey.id,
        () => `allowCredentials is not the one passkey: ${shown(allowed)}`
      );
      const token = textAt(options, "token");
      await refused(context, `${route}/check`, { token }, "person", 400, "passkey.bad_request");
      const stranger = (await authenticator(context, signing)).withCredentialId(passkey.id);
      // The good assertion has the lowest counter and is sent after the refused ones.
      const tested = await ask();
      const made = await passkey.assertion(textAt(tested, "challenge"));
      const { counter } = passkey;
      const another = randomBytes(32).toString("base64url");
      expectRefusal(
        await answer(options, await passkey.assertion(another)),
        422,
        "passkey.check",
        "over another challenge"
      );
      for (const [what, by, over] of [
        ["from another origin", passkey, { origin: ELSEWHERE }],
        ["for another relying party", passkey, { rpId: "datum-tck.invalid" }],
        ["by another key", stranger, {}]
      ] as [string, SoftwareAuthenticator, Overrides][]) {
        const fresh = await ask();
        const wrong = await by.assertion(textAt(fresh, "challenge"), over);
        expectRefusal(await answer(fresh, wrong), 422, "passkey.check", what);
      }
      const good = await answer(tested, made);
      expectStatus(good, 200, "a good assertion");
      expectSet(members(good.json()), ["lastUsed", "ok"], "the members of the check's answer");
      expectEqual(path(good.json(), "ok"), true, "ok");
      check(isEpochSeconds(path(good.json(), "lastUsed")), () => `lastUsed is not in epoch seconds in ${good.text()}`);
      const used = textAt(await listed(context, passkey.id, "person"), "lastUsed");
      check(ISO.test(used), () => `the list's lastUsed is not ISO 8601 after a check: ${shown(used)}`);
      expectRefusal(await answer(tested, made), 400, "passkey.challenge", "the token again");
      const unasked = await ask();
      const unverified = await passkey.assertion(textAt(unasked, "challenge"), { flags: UNVERIFIED });
      const lax = await answer(unasked, unverified);
      if (path(unasked, "userVerification") === "required")
        expectRefusal(lax, 422, "passkey.check", "without user verification");
      else expectStatus(lax, 200, "without user verification");
      const last = await ask();
      passkey.counter = counter - 1;
      expectRefusal(
        await answer(last, await passkey.assertion(textAt(last, "challenge"))),
        422,
        "passkey.counter",
        "a counter that did not go up"
      );
      const uncounted = await registered(context, signing, false);
      const its = `/passkeys/${uncounted.id}`;
      for (const what of ["a passkey that keeps no counter", "a passkey that keeps no counter, again"]) {
        const fresh = await ask(its);
        const zero = await uncounted.assertion(textAt(fresh, "challenge"));
        expectStatus(await answer(fresh, zero, its), 200, what);
      }
    }
  }),
  hostCase({
    id: "PKY-14",
    capability: "passkeys",
    order: 1614,
    oracle: "PasskeysContract#aSubmissionSignedWithAPasskeyIsTakenOnce",
    expects:
      "where --signing-form is the kit's datum-security-suite-b and the submissions route is on (as for every case after this one), as the person: CTL-01's answers under a name of the case's own, signed as the signing block says -> 200 accepted with a digest, and the list says when the passkey was used; the same document again, and the same answers signed again -> 422 signature.invalid; other answers signed with a counter that did not go up -> 422 signature.invalid, and with one that did -> 200; in the other placement (embedded or wrapper) -> 200; two documents signed by a passkey that keeps no counter (always 0) -> 200 each",
    async run(context) {
      const { signing, sign, deliver } = await signer(context);
      const passkey = await registered(context, signing);
      const first = await sign(passkey, "Kit One");
      const taken = await deliver(first);
      expectStatus(taken, 200, "signed");
      expectEqual(path(taken.json(), "status"), "accepted", "the receipt's status");
      check(/^[0-9a-f]{64}$/.test(textAt(taken.json(), "digest")), () => `no digest in ${taken.describe()}`);
      const used = textAt(await listed(context, passkey.id, "person"), "lastUsed");
      check(ISO.test(used), () => `the list's lastUsed is not ISO 8601 after a submission: ${shown(used)}`);
      expectRefusal(await deliver(first), 422, "signature.invalid", "the same document again");
      const again = await sign(passkey, "Kit One");
      expectRefusal(await deliver(again), 422, "signature.invalid", "the same answers signed again");
      // The highest counter the host took is the first signature's.
      passkey.counter -= 2;
      const stuck = await sign(passkey, "Kit Two");
      expectRefusal(await deliver(stuck), 422, "signature.invalid", "a counter that did not go up");
      expectStatus(await deliver(await sign(passkey, "Kit Two")), 200, "a counter that went up");
      const placement = textAt(signing, "placement") === "wrapper" ? "embedded" : "wrapper";
      expectStatus(await deliver(await sign(passkey, "Kit Three", { placement })), 200, `placement ${placement}`);
      const uncounted = await registered(context, signing, false);
      expectStatus(await deliver(await sign(uncounted, "Kit One")), 200, "a passkey that keeps no counter");
      expectStatus(await deliver(await sign(uncounted, "Kit Two")), 200, "a passkey that keeps no counter, again");
    }
  }),
  hostCase({
    id: "PKY-15",
    capability: "passkeys",
    order: 1615,
    oracle: "PasskeysContract#aSignatureThatDoesNotCoverTheSubmissionIsRefused",
    expects:
      "real signatures, as the person: over another scope or another statement than the form's -> 409 signature.stale; by a passkey nobody registered -> 422 signature.unknown; with the answers changed afterwards, made over another scope or statement and labelled as the form's, by another key under the passkey's id, signed for another origin or another relying party (the unsigned origin and rpId beside it are the host's own), from a cross-origin frame or one with a topOrigin, of another type, with no person present, backed up without being backup eligible, or with two signing times 90 seconds apart -> 422 signature.invalid; the same answers, signed as they should be before all of those and sent after them -> 200, so nothing refused was counted as used or moved the counter",
    async run(context) {
      const { signing, sign, deliver } = await signer(context);
      const passkey = await registered(context, signing);
      const stranger = await authenticator(context, signing);
      const scope = textAt(signing, "scope");
      const statement = textAt(signing, "statement");
      const otherScope = scope === "values" ? "envelope" : "values";
      const otherWords = `${statement} And more.`;
      const signed = (over: Partial<SignOptions> = {}, by = passkey): Promise<Record<string, JsonValue>> =>
        sign(by, "Kit Four", over);

      // The good document has the lowest counter and is sent after the refused ones.
      const good = await signed();
      const changed = await signed();
      const payload = (changed["payload"] ?? changed) as { submission: { values: Record<string, JsonValue> } };
      payload.submission.values = { ...payload.submission.values, name: "Kit Five" };
      const rescoped = await signed({ scope: otherScope });
      (signatureOf(rescoped)["format"] as Record<string, JsonValue>)["scope"] = scope;
      const reworded = await signed({ statement: otherWords });
      if (statement === "") delete signatureOf(reworded)["statement"];
      else signatureOf(reworded)["statement"] = statement;
      const redated = await signed();
      signatureOf(redated)["signedAt"] = Date.now() - 1.5 * MINUTE;
      for (const [what, document, status, code] of [
        ["another scope", await signed({ scope: otherScope }), 409, "signature.stale"],
        ["another statement", await signed({ statement: otherWords }), 409, "signature.stale"],
        ["a passkey nobody registered", await signed({}, stranger), 422, "signature.unknown"],
        ["answers changed afterwards", changed, 422, "signature.invalid"],
        ["another scope labelled as the form's", rescoped, 422, "signature.invalid"],
        ["another statement labelled as the form's", reworded, 422, "signature.invalid"],
        ["another key", await signed({}, stranger.withCredentialId(passkey.id)), 422, "signature.invalid"],
        ["another origin", await signed({ origin: ELSEWHERE }), 422, "signature.invalid"],
        ["a cross-origin frame", await signed({ crossOrigin: true }), 422, "signature.invalid"],
        ["a topOrigin", await signed({ topOrigin: ELSEWHERE }), 422, "signature.invalid"],
        ["another relying party", await signed({ rpId: "datum-tck.invalid" }), 422, "signature.invalid"],
        ["another type", await signed({ type: "webauthn.create" }), 422, "signature.invalid"],
        [
          "no person present",
          await signed({ flags: VERIFIED | BACKUP_ELIGIBLE | BACKED_UP }),
          422,
          "signature.invalid"
        ],
        [
          "backed up and not eligible",
          await signed({ flags: PRESENT | VERIFIED | BACKED_UP }),
          422,
          "signature.invalid"
        ],
        ["two signing times", redated, 422, "signature.invalid"]
      ] as const) {
        expectRefusal(await deliver(document), status, code, what);
      }
      expectStatus(await deliver(good), 200, "as it should be");
    }
  }),
  hostCase({
    id: "PKY-16",
    capability: "passkeys",
    order: 1616,
    oracle: "PasskeysContract#aRemovedPasskeySignsNothing",
    expects:
      "DELETE of a passkey that signed a stored submission -> 200 {id, status: removed}, and it is in no list; a submission it signs afterwards -> 422 signature.unusable with --passkey-owners (the host still knows whose it was), else 422 signature.unknown; one signed by a passkey deleted before it signed anything -> 422 signature.unknown",
    async run(context) {
      const { signing, sign, deliver } = await signer(context);
      const passkey = await registered(context, signing);
      expectStatus(await deliver(await sign(passkey, "Kit Six")), 200, "before");
      const reply = await remove(context, passkey.id, "person");
      expectStatus(reply, 200, "the DELETE");
      expectEqual(path(reply.json(), "status"), "removed", "the status of a passkey a stored submission names");
      const left = await listed(context, passkey.id, "person");
      check(left === undefined, () => `a removed passkey is listed: ${shown(left)}`);
      const code = context.target.passkeyOwners ? "signature.unusable" : "signature.unknown";
      expectRefusal(await deliver(await sign(passkey, "Kit Seven")), 422, code, "a removed passkey");
      const unused = await registered(context, signing);
      expectStatus(await remove(context, unused.id, "person"), 200, "the DELETE of an unused passkey");
      expectRefusal(await deliver(await sign(unused, "Kit Seven")), 422, "signature.unknown", "a deleted passkey");
    }
  }),
  hostCase({
    id: "PKY-17",
    capability: "passkeys",
    order: 1617,
    oracle: "PasskeysContract#aSignatureNeedsUserVerificationWhereTheFormAsksForIt",
    expects:
      "where the signing block's userVerification is required: a submission signed without it -> 422 signature.invalid, and the same answers signed with it -> 200; where it is preferred or discouraged: signed without it -> 200. A registration without it follows the challenge's userVerification the same way: required -> 422 passkey.invalid, else 201",
    async run(context) {
      const { signing, sign, deliver } = await signer(context);
      const where: Record<string, string> = asBoolean(path(signing, "register")) ? { form: FORM_B } : {};
      const unverified = await authenticator(context, signing);
      const options = await registrationOptions(context, where);
      const body = registration(unverified, options, where, { flags: UNVERIFIED });
      const made = await register(context, body);
      if (path(options, "userVerification") === "required")
        expectRefusal(made, 422, "passkey.invalid", "a registration without user verification");
      else expectStatus(made, 201, "a registration without user verification");

      const passkey = await registered(context, signing);
      const reply = await deliver(await sign(passkey, "Kit Eight", { flags: UNVERIFIED }));
      if (path(signing, "userVerification") === "required") {
        expectRefusal(reply, 422, "signature.invalid", "a signature without user verification");
        expectStatus(await deliver(await sign(passkey, "Kit Eight")), 200, "a signature with it");
      } else {
        expectStatus(reply, 200, "a signature without user verification");
      }
    }
  }),
  hostCase({
    id: "PKY-18",
    capability: "passkeys",
    order: 1618,
    oracle: "PasskeysContract#aBrowserWithoutPasskeysPassesOnlyWhereTheFormAcceptsIt",
    expects:
      "where the form requires a signature: an unsigned submission as the person with X-Datum-Signing: unavailable -> 200 where the signing block says unavailable: accept, else 422 signature.required; with any other word in the header -> 422 signature.required; the header beside a signature nobody's passkey made -> 422 signature.unknown",
    async run(context) {
      const { signing, answers, sign, deliver } = await signer(context);
      assume(path(signing, "mode") === "required", "the signing form does not require a signature");
      const says = (word: string): Record<string, string> => ({ "X-Datum-Signing": word });
      const unsigned = answers("Kit Nine");
      const reply = await deliver(unsigned, "person", says("unavailable"));
      if (path(signing, "unavailable") === "accept") expectStatus(reply, 200, "a browser without passkeys");
      else expectRefusal(reply, 422, "signature.required", "a browser without passkeys");
      const other = await deliver(unsigned, "person", says("available"));
      expectRefusal(other, 422, "signature.required", "another word in the header");
      const stranger = await sign(await authenticator(context, signing), "Kit Nine");
      const beside = await deliver(stranger, "person", says("unavailable"));
      expectRefusal(beside, 422, "signature.unknown", "the header beside a signature");
    }
  }),
  hostCase({
    id: "PKY-19",
    capability: "passkeys",
    order: 1619,
    oracle: "PasskeysContract#theDryRunReportsTheSignatureAndSpendsNothing",
    expects:
      "where the person may use POST <api>/submissions/test: a signed document -> 200 outcome accepted with the signature check's verdict in signature; one over another scope -> 200 outcome rejected at stage signature with signature.stale; the first delivered afterwards -> 200, since a dry run uses nothing up; dry-run again -> rejected at stage signature with signature.invalid",
    async run(context) {
      const { signing, sign, deliver } = await signer(context);
      const dryRun = (document: Record<string, JsonValue>): Promise<Reply> =>
        context.http.send("POST", context.api("/submissions/test"), {
          contentType: "application/json",
          body: delivered(document),
          who: "person",
          headers: JSON_ACCEPT
        });
      const passkey = await registered(context, signing);
      const document = await sign(passkey, "Kit Ten");
      const accepted = await dryRun(document);
      assume(!routeIsOff(accepted), "the dry run is off");
      assume(accepted.status !== 401 && accepted.status !== 403, "the person may not use the dry run");
      expectStatus(accepted, 200, "a dry run");
      expectEqual(path(accepted.json(), "outcome"), "accepted", "the outcome of a signed document");
      check(isRecord(path(accepted.json(), "signature")), () => `no signature verdict in ${accepted.describe()}`);
      const rejected = (reply: Reply, code: string, what: string): void => {
        expectStatus(reply, 200, what);
        expectEqual(path(reply.json(), "outcome"), "rejected", `${what}: the outcome`);
        expectEqual(path(reply.json(), "stage"), "signature", `${what}: the stage`);
        expectEqual(path(reply.json(), "errors", 0, "code"), code, `${what}: the code`);
      };
      const scope = path(signing, "scope") === "values" ? "envelope" : "values";
      rejected(await dryRun(await sign(passkey, "Kit Ten", { scope })), "signature.stale", "another scope");
      expectStatus(await deliver(document), 200, "the document delivered after its dry run");
      rejected(await dryRun(document), "signature.invalid", "a dry run of a document already sent");
    }
  }),
  hostCase({
    id: "PKY-20",
    capability: "passkeys",
    order: 1620,
    oracle: "PasskeysContract#aPasskeySignsOnlyForItsOwner",
    expects:
      "with --passkey-owners: a document the person's passkey signed, delivered by the other person -> 422 signature.unusable; by a visitor -> 422 signature.sign_in where the signing block says signIn (signed, and unsigned where the mode is required), else 422 signature.unusable; by the person -> 200",
    async run(context) {
      assume(context.target.passkeyOwners, "the host does not check a passkey's owner (--passkey-owners)");
      const { signing, answers, sign, deliver } = await signer(context);
      const document = await sign(await registered(context, signing), "Kit Eleven");
      expectRefusal(await deliver(document, "other-person"), 422, "signature.unusable", "the other person");
      const signIn = asBoolean(path(signing, "signIn"));
      const code = signIn ? "signature.sign_in" : "signature.unusable";
      expectRefusal(await deliver(document, "visitor"), 422, code, "a visitor");
      if (signIn && path(signing, "mode") === "required") {
        const unsigned = await deliver(answers("Kit Eleven"), "visitor");
        expectRefusal(unsigned, 422, "signature.sign_in", "a visitor, unsigned");
      }
      expectStatus(await deliver(document), 200, "its owner");
    }
  }),
  hostCase({
    id: "PKY-21",
    capability: "passkeys",
    order: 1621,
    oracle: "PasskeysContract#aSignatureOutsideTheSigningWindowIsRefused",
    expects:
      "with --signing-window <seconds>: a submission whose signature says it was made a minute more than that ago, or as far ahead -> 422 signature.invalid; one made half the window ago -> 200",
    async run(context) {
      const { signingWindow } = context.target;
      assume(signingWindow !== undefined, "the host names no signing window (--signing-window)");
      const { signing, sign, deliver } = await signer(context);
      const passkey = await registered(context, signing);
      const span = signingWindow * 1000;
      for (const [what, away] of [
        ["too long ago", -span - MINUTE],
        ["too far ahead", span + MINUTE]
      ] as const) {
        const late = await sign(passkey, "Kit Twelve", { at: Date.now() + away });
        expectRefusal(await deliver(late), 422, "signature.invalid", what);
      }
      const inside = await sign(passkey, "Kit Twelve", { at: Date.now() - span / 2 });
      expectStatus(await deliver(inside), 200, "inside the window");
    }
  }),
  hostCase({
    id: "PKY-22",
    capability: "passkeys",
    order: 1622,
    oracle: "PasskeysContract#aSignatureMadeForAnotherFormIsRefused",
    expects:
      "whatever the signing block's scope (values, the answers alone, is the one to run it with): a real signature over the same answers, made for the kit's datum-security-suite or for another version of the signing form, and delivered on a document of the signing form -> 422 signature.invalid; one made for the signing form and its version, before those and sent after them -> 200",
    async run(context) {
      const { signing, sign, deliver } = await signer(context);
      const passkey = await registered(context, signing);
      /** The signing form's document, under a signature made for this form and version. */
      const madeFor = async (id: string, version: string): Promise<Record<string, JsonValue>> => {
        const document = await sign(passkey, "Kit Thirteen", {}, { id, version });
        const envelope = (document["payload"] ?? document) as Record<string, JsonValue>;
        const versions = envelope["versionContext"] as Record<string, JsonValue>;
        envelope["versionContext"] = { ...versions, form: { id: FORM_B, version: VERSION } };
        return document;
      };
      const own = await madeFor(FORM_B, VERSION);
      for (const [what, id, version] of [
        ["made for another form", FORM, VERSION],
        ["made for another version of the form", FORM_B, `${VERSION}.1`]
      ] as const) {
        expectRefusal(await deliver(await madeFor(id, version)), 422, "signature.invalid", what);
      }
      expectStatus(await deliver(own), 200, "made for the form");
    }
  }),
  hostCase({
    id: "PKY-23",
    capability: "passkeys",
    order: 1623,
    oracle: "PasskeysContract#aRevokedPasskeyIsKeptAndSignsNothing",
    expects:
      "with --revoke-path: a passkey that signed a submission (200), then revoked by POST <revoke path>/<passkey id> as the person -> the person's list has it with revoked: true, and the form's list does not; its check-challenge, and a check with a good assertion over a challenge from before, or with a token nobody issued -> 409 passkey.revoked; a submission it signs -> 422 signature.unusable; DELETE of it -> 200 {id, status: removed}",
    async run(context) {
      const { revokePath, baseUrl } = context.target;
      assume(revokePath !== undefined, "the host names no route that revokes a passkey (--revoke-path)");
      const { signing, sign, deliver } = await signer(context);
      const passkey = await registered(context, signing);
      expectStatus(await deliver(await sign(passkey, "Kit Fourteen")), 200, "before it was revoked");
      const issued = await checkChallenge(context, passkey.id);
      expectStatus(issued, 200, "the check-challenge before it was revoked");
      const told = await context.http.send("POST", `${baseUrl}${revokePath}/${passkey.id}`, {
        who: "person",
        headers: JSON_ACCEPT
      });
      check(told.status >= 200 && told.status < 300, () => `the host did not revoke the passkey: ${told.describe()}`);

      expectEqual(path(await listed(context, passkey.id, "person"), "revoked"), true, "the person's list: revoked");
      const offered = await listed(context, passkey.id, "person", `?form=${FORM_B}`);
      check(offered === undefined, () => `the form's list has a revoked passkey: ${shown(offered)}`);
      expectRefusal(await checkChallenge(context, passkey.id), 409, "passkey.revoked", "its check-challenge");
      const route = `/passkeys/${passkey.id}/check`;
      const good = await checkOf(passkey, issued.json());
      expectRefusal(
        await post(context, route, good, "person"),
        409,
        "passkey.revoked",
        "a check over a good challenge"
      );
      const unknown = JSON.stringify({ ...(JSON.parse(good) as object), token: "never-issued" });
      expectRefusal(await post(context, route, unknown, "person"), 409, "passkey.revoked", "a check with no challenge");
      const late = await deliver(await sign(passkey, "Kit Fifteen"));
      expectRefusal(late, 422, "signature.unusable", "a submission it signs");
      const reply = await remove(context, passkey.id, "person");
      expectStatus(reply, 200, "the DELETE");
      expectEqual(path(reply.json(), "status"), "removed", "the status of a passkey a stored submission names");
    }
  }),
  hostCase({
    id: "PKY-24",
    capability: "passkeys",
    order: 1624,
    oracle: "PasskeysContract#aPasskeyMadeAtOneFormSignsNoOther",
    expects:
      "with --other-signing-form, on a host that makes passkeys at its forms: a passkey made at that form names it as formId in the person's list, is in that form's list and not in the signing form's, and a submission of the signing form it signs -> 422 signature.unusable; one made at the signing form is in its list and not in the other's, and signs the same answers -> 200",
    async run(context) {
      const { otherSigningForm } = context.target;
      assume(otherSigningForm !== undefined, "the host names no other form that makes passkeys (--other-signing-form)");
      const { signing, sign, deliver } = await signer(context);
      assume(asBoolean(path(signing, "register")), "the host makes no passkeys at its forms");
      const elsewhere = await registeredAt(context, signing, otherSigningForm);
      const own = await registeredAt(context, signing, FORM_B);
      for (const [passkey, form, other] of [
        [elsewhere, otherSigningForm, FORM_B],
        [own, FORM_B, otherSigningForm]
      ] as const) {
        expectEqual(path(await listed(context, passkey.id, "person"), "formId"), form, `made at ${form}: formId`);
        const offered = await listed(context, passkey.id, "person", `?form=${form}`);
        check(offered !== undefined, () => `the list of ${form} has not the passkey made at it`);
        const wrong = await listed(context, passkey.id, "person", `?form=${other}`);
        check(wrong === undefined, () => `the list of ${other} has a passkey made at ${form}: ${shown(wrong)}`);
      }
      const foreign = await deliver(await sign(elsewhere, "Kit Sixteen"));
      expectRefusal(foreign, 422, "signature.unusable", "a passkey made at another form");
      expectStatus(await deliver(await sign(own, "Kit Sixteen")), 200, "a passkey made at the form");
    }
  }),
  hostCase({
    id: "PKY-25",
    capability: "passkeys",
    order: 1625,
    oracle: "PasskeysContract#aChallengeServesNothingOnceItHasExpired",
    expects:
      "where a challenge holds 30 seconds or less (expires, against the host's clock by its Date header, or the kit's where it sends none): a registration and a check, each right but sent when the challenge has expired -> 400 passkey.challenge; the same passkey registered, and the other checked, over a new challenge -> 201 and 200. The case waits for the two to expire",
    async run(context) {
      const signing = await readyBlock(context);
      const issued = await post(context, "/challenge", "{}", "person");
      const ahead = issued.clockAhead();
      expectStatus(issued, 200, "the challenge");
      const options = issued.json();
      const holds = Number(path(options, "expires")) - (Date.now() + ahead) / 1000;
      // A lifetime reads up to a second long, since the Date is whole seconds.
      assume(
        holds <= LONGEST_LIFETIME + 1,
        `a challenge of this host holds ${Math.round(holds)} s: this case waits ${LONGEST_LIFETIME} s at most`
      );
      const passkey = await authenticator(context, signing);
      const body = registration(passkey, options, {});
      const tested = await registered(context, signing);
      const route = `/passkeys/${tested.id}/check`;
      const asked = await checkChallenge(context, tested.id);
      expectStatus(asked, 200, "the check-challenge");
      const answer = await checkOf(tested, asked.json());
      const last = Math.max(Number(path(options, "expires")), Number(path(asked.json(), "expires")));
      // A challenge holds through the second it expires in.
      await sleepUntil((last + 1) * 1000 + 100 - ahead);
      expectRefusal(await register(context, body), 400, "passkey.challenge", "a registration that came too late");
      expectRefusal(
        await post(context, route, answer, "person"),
        400,
        "passkey.challenge",
        "a check that came too late"
      );
      const again = registration(passkey, await registrationOptions(context, {}), {});
      expectStatus(await register(context, again), 201, "the registration over a new challenge");
      const fresh = await checkChallenge(context, tested.id);
      expectStatus(fresh, 200, "a new check-challenge");
      expectStatus(
        await post(context, route, await checkOf(tested, fresh.json()), "person"),
        200,
        "the check over a new challenge"
      );
    }
  }),
  hostCase({
    id: "PKY-26",
    capability: "passkeys",
    order: 1626,
    oracle: "PasskeysContract#thePasskeyRoutesCountWhatIsAskedOfAForm",
    expects:
      "with --passkey-flood, on a host whose per-form limit is under 120 and whose address limit is over twice that plus 20 (the case meets the per-form limit twice, from one address), as the person: POST /challenge for the signing form (skipped where the block does not say register) up to 120 times, 200 each until 429 flood with a Retry-After of whole seconds; past the limit a register at that form -> 429 flood (its token is not looked at) and a context of no kind -> 403 signing.context, which is judged before the limit; what does not name the form is not held to its count: a body that is no object -> 400, a form that is not signed -> 404 signing.off and a challenge for the account -> 200; then check-challenge of a passkey up to 120 times, the same way, and past that limit check-challenge of a passkey nobody has -> 404 passkey.notFound; the check, the lists and the DELETE are not throttled: 400 passkey.bad_request, 200 and 200",
    async run(context) {
      assume(context.target.passkeyFlood, "the host's limits are not the passkeys cases' to spend (--passkey-flood)");
      const signing = await readyBlock(context);
      const form = signingForm(context);
      const passkey = await registered(context, signing);
      const ask = (body: object): Promise<Reply> => post(context, "/challenge", JSON.stringify(body), "person");
      if (asBoolean(path(signing, "register"))) {
        await askUntilFlood(() => ask({ form }), FORM_TRIES, 200, "a challenge for the form");
        const late = registration(await authenticator(context, signing), LATE_OPTIONS, { form });
        expectFlood(await register(context, late), "a registration at the form");
        await refused(context, "/challenge", { form, context: "tck" }, "person", 403, "signing.context");
        await refused(context, "/challenge", [], "person", 400, "passkey.bad_request");
        await refused(context, "/challenge", { form: NO_SUCH_FORM }, "person", 404, "signing.off");
        expectStatus(await ask({}), 200, "a challenge for the account");
      }
      await askUntilFlood(() => checkChallenge(context, passkey.id), FORM_TRIES, 200, "a check-challenge");
      expectRefusal(await checkChallenge(context, PASSKEY_ID), 404, "passkey.notFound", "a passkey nobody has");
      await refused(context, `/passkeys/${passkey.id}/check`, {}, "person", 400, "passkey.bad_request");
      for (const query of ["", `?form=${form}`]) {
        check((await listed(context, passkey.id, "person", query)) !== undefined, "a list has not the passkey");
      }
      expectStatus(await remove(context, passkey.id, "person"), 200, "the DELETE");
    }
  }),
  hostCase({
    id: "PKY-27",
    capability: "passkeys",
    order: 1627,
    oracle: "PasskeysContract#thePasskeyRoutesCountAnAddressBeforeTheyReadABody",
    expects:
      "with --passkey-flood, from an address with budget left: POST /challenge as a visitor with the body { up to 700 times, 400 each until 429 flood with a Retry-After of whole seconds; past the limit { on /register, a body over 64 KiB (not 413) and check-challenge of a passkey nobody has (not 404) -> 429 flood; { on <api>/submissions -> 429 flood where that route is on, since the routes share one count; text/plain -> 415, and the check of a passkey nobody has -> 404 passkey.notFound and the person's list -> 200, neither of them counted",
    async run(context) {
      assume(context.target.passkeyFlood, "the host's limits are not the passkeys cases' to spend (--passkey-flood)");
      await readyBlock(context);
      const broken = (): Promise<Reply> => post(context, "/challenge", "{", "visitor");
      await askUntilFlood(broken, ADDRESS_TRIES, 400, "a body that does not parse");
      expectFlood(await post(context, "/register", "{", "visitor"), "a registration that does not parse");
      const large = JSON.stringify({ label: "x".repeat(65536) });
      expectFlood(await post(context, "/challenge", large, "visitor"), "a body over 64 KiB");
      expectFlood(await checkChallenge(context, PASSKEY_ID), "a check-challenge");
      const submission = await context.http.postJson(context.api("/submissions"), "{");
      if (!routeIsOff(submission)) expectFlood(submission, "a submission from the same address");
      const typed = await context.http.send("POST", webauthn(context, "/challenge"), {
        contentType: "text/plain",
        body: "{}",
        headers: JSON_ACCEPT
      });
      expectRefusal(typed, 415, "unsupported_media_type", "text/plain past the limit");
      await refused(context, `/passkeys/${PASSKEY_ID}/check`, {}, "person", 404, "passkey.notFound");
      await listed(context, PASSKEY_ID, "person");
    }
  })
];

export const SIGNED_CASES: readonly HostCase[] = CASES.map(tidied);
