import { describe, expect, it } from "vitest";
import type { FormDefinition } from "@argusvane/datum-engine";
import {
  ServerValidationRunner,
  createWebAuthnSigningProvider,
  normalizeSigningFormat,
  signedCanonicalOf
} from "@argusvane/datum-engine";

import { createSoftwareAuthenticator } from "../../../engine/tests/render/webauthn-fixture.js";
import {
  InMemorySubmissionStore,
  createKernelValidator,
  createSubmissionService,
  errorResponse,
  receiveResponse,
  type FormSigningSettings,
  type SubmissionService,
  type SubmissionValidator
} from "../src/index.js";

const form: FormDefinition = {
  id: "f",
  version: "1",
  schemaVersion: "1",
  root: {
    id: "form",
    type: "form",
    configuration: {},
    children: { content: [{ id: "name", type: "text", configuration: { required: true } }] }
  }
};
const envelopeOf = (values: Record<string, unknown>, id = "f", version = "1") => ({
  versionContext: {
    form: { id, version },
    client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
  },
  submission: { locale: "en", values }
});
const rpId = "localhost";
const origin = "http://localhost:5173";
const format = { scope: "envelope", placement: "embedded", digest: "sha-256", canonicalization: "jcs" };
const DEMO = { signature: "demo", algorithm: "demo-none", signedAt: 0, participantId: "p", format };

/** Who sends each delivery, and owns the passkey the service knows. */
const PERSON = "ada";
const STATEMENT = "I confirm these answers are true.";

async function setup(signing: FormSigningSettings = { mode: "optional" }, verifies = true) {
  const known = await createSoftwareAuthenticator({ rpId, origin, userVerified: true });
  const stranger = await createSoftwareAuthenticator({ rpId, origin, userVerified: true });
  const store = new InMemorySubmissionStore();
  const kernel = createKernelValidator();
  const ran: string[] = [];
  const validator: SubmissionValidator = {
    ...kernel,
    validate: (context) => {
      ran.push("sandbox");
      return kernel.validate(context);
    }
  };
  const service = createSubmissionService({
    store,
    validator,
    serverValidationRunner: new ServerValidationRunner([
      {
        id: "seen",
        validate: () => {
          ran.push("hook");
          return Promise.resolve({ errors: [] });
        }
      } as never
    ]),
    ...(verifies
      ? {
          envelopeVerifier: {
            credentials: (id) =>
              id === known.id
                ? { ...known.record(), owner: PERSON, formId: null, revoked: false, userHandle: null }
                : undefined,
            expectedOrigins: [origin],
            rpId
          }
        }
      : {})
  });
  await service.register(form, { signing });
  const sign = async (
    authenticator: typeof known,
    values: Record<string, unknown>,
    over: { scope?: "envelope" | "submission" | "values"; statement?: string; form?: string; version?: string } = {}
  ) => {
    const provider = createWebAuthnSigningProvider({
      rpId,
      credentials: () => [authenticator.record()],
      credentialsContainer: authenticator.container()
    });
    const envelope = envelopeOf(values, over.form, over.version);
    const { scope = "envelope", statement } = over;
    const signatures = await provider.sign({
      canonical: signedCanonicalOf(envelope as never, scope, statement),
      ...(statement !== undefined ? { statement } : {}),
      participants: [],
      modeId: "m",
      format: normalizeSigningFormat({ scope, placement: "embedded" })
    });
    return { ...envelope, signatures };
  };
  return { known, stranger, store, service, ran, sign };
}

/** What the wire answers a delivery: its status and the codes of its errors. */
async function answer(service: SubmissionService, document: unknown): Promise<[number, ...string[]]> {
  const reply = await service
    .receive({ document: document as never }, { person: PERSON })
    .then(receiveResponse, (thrown: unknown) => errorResponse(thrown)!);
  const { errors = [] } = reply.body as { errors?: { code: string }[] };
  return [reply.status, ...errors.map((entry) => entry.code)];
}

describe("a signed delivery whose signature does not verify", () => {
  it("is refused under the wire's signature code once its answers were judged, with no hook and no record", async () => {
    const { known, stranger, store, service, ran, sign } = await setup();
    const good = await sign(known, { name: "Ada" });
    const [signature] = good.signatures;
    const unsigned = envelopeOf({ name: "Ada" });
    const wrapper = { format: { ...format, placement: "wrapper" }, payload: unsigned };
    const cases: Array<[string, unknown, number, string]> = [
      ["answers changed after signing", { ...good, ...envelopeOf({ name: "Eve" }) }, 422, "signature.invalid"],
      ["a passkey not registered here", await sign(stranger, { name: "Ada" }), 422, "signature.unknown"],
      ["a signature no passkey made", { ...unsigned, signatures: [DEMO] }, 422, "signature.invalid"],
      ["a wrapper with an empty list", { ...wrapper, signatures: [] }, 422, "signature.invalid"],
      [
        "a format no verifier reads",
        { ...good, signatures: [{ ...signature, format: { ...format, canonicalization: "sorted" } }] },
        409,
        "signature.stale"
      ]
    ];
    for (const [what, document, status, code] of cases) {
      ran.length = 0;
      expect(await answer(service, document), what).toEqual([status, code]);
      expect(ran, what).toEqual(["sandbox"]);
    }
    expect(await store.countRecords()).toBe(0);

    // None of them spent the good one's use.
    ran.length = 0;
    const kept = await service.receive({ document: good as never }, { person: PERSON });
    expect(kept.record).toMatchObject({ status: "accepted", signatures: { envelope: { count: 1, status: "valid" } } });
    expect(ran).toEqual(["sandbox", "hook"]);
  });

  it("answers the errors of its answers when those are wrong too, and is kept as a rejected record", async () => {
    const { known, stranger, service, ran, sign } = await setup();
    const signature = (await sign(known, { name: "Ada" })).signatures[0]!;
    const cases: Array<[string, unknown[], string]> = [
      ["a signature that verifies", (await sign(known, {})).signatures, "valid"],
      ["a passkey not registered here", (await sign(stranger, {})).signatures, "unverifiable"],
      ["a signature over other answers", [signature], "invalid"],
      ["an entry that cannot be read beside one that can", [null, signature], "invalid"]
    ];
    for (const [what, signatures, status] of cases) {
      const document = { ...envelopeOf({}), signatures };
      const { record, errors } = await service.receive({ document: document as never }, { person: PERSON });
      expect(record, what).toMatchObject({ status: "rejected", signatures: { envelope: { status } } });
      expect(
        errors.map((error) => error.code),
        what
      ).toEqual(["required"]);
    }
    expect(ran).not.toContain("hook");
  });

  it("is still judged by a check, which keeps nothing and says nothing of the signature", async () => {
    const { store, service } = await setup({ mode: "off" });
    const verdict = await service.validate({
      document: { ...envelopeOf({ name: "Ada" }), signatures: [DEMO] } as never,
      scope: "journey"
    });
    expect(verdict).toEqual({ accepted: true, errors: [] });
    expect(await store.countRecords()).toBe(0);
  });
});

describe("the signature a form takes", () => {
  it("covers the form's scope: one over the answers alone is not taken where the whole envelope is signed", async () => {
    const { known, stranger, store, service, sign } = await setup();
    const { signatures } = await sign(known, { name: "Ada" }, { scope: "values" });
    expect(await answer(service, { ...envelopeOf({ name: "Ada" }), signatures })).toEqual([409, "signature.stale"]);
    const submission = await sign(known, { name: "Ada" }, { scope: "submission" });
    expect(await answer(service, submission)).toEqual([409, "signature.stale"]);
    // Said before the passkey is looked up, as Spring Boot says it.
    const unknown = await sign(stranger, { name: "Ada" }, { scope: "values" });
    expect(await answer(service, unknown)).toEqual([409, "signature.stale"]);
    expect(await store.countRecords()).toBe(0);

    await service.updateSettings("f@1", { signing: { scope: "values" } });
    expect(await answer(service, { ...envelopeOf({ name: "Ada" }), signatures })).toEqual([200]);
    expect(await answer(service, await sign(known, { name: "Bo" }))).toEqual([409, "signature.stale"]);
  });

  it.each(["envelope", "submission", "values"] as const)(
    "was made for the form and its version, under scope %s",
    async (scope) => {
      const { known, store, service, sign } = await setup({ mode: "required", scope });
      const own = await sign(known, { name: "Ada" }, { scope });
      for (const made of [{ form: "g" }, { version: "2" }]) {
        const { signatures } = await sign(known, { name: "Ada" }, { scope, ...made });
        const moved = { ...envelopeOf({ name: "Ada" }), signatures };
        expect(await answer(service, moved), JSON.stringify(made)).toEqual([422, "signature.invalid"]);
      }
      expect(await store.countRecords()).toBe(0);
      expect(await answer(service, own)).toEqual([200]);
    }
  );

  it("covers the form's statement, exactly", async () => {
    const { known, service, sign } = await setup({ mode: "optional", statement: STATEMENT });
    expect(await answer(service, await sign(known, { name: "Ada" }))).toEqual([409, "signature.stale"]);
    const other = await sign(known, { name: "Ada" }, { statement: "I have read this." });
    expect(await answer(service, other)).toEqual([409, "signature.stale"]);
    const own = await sign(known, { name: "Ada" }, { statement: STATEMENT });
    expect(await answer(service, own)).toEqual([200]);

    await service.updateSettings("f@1", { signing: { statement: "" } });
    const worded = await sign(known, { name: "Bo" }, { statement: STATEMENT });
    expect(await answer(service, worded)).toEqual([409, "signature.stale"]);
  });

  it("is none when its signing mode is off, which is the default", async () => {
    const { known, store, service, sign } = await setup({ mode: "off" });
    const signed = await sign(known, { name: "Ada" });
    expect(await answer(service, signed)).toEqual([422, "signature.invalid"]);
    await service.updateSettings("f@1", { signing: null });
    expect(await answer(service, signed)).toEqual([422, "signature.invalid"]);
    expect(await store.countRecords()).toBe(0);
    expect(await answer(service, envelopeOf({ name: "Ada" }))).toEqual([200]);
    await service.updateSettings("f@1", { signing: { mode: "optional" } });
    expect(await answer(service, signed)).toEqual([200]);
  });

  it("is one: a second is refused, one that verifies and one inside a wrapped envelope too", async () => {
    const { known, store, service, sign } = await setup();
    const good = await sign(known, { name: "Ada" });
    const again = await sign(known, { name: "Ada" });
    const [signature] = good.signatures;
    const both = [signature, again.signatures[0]];
    const wrapper = { format: { ...format, placement: "wrapper" }, payload: envelopeOf({ name: "Ada" }) };
    for (const document of [
      { ...good, signatures: both },
      { ...good, signatures: [signature, DEMO] },
      { ...wrapper, signatures: both },
      { ...wrapper, payload: good, signatures: [signature] },
      { ...wrapper, payload: good, signatures: [] }
    ]) {
      expect(await answer(service, document)).toEqual([422, "signature.invalid"]);
    }
    expect(await store.countRecords()).toBe(0);
    expect(await answer(service, { ...wrapper, signatures: [signature] })).toEqual([200]);
  });

  it("is read in Spring Boot's order: its assertion, its format, its times, what it covers, then the rest", async () => {
    const { known, stranger, store, service, sign } = await setup();
    const good = await sign(known, { name: "Ada" });
    const signature = good.signatures[0]!;
    const { participantId: _person, ...nobody } = signature;
    const anHour = 3_600_000;
    const early = { signedAt: signature.signedAt - anHour };
    const over = (scope: string) => ({ format: { ...format, scope } });
    const cases: Array<[string, unknown, number, string]> = [
      ["a format that is text", { ...signature, format: "jcs" }, 409, "signature.stale"],
      ["a format of null", { ...signature, format: null }, 409, "signature.stale"],
      ["no participant, another scope", { ...nobody, ...over("values") }, 409, "signature.stale"],
      ["no participant", nobody, 422, "signature.invalid"],
      ["no assertion, another format", { ...signature, webauthn: "x", format: "jcs" }, 422, "signature.invalid"],
      [
        "a statement that is no text, another scope",
        { ...signature, statement: 5, ...over("values") },
        422,
        "signature.invalid"
      ],
      ["times an hour apart", { ...signature, ...early }, 422, "signature.invalid"],
      ["times an hour apart, another scope", { ...signature, ...early, ...over("values") }, 422, "signature.invalid"],
      ["times an hour apart, another format", { ...signature, ...early, format: "jcs" }, 409, "signature.stale"],
      [
        "a time that is no date",
        { ...signature, webauthn: { ...signature.webauthn, signedAt: "today" } },
        422,
        "signature.invalid"
      ]
    ];
    for (const [what, entry, status, code] of cases) {
      expect(await answer(service, { ...good, signatures: [entry] }), what).toEqual([status, code]);
    }
    const unknown = (await sign(stranger, { name: "Ada" })).signatures[0]!;
    const noStatement = { ...good, signatures: [{ ...unknown, statement: null }] };
    expect(await answer(service, noStatement)).toEqual([422, "signature.unknown"]);
    expect(await store.countRecords()).toBe(0);

    const close = { ...signature, signedAt: signature.signedAt - 30_000, statement: null };
    expect(await answer(service, { ...good, signatures: [close] })).toEqual([200]);
  });

  it("is asked for by one version of the form: another registered without settings asks for none", async () => {
    const { service } = await setup({ mode: "required" });
    await service.register({ ...form, version: "2" });
    const next = envelopeOf({ name: "Ada" });
    next.versionContext.form.version = "2";
    expect(await answer(service, next)).toEqual([200]);
  });

  it("is there when the form requires one", async () => {
    const { known, store, service, sign } = await setup({ mode: "required" });
    const unsigned = envelopeOf({ name: "Ada" });
    expect(await answer(service, unsigned)).toEqual([422, "signature.required"]);
    expect(await answer(service, { ...unsigned, signatures: [] })).toEqual([422, "signature.required"]);
    await expect(
      service.receive({ formId: "f", formVersion: "1", values: { name: "Ada" }, locale: "en" }, { person: PERSON })
    ).rejects.toMatchObject({ code: "signature.required" });
    expect(await answer(service, envelopeOf({}))).toEqual([422, "required"]);
    expect(await store.countRecords({ status: "accepted" })).toBe(0);
    expect(await answer(service, await sign(known, { name: "Ada" }))).toEqual([200]);

    const blind = await setup({ mode: "required" }, false);
    expect(await answer(blind.service, unsigned)).toEqual([422, "signature.unavailable"]);
  });

  it("is asked for in words the service knows: any other is refused, never read as the default", async () => {
    const { service } = await setup({ mode: "required", statement: STATEMENT });
    for (const signing of [
      { mode: "Required" },
      { mode: undefined },
      { scope: "answers" },
      { statement: 5 },
      { userVerification: "Required" },
      { unavailable: "accepted" }
    ]) {
      const patch = { signing: signing as never };
      await expect(service.updateSettings("f@1", patch)).rejects.toMatchObject({ code: "bad_document" });
      await expect(service.register(form, patch)).rejects.toMatchObject({ code: "bad_document" });
    }
    const { settings } = await service.updateSettings("f@1", { signing: { scope: "submission" } });
    expect(settings.signing).toEqual({ mode: "required", scope: "submission", statement: STATEMENT });
  });
});
