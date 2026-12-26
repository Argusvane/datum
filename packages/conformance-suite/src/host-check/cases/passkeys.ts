import {
  hostCase,
  type CapabilityModule,
  type CaseContext,
  type Probe,
  type ProbeContext,
  type ProbeOutcome
} from "../case.js";
import { assume, check, expectCode, expectEqual, expectHeadRefused, expectRefusal, expectStatus } from "../expect.js";
import { TransportError, type Reply } from "../http.js";
import {
  checked,
  controlValues,
  delivered,
  envelopeFor,
  FORM_B,
  signedWrapper,
  VERSION,
  type Control
} from "../fixtures.js";
import { asBoolean, asString, isRecord, path, type JsonValue } from "../json.js";
import { CSRF_TOKEN, REACHABLE } from "../preflight.js";
import type { Who } from "../target.js";

/**
 * PKY: the passkey endpoints' wire contract without an authenticator (the Java kit's PasskeysContract): the signing
 * block a page reads, who may ask for a registration challenge, the challenge's shape, the order of the register
 * refusals (400 passkey.bad_request, 400 passkey.challenge for a token never issued, 422 passkey.invalid for a credential
 * that does not verify, then the token is spent), a person's own list, 404 for a passkey that is not theirs, what each
 * context of a challenge asks, what a token is bound to, 503 where passkeys are not set up, and what a form asks of the
 * signature on a delivery (one, over the form's scope and statement, by a passkey the host knows). The host
 * names a form that asks for a signature (--signing-form) and the kit makes requests as --person-header and
 * --other-person-header. The full ceremony (register, sign, replay, revoke) stays in the Spring passkeys example; the
 * Java contract asserts nothing that needs an authenticator, so neither does this port (a software authenticator is
 * not needed for these nine cases, and is not built).
 */
const JSON_ACCEPT = { Accept: "application/json" };
const PASSKEY_ID = "AAAAAAAAAAAAAAAAAAAAAA";
const NO_SUCH_FORM = "datum-tck-no-such-form";

const webauthn = (context: CaseContext, rest: string): string => `${context.target.webAuthnPath}${rest}`;

function signingForm(context: CaseContext): string {
  const form = context.target.signingForm;
  assume(form !== undefined, "the host names no form that asks for a passkey signature");
  return form;
}

function post(context: CaseContext, rest: string, json: string, who: Who): Promise<Reply> {
  return context.http.send("POST", webauthn(context, rest), {
    contentType: "application/json",
    body: json,
    who,
    headers: JSON_ACCEPT
  });
}

/** Whether nothing answers at the route: a 404 without a Datum error code. */
function routeIsOff(reply: Reply): boolean {
  return reply.status === 404 && !(reply.isJson() && reply.code() !== "");
}

/** A signature entry over this scope and statement, by a passkey no host has stored: its assertion verifies nowhere. */
function assertion(scope: string, statement: string): Record<string, JsonValue> {
  const now = Date.now();
  return {
    participantId: "datum-host-check",
    algorithm: "webauthn-es256",
    signature: "AA",
    signedAt: now,
    format: { scope, placement: "embedded", digest: "sha-256", canonicalization: "jcs" },
    ...(statement !== "" ? { statement } : {}),
    webauthn: {
      credentialId: PASSKEY_ID,
      authenticatorData: "AA",
      clientDataJSON: "e30",
      signature: "AA",
      signedAt: new Date(now).toISOString()
    }
  };
}

const challengeBody = (context: CaseContext): string =>
  JSON.stringify({ form: signingForm(context), context: "submit" });

/** The signing block the page reads, as the visitor or the person. */
async function signingBlock(context: CaseContext, who: Who): Promise<unknown> {
  const page = await context.http.get(webauthn(context, `/passkeys?form=${signingForm(context)}`), who, JSON_ACCEPT);
  expectStatus(page, 200, "the signing block");
  return path(page.json(), "signing");
}

/** The signing block of a host with passkeys set up; the case is skipped on a host without. */
async function readyBlock(context: CaseContext): Promise<unknown> {
  const signing = await signingBlock(context, "visitor");
  assume(asBoolean(path(signing, "ready")), "passkeys are not set up on this host");
  return signing;
}

/** A challenge or registration that is refused with this status and code. */
async function refused(
  context: CaseContext,
  rest: string,
  body: unknown,
  who: Who,
  status: number,
  code: string
): Promise<Reply> {
  const text = JSON.stringify(body);
  const reply = await post(context, rest, text, who);
  expectStatus(reply, status, `${who}: ${text}`);
  expectCode(reply, code, `${who}: ${text}`);
  return reply;
}

/** The WebAuthn routes are on: a router's 404 (no Datum error body) for the passkeys read means off or elsewhere. */
const PASSKEY_ROUTE: Probe = {
  id: "passkey-route",
  checks:
    "GET <webauthn-path>/passkeys[?form=<signing-form>] does not answer a router's 404 (the passkey routes are on)",
  async run(context: ProbeContext): Promise<ProbeOutcome> {
    const form = context.target.signingForm;
    const query = form === undefined ? "" : `?form=${encodeURIComponent(form)}`;
    let reply: Reply;
    try {
      reply = await context.probe("GET", `${context.target.baseUrl}${context.target.webAuthnPath}/passkeys${query}`, {
        headers: JSON_ACCEPT
      });
    } catch (error) {
      if (error instanceof TransportError)
        return { status: "missing", message: `cannot reach ${context.target.baseUrl}: ${error.message}` };
      throw error;
    }
    const code = reply.isJson() ? asString(path(reply.json(), "errors", 0, "code")) : "";
    if (reply.status === 404 && code === "") {
      return {
        status: "missing",
        message: `the passkey routes are off or elsewhere (GET ${reply.path} -> 404 without a Datum error code): switch them on for this test deployment, pass --webauthn-path, or leave passkeys out of --capabilities`
      };
    }
    return reply.status === 200
      ? { status: "ok", message: "the passkey routes are on" }
      : {
          status: "unknown",
          message: `GET ${reply.path} -> ${reply.status}${code !== "" ? ` ${code}` : ""}; the cases will tell`
        };
  }
};

export const PASSKEYS: CapabilityModule = {
  capability: "passkeys",
  // No module-level assumption: the Java contract assumes a signing form per method (form()), and PKY-04 never needs one,
  // so with no --signing-form PKY-04 alone runs, as in HostTck.
  probes: [REACHABLE, CSRF_TOKEN, PASSKEY_ROUTE],
  cases: [
    hostCase({
      id: "PKY-01",
      capability: "passkeys",
      order: 1601,
      oracle: "PasskeysContract#aPageReadsTheSigningBlockAndAVisitorHasNoPasskeys",
      expects:
        "GET <webauthn-path>/passkeys?form=<signing-form> as a visitor -> 200 JSON with passkeys: [] and signing {mode required|optional, scope, placement, userVerification, unavailable, rpId, ready, register, signIn, signedIn: false}; as a person signedIn is true and signIn is false",
      async run(context) {
        const page = await context.http.send("GET", webauthn(context, `/passkeys?form=${signingForm(context)}`), {
          headers: JSON_ACCEPT
        });
        expectStatus(page, 200);
        const body = page.json();
        const passkeys = path(body, "passkeys");
        check(Array.isArray(passkeys), () => `passkeys is not an array in ${page.text()}`);
        expectEqual(passkeys.length, 0, "a visitor's passkeys");
        const signing = path(body, "signing");
        const mode = asString(path(signing, "mode"));
        check(
          mode === "required" || mode === "optional",
          () => `signing.mode is ${JSON.stringify(mode)}, expected required or optional in ${JSON.stringify(signing)}`
        );
        for (const member of ["scope", "placement", "userVerification", "unavailable", "rpId"]) {
          check(
            typeof path(signing, member) === "string",
            () => `signing.${member} is not text in ${JSON.stringify(signing)}`
          );
        }
        for (const member of ["ready", "register", "signIn", "signedIn"]) {
          check(
            typeof path(signing, member) === "boolean",
            () => `signing.${member} is not a boolean in ${JSON.stringify(signing)}`
          );
        }
        expectEqual(path(signing, "signedIn"), false, "a visitor's signedIn");
        const own = await signingBlock(context, "person");
        expectEqual(path(own, "signedIn"), true, "a person's signedIn");
        expectEqual(path(own, "signIn"), false, "a person's signIn");
      }
    }),
    hostCase({
      id: "PKY-02",
      capability: "passkeys",
      order: 1602,
      oracle: "PasskeysContract#aVisitorMayAskForAChallengeOnlyWhereSigningNeedsNoSignIn",
      expects:
        "POST <webauthn-path>/challenge {form, context: submit} as a visitor -> 403 signing.sign_in when the signing block says signIn, else 200; as a person with text/plain -> 415",
      async run(context) {
        const signing = await readyBlock(context);
        const anonymous = await post(context, "/challenge", challengeBody(context), "visitor");
        if (asBoolean(path(signing, "signIn"))) {
          expectStatus(anonymous, 403);
          expectEqual(anonymous.code(), "signing.sign_in", "the code");
        } else {
          expectStatus(anonymous, 200);
        }
        const wrongType = await context.http.send("POST", webauthn(context, "/challenge"), {
          contentType: "text/plain",
          body: challengeBody(context),
          who: "person"
        });
        expectStatus(wrongType, 415);
      }
    }),
    hostCase({
      id: "PKY-03",
      capability: "passkeys",
      order: 1603,
      oracle: "PasskeysContract#aSignedInPersonGetsAChallengeAndTheRegisterRefusalsComeInOrder",
      expects:
        "POST /challenge as a person -> 200 with challenge, token, expires, rp.id, user.id, userVerification, residentKey, excludeCredentials, pubKeyCredParams, attestation; POST /register with only a token -> 400 passkey.bad_request; with a credential and a token never issued -> 400 passkey.challenge; with the issued token and a forged credential -> 422 passkey.invalid; again -> 400 passkey.challenge (single use)",
      async run(context) {
        const form = signingForm(context);
        await readyBlock(context);
        const challenge = await post(context, "/challenge", challengeBody(context), "person");
        expectStatus(challenge, 200);
        const options = challenge.json();
        for (const member of ["challenge", "token", "expires", "userVerification", "residentKey", "attestation"]) {
          check(
            asString(path(options, member)).trim() !== "",
            () => `${member} is blank in ${JSON.stringify(options)}`
          );
        }
        check(asString(path(options, "rp", "id")).trim() !== "", () => `rp.id is blank in ${JSON.stringify(options)}`);
        check(
          asString(path(options, "user", "id")).trim() !== "",
          () => `user.id is blank in ${JSON.stringify(options)}`
        );
        check(
          Array.isArray(path(options, "excludeCredentials")),
          () => `excludeCredentials is not an array in ${JSON.stringify(options)}`
        );
        const params = path(options, "pubKeyCredParams");
        check(
          Array.isArray(params) ? params.length > 0 : isRecord(params) && Object.keys(params).length > 0,
          () => `pubKeyCredParams is empty in ${JSON.stringify(options)}`
        );

        const unreadable = await post(
          context,
          "/register",
          JSON.stringify({ form, context: "submit", token: "x" }),
          "person"
        );
        expectStatus(unreadable, 400);
        expectEqual(unreadable.code(), "passkey.bad_request", "the code of a register without a credential");

        const posted: Record<string, unknown> = {
          form,
          context: "submit",
          credential: { id: PASSKEY_ID, response: { clientDataJSON: "e30", attestationObject: "oA" } },
          token: "never-issued"
        };
        const notIssued = await post(context, "/register", JSON.stringify(posted), "person");
        expectStatus(notIssued, 400);
        expectEqual(notIssued.code(), "passkey.challenge", "the code of a token never issued");

        posted["token"] = asString(path(options, "token"));
        const forged = await post(context, "/register", JSON.stringify(posted), "person");
        expectStatus(forged, 422);
        expectEqual(forged.code(), "passkey.invalid", "the code of a credential that does not verify");
        const again = await post(context, "/register", JSON.stringify(posted), "person");
        expectStatus(again, 400, "the token is single-use");
        expectCode(again, "passkey.challenge", "the token is single-use");
      }
    }),
    hostCase({
      id: "PKY-04",
      capability: "passkeys",
      order: 1604,
      oracle: "PasskeysContract#aPersonsListIsTheirsAndAnotherPersonsPasskeyIsNotFound",
      expects: `GET <webauthn-path>/passkeys as a person -> 200 with a passkeys array, as a visitor an empty one, and HEAD -> 405 with an Allow header that names GET and not HEAD; DELETE <webauthn-path>/passkeys/${PASSKEY_ID} and POST .../check-challenge and .../check as the other person, and DELETE as a visitor -> 404 passkey.notFound`,
      async run(context) {
        const mine = await context.http.send("GET", webauthn(context, "/passkeys"), {
          who: "person",
          headers: JSON_ACCEPT
        });
        expectStatus(mine, 200);
        check(Array.isArray(path(mine.json(), "passkeys")), () => `passkeys is not an array in ${mine.text()}`);
        const none = await context.http.get(webauthn(context, "/passkeys"), "visitor", JSON_ACCEPT);
        expectStatus(none, 200, "a visitor's list");
        check(JSON.stringify(path(none.json(), "passkeys")) === "[]", () => `a visitor has passkeys in ${none.text()}`);
        expectHeadRefused(await context.http.send("HEAD", webauthn(context, "/passkeys")), "a visitor's list");
        const route = webauthn(context, `/passkeys/${PASSKEY_ID}`);
        const body = { contentType: "application/json", body: "{}", headers: JSON_ACCEPT };
        for (const reply of [
          await context.http.send("DELETE", route, { who: "other-person", headers: JSON_ACCEPT }),
          await context.http.send("DELETE", route, { who: "visitor", headers: JSON_ACCEPT }),
          await context.http.send("POST", `${route}/check-challenge`, { who: "other-person", headers: JSON_ACCEPT }),
          await context.http.send("POST", `${route}/check`, { ...body, who: "other-person" })
        ]) {
          expectStatus(reply, 404);
          expectCode(reply, "passkey.notFound");
        }
      }
    }),
    hostCase({
      id: "PKY-05",
      capability: "passkeys",
      order: 1605,
      oracle: "PasskeysContract#aBodyOfAnotherShapeIs400AndAFormThatIsNotSignedIs404",
      expects:
        "POST /challenge as a person with a list, a form or context that is a number, or context submit without a form -> 400 passkey.bad_request; with a body over 64 KiB -> 413 bad_document; with a form of text that is no form key (and GET /passkeys?form= of it) -> 404 form.notFound; with a form nobody has -> 404 signing.off",
      async run(context) {
        const form = signingForm(context);
        await readyBlock(context);
        for (const body of [[], { form: 7 }, { form, context: 7 }, { context: "submit" }]) {
          await refused(context, "/challenge", body, "person", 400, "passkey.bad_request");
        }
        const long = await post(context, "/challenge", JSON.stringify({ form, label: "x".repeat(65536) }), "person");
        expectStatus(long, 413, "a body over 64 KiB");
        expectCode(long, "bad_document", "a body over 64 KiB");
        await refused(context, "/challenge", { form: "a/b" }, "person", 404, "form.notFound");
        await refused(context, "/challenge", { form: NO_SUCH_FORM }, "person", 404, "signing.off");
        for (const [key, code] of [
          ["a%2Fb", "form.notFound"],
          [NO_SUCH_FORM, "signing.off"]
        ] as const) {
          const read = await context.http.get(webauthn(context, `/passkeys?form=${key}`), "person", JSON_ACCEPT);
          expectStatus(read, 404, key);
          expectCode(read, code, key);
        }
      }
    }),
    hostCase({
      id: "PKY-06",
      capability: "passkeys",
      order: 1606,
      oracle: "PasskeysContract#theContextSaysWhoMayMakeAPasskeyAndHasADefault",
      expects:
        "POST /challenge with a context the docs do not name, account beside a form, or test as someone who is no tester -> 403 signing.context; without a form -> 403 signing.sign_in for a visitor and 200 for a person, with or without context account; with a form and no context, or amend -> 200, or 403 signing.register_off where the signing block says register: false",
      async run(context) {
        const form = signingForm(context);
        const signing = await readyBlock(context);
        for (const named of ["tck", "account"]) {
          await refused(context, "/challenge", { form, context: named }, "person", 403, "signing.context");
        }
        await refused(context, "/challenge", { form, context: "test" }, "other-person", 403, "signing.context");
        await refused(context, "/challenge", {}, "visitor", 403, "signing.sign_in");
        for (const body of [{}, { context: "account" }]) {
          expectStatus(await post(context, "/challenge", JSON.stringify(body), "person"), 200, JSON.stringify(body));
        }
        for (const body of [{ form }, { form, context: "amend" }]) {
          if (asBoolean(path(signing, "register"))) {
            expectStatus(await post(context, "/challenge", JSON.stringify(body), "person"), 200, JSON.stringify(body));
          } else {
            await refused(context, "/challenge", body, "person", 403, "signing.register_off");
          }
        }
      }
    }),
    hostCase({
      id: "PKY-07",
      capability: "passkeys",
      order: 1607,
      oracle: "PasskeysContract#aTokenServesOnlyThePersonAndThePlaceItWasIssuedFor",
      expects:
        "a token of a person's account challenge -> 400 passkey.challenge from POST /register with a form, and from the other person; the token of a form's challenge -> 400 passkey.challenge from POST /register without a form, and one issued for the context submit from the same form with amend",
      async run(context) {
        const form = signingForm(context);
        const signing = await readyBlock(context);
        const credential = { id: PASSKEY_ID, response: { clientDataJSON: "e30", attestationObject: "oA" } };
        const tokenOf = async (body: unknown): Promise<string> => {
          const issued = await post(context, "/challenge", JSON.stringify(body), "person");
          expectStatus(issued, 200, "the challenge");
          return asString(path(issued.json(), "token"));
        };
        const wrong = async (body: Record<string, unknown>, who: Who): Promise<Reply> =>
          refused(context, "/register", { ...body, credential }, who, 400, "passkey.challenge");
        await wrong({ token: await tokenOf({}) }, "other-person");
        if (asBoolean(path(signing, "register"))) {
          await wrong({ form, token: await tokenOf({}) }, "person");
          await wrong({ token: await tokenOf({ form }) }, "person");
          await wrong({ form, context: "amend", token: await tokenOf({ form, context: "submit" }) }, "person");
        }
      }
    }),
    hostCase({
      id: "PKY-08",
      capability: "passkeys",
      order: 1608,
      oracle: "PasskeysContract#aHostWithoutPasskeysSetUpSaysSoBeforeItAsksWhoTheCallerIs",
      expects:
        "where the signing block says ready: false (skipped where it is true): POST /challenge and /register, with a form and without, as a person and as a visitor -> 503 signing.not_set_up with no Retry-After; a form nobody has is still 404 signing.off",
      async run(context) {
        const form = signingForm(context);
        const signing = await signingBlock(context, "visitor");
        assume(!asBoolean(path(signing, "ready")), "passkeys are set up on this host");
        for (const who of ["person", "visitor"] as const) {
          for (const rest of ["/challenge", "/register"]) {
            for (const body of [{ form, context: "submit" }, {}]) {
              const reply = await refused(context, rest, body, who, 503, "signing.not_set_up");
              check(reply.header("Retry-After") === undefined, () => `a Retry-After in ${reply.describe()}`);
            }
          }
        }
        await refused(context, "/challenge", { form: NO_SUCH_FORM }, "person", 404, "signing.off");
      }
    }),
    hostCase({
      id: "PKY-09",
      capability: "passkeys",
      order: 1609,
      oracle: "PasskeysContract#aFormTakesOneSignatureOverItsOwnScopeAndStatement",
      expects:
        "where --signing-form is the kit's datum-security-suite-b, passkeys are set up and the submissions and validate routes are on, as a person: CTL-01 unsigned to POST <api>/submissions -> 422 signature.required where the form requires a signature, else 200; signed by a passkey nobody has -> 422 signature.unknown; signed over another scope or statement than the signing block's, or in another canonicalization -> 409 signature.stale; with no assertion, with two signatures, or with one in a wrapper and one in its payload -> 422 signature.invalid; CTL-02 signed over another scope -> 422 required (the answers are judged first); POST <api>/submissions/validate of CTL-01 signed over another scope -> 200 accepted true",
      async run(context) {
        assume(signingForm(context) === FORM_B, `the signing form is not the kit's ${FORM_B}`);
        const signing = await readyBlock(context);
        const scope = asString(path(signing, "scope"));
        const statement = asString(path(signing, "statement"));
        const own = assertion(scope, statement);
        const stale = assertion(scope === "values" ? "envelope" : "values", statement);
        const signed = (signatures: JsonValue[], control: Control = "CTL-01"): Record<string, JsonValue> => ({
          ...envelopeFor(FORM_B, VERSION, controlValues(control)),
          signatures
        });
        const send = (route: string, body: string): Promise<Reply> =>
          context.http.send("POST", context.api(route), {
            contentType: "application/json",
            body,
            who: "person",
            headers: JSON_ACCEPT
          });

        const unsigned = await send("/submissions", delivered(signed([])));
        const verdict = await send("/submissions/validate", checked(signed([stale]), "journey"));
        assume(!routeIsOff(unsigned), "the submissions route is off");
        assume(!routeIsOff(verdict), "the validate route is off");
        if (path(signing, "mode") === "required") expectRefusal(unsigned, 422, "signature.required", "unsigned");
        else expectStatus(unsigned, 200, "unsigned");
        const { webauthn: _made, ...noPasskey } = own;
        const sorted = { ...own, format: { ...(own["format"] as object), canonicalization: "sorted" } };
        for (const [what, document, status, code] of [
          ["a passkey nobody has", signed([own]), 422, "signature.unknown"],
          ["another scope", signed([stale]), 409, "signature.stale"],
          ["another statement", signed([assertion(scope, `${statement} And more.`)]), 409, "signature.stale"],
          ["another canonicalization", signed([sorted]), 409, "signature.stale"],
          ["no assertion", signed([noPasskey]), 422, "signature.invalid"],
          ["two signatures", signed([own, own]), 422, "signature.invalid"],
          ["one more in a wrapper's payload", signedWrapper(signed([own]), [own]), 422, "signature.invalid"],
          ["refused answers, and another scope", signed([stale], "CTL-02"), 422, "required"]
        ] as const) {
          expectRefusal(await send("/submissions", delivered(document)), status, code, what);
        }
        expectStatus(verdict, 200, "a check");
        expectEqual(path(verdict.json(), "accepted"), true, "a check says nothing of the signature: accepted");
      }
    })
  ]
};
