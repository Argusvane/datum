import { describe, expect, it } from "vitest";
import {
  ServerValidationRunner,
  bytesToBase64Url,
  createWebAuthnSigningProvider,
  normalizeSigningFormat,
  signedCanonicalOf,
  type FormDefinition
} from "@argusvane/datum-engine";

import { createSoftwareAuthenticator } from "../../../engine/tests/render/webauthn-fixture.js";
import {
  HostContextError,
  InMemorySignatureUseStore,
  InMemorySubmissionStore,
  createKernelValidator,
  createSubmissionService,
  errorResponse,
  receiveResponse,
  saysPasskeysUnavailable,
  type EnvelopeVerifierDeps,
  type FormSigningSettings,
  type ReceiveOptions,
  type RegisteredPasskey,
  type SignatureUseStore,
  type SubmissionService
} from "../src/index.js";

// Who may sign, with which passkey, when and how surely: the rules the Spring Boot host holds a signature to, with
// its codes and its order (site/docs/wire.md).

const FORM: FormDefinition = {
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
const envelopeOf = (name?: string) => ({
  versionContext: {
    form: { id: "f", version: "1" },
    client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
  },
  submission: { locale: "en", values: name === undefined ? {} : { name } }
});
const rpId = "localhost";
const origin = "http://localhost:5173";
const ADA = { person: "ada" };
const VISITOR: ReceiveOptions = {};

interface Setup {
  signing?: FormSigningSettings;
  passkey?: Partial<RegisteredPasskey>;
  verifier?: Partial<EnvelopeVerifierDeps> | null;
  anonymousSigning?: boolean;
  uses?: SignatureUseStore;
  userVerified?: boolean;
  hook?: () => void;
}

async function setup(options: Setup = {}) {
  const authenticator = await createSoftwareAuthenticator({
    rpId,
    origin,
    userVerified: options.userVerified ?? true
  });
  /** The passkey as the host keeps it: Ada's, for any form. */
  const passkey: RegisteredPasskey = {
    ...authenticator.record(),
    owner: "ada",
    formId: null,
    revoked: false,
    userHandle: null,
    ...options.passkey
  };
  const registry = new Map([[authenticator.id, passkey]]);
  const store = new InMemorySubmissionStore();
  const now = { ms: Date.now() };
  const service = createSubmissionService({
    store,
    validator: createKernelValidator(),
    clock: () => new Date(now.ms),
    ...(options.uses ? { signatureUses: options.uses } : {}),
    ...(options.anonymousSigning !== undefined ? { anonymousSigning: options.anonymousSigning } : {}),
    ...(options.verifier === null
      ? {}
      : {
          envelopeVerifier: {
            credentials: (id) => registry.get(id),
            expectedOrigins: [origin],
            rpId,
            ...options.verifier
          }
        }),
    serverValidationRunner: new ServerValidationRunner([
      {
        id: "hook",
        version: "1.0.0",
        validate: () => {
          options.hook?.();
          return Promise.resolve({ errors: [] });
        }
      }
    ])
  });
  await service.register(FORM, { signing: options.signing ?? { mode: "required" } });
  const provider = createWebAuthnSigningProvider({
    rpId,
    credentials: () => [authenticator.record()],
    credentialsContainer: authenticator.container()
  });
  const sign = async (name?: string) => {
    const envelope = envelopeOf(name);
    const signatures = await provider.sign({
      canonical: signedCanonicalOf(envelope as never, "envelope"),
      participants: [],
      modeId: "m",
      format: normalizeSigningFormat({ scope: "envelope", placement: "embedded" })
    });
    return { ...envelope, signatures };
  };
  /** What the wire answers a delivery: its status and the codes of its errors. */
  const answer = async (document: unknown, sender: ReceiveOptions = ADA): Promise<[number, ...string[]]> => {
    const reply = await service
      .receive({ document: document as never }, sender)
      .then(receiveResponse, (thrown: unknown) => errorResponse(thrown)!);
    const { errors = [] } = reply.body as { errors?: { code: string }[] };
    return [reply.status, ...errors.map((entry) => entry.code)];
  };
  return { authenticator, registry, store, service, now, sign, answer };
}

describe("the signing window", () => {
  it("takes no signature made longer ago than the window, nor one from further ahead: ten minutes by default", async () => {
    const { store, now, sign, answer } = await setup();
    const signed = await sign("Ada");
    const made = now.ms;
    for (const away of [660_000, -660_000]) {
      now.ms = made + away;
      expect(await answer(signed), `${away} ms`).toEqual([422, "signature.invalid"]);
    }
    expect(await store.countRecords()).toBe(0);
    now.ms = made + 540_000;
    expect(await answer(signed)).toEqual([200]);
  });

  it("is the host's to set", async () => {
    const { now, sign, answer } = await setup({ verifier: { windowSeconds: 30 } });
    const signed = await sign("Ada");
    now.ms += 40_000;
    expect(await answer(signed)).toEqual([422, "signature.invalid"]);
    expect(await answer(await sign("Ada"))).toEqual([422, "signature.invalid"]);
    now.ms -= 20_000;
    expect(await answer(signed)).toEqual([200]);
  });

  it("reads the assertion's time, and the signature's own when the assertion has none", async () => {
    const { now, sign, answer } = await setup();
    const signed = await sign("Ada");
    const [signature] = signed.signatures;
    const { signedAt: _none, ...assertion } = signature!.webauthn!;
    const timed = (signedAt: number) => ({ ...signed, signatures: [{ ...signature, signedAt, webauthn: assertion }] });
    expect(await answer(timed(now.ms - 660_000))).toEqual([422, "signature.invalid"]);
    expect(await answer(timed(now.ms - 540_000))).toEqual([200]);
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity, "600", null])("refuses to start with a window of %s", (windowSeconds) => {
    const verifier = { credentials: () => undefined, expectedOrigins: [origin], rpId, windowSeconds };
    expect(() =>
      createSubmissionService({
        store: new InMemorySubmissionStore(),
        validator: createKernelValidator(),
        envelopeVerifier: verifier as never
      })
    ).toThrow(/windowSeconds must be a positive whole number/);
  });
});

describe("a passkey that may not sign", () => {
  it.each<[string, Partial<RegisteredPasskey>]>([
    ["was revoked", { revoked: true }],
    ["was made for another form", { formId: "g" }],
    ["belongs to another person", { owner: "bo" }],
    ["was registered under another user handle", { userHandle: "someone-else" }]
  ])("%s: 422 signature.unusable, and nothing is kept", async (_what, passkey) => {
    const { authenticator, store, sign, answer } = await setup({ passkey });
    authenticator.userHandle = bytesToBase64Url(new TextEncoder().encode("ada-handle"));
    expect(await answer(await sign("Ada"))).toEqual([422, "signature.unusable"]);
    expect(await store.countRecords()).toBe(0);
  });

  it.each<[string, Partial<RegisteredPasskey>]>([
    ["for this form", { formId: "f" }],
    ["nobody owns", { owner: null }],
    ["under this user handle as text", { userHandle: "ada-handle" }],
    ["under this user handle as the browser was given it", { userHandle: "YWRhLWhhbmRsZQ" }]
  ])("is not one %s", async (_what, passkey) => {
    const { authenticator, sign, answer } = await setup({ passkey });
    authenticator.userHandle = "YWRhLWhhbmRsZQ";
    expect(await answer(await sign("Ada"))).toEqual([200]);
  });

  it("is said after the scope and before the rest of its signature, and one nobody registered is unknown", async () => {
    const { registry, sign, answer, authenticator } = await setup({ passkey: { revoked: true } });
    const signed = await sign("Ada");
    const signature = signed.signatures[0]!;
    const scoped = { ...signature, format: { ...signature.format, scope: "values" } };
    expect(await answer({ ...signed, signatures: [scoped] })).toEqual([409, "signature.stale"]);
    expect(await answer({ ...signed, ...envelopeOf("Eve") })).toEqual([422, "signature.unusable"]);
    registry.delete(authenticator.id);
    expect(await answer({ ...signed, ...envelopeOf("Eve") })).toEqual([422, "signature.unknown"]);
  });

  it.each([
    ["revoked", (registry: Map<string, RegisteredPasskey>, id: string) => (registry.get(id)!.revoked = true)],
    ["removed", (registry: Map<string, RegisteredPasskey>, id: string) => registry.delete(id)]
  ])("is one %s while the hooks ran", async (_what, change) => {
    let during = (): void => undefined;
    const uses = new InMemorySignatureUseStore();
    const { authenticator, registry, store, sign, answer } = await setup({ uses, hook: () => during() });
    during = () => void change(registry, authenticator.id);
    expect(await answer(await sign("Ada"))).toEqual([422, "signature.unusable"]);
    expect(await store.countRecords()).toBe(0);
  });

  it("is one the use store finds revoked in the step that records its use", async () => {
    const inner = new InMemorySignatureUseStore();
    const uses: SignatureUseStore = {
      find: (key, digest) => inner.find(key, digest),
      counter: (key) => inner.counter(key),
      record: () => "revoked",
      release: (use) => inner.release(use)
    };
    const { store, sign, answer } = await setup({ uses });
    expect(await answer(await sign("Ada"))).toEqual([422, "signature.unusable"]);
    expect(await store.countRecords()).toBe(0);
  });

  it("still proves what it signed before it was revoked", async () => {
    const { registry, authenticator, service, sign } = await setup();
    const { record } = await service.receive({ document: (await sign("Ada")) as never }, ADA);
    registry.get(authenticator.id)!.revoked = true;
    const { envelope } = await service.inspectRecord(record.id);
    expect(envelope.summary.status).toBe("valid");
  });

  it.each(["owner", "formId", "revoked", "userHandle"] as const)(
    "is never guessed at: one looked up without its %s stops the delivery",
    async (member) => {
      const { registry, authenticator, store, service, sign, answer } = await setup();
      const { [member]: _left, ...rest } = registry.get(authenticator.id)!;
      registry.set(authenticator.id, rest as RegisteredPasskey);
      const signed = await sign("Ada");
      await expect(service.receive({ document: signed as never }, ADA)).rejects.toThrow(HostContextError);
      expect(await answer(signed)).toEqual([503, "server.unavailable"]);
      expect(await store.countRecords()).toBe(0);
    }
  );
});

describe("a sign-in to sign", () => {
  it("is asked of a visitor by a form that requires a signature, signed or not", async () => {
    const { store, sign, answer } = await setup({ signing: { mode: "required", unavailable: "accept" } });
    const signed = await sign("Ada");
    for (const sender of [VISITOR, { person: null }, { person: "" }, { passkeysUnavailable: true }]) {
      expect(await answer(signed, sender)).toEqual([422, "signature.sign_in"]);
      expect(await answer(envelopeOf("Ada"), sender)).toEqual([422, "signature.sign_in"]);
    }
    // The answers come first, and a second signature is no matter for someone who may not sign.
    expect(await answer(envelopeOf(), VISITOR)).toEqual([422, "required"]);
    const twice = { ...signed, signatures: [...signed.signatures, ...signed.signatures] };
    expect(await answer(twice, VISITOR)).toEqual([422, "signature.sign_in"]);
    expect(await store.countRecords({ status: "accepted" })).toBe(0);
    expect(await answer(signed)).toEqual([200]);
  });

  it("is asked by a form whose signature is optional only of a visitor who signed", async () => {
    const { sign, answer } = await setup({ signing: { mode: "optional" } });
    expect(await answer(await sign("Ada"), VISITOR)).toEqual([422, "signature.sign_in"]);
    expect(await answer(envelopeOf("Ada"), VISITOR)).toEqual([200]);
  });

  it("is not asked where visitors may sign, with a passkey nobody owns", async () => {
    const { registry, authenticator, sign, answer } = await setup({ anonymousSigning: true });
    expect(await answer(envelopeOf("Ada"), VISITOR)).toEqual([422, "signature.required"]);
    expect(await answer(await sign("Ada"), VISITOR)).toEqual([422, "signature.unusable"]);
    registry.get(authenticator.id)!.owner = null;
    expect(await answer(await sign("Ada"), VISITOR)).toEqual([200]);
  });

  it("is asked before the service says it has nothing to check a signature with", async () => {
    const { answer } = await setup({ verifier: null });
    expect(await answer(envelopeOf("Ada"), VISITOR)).toEqual([422, "signature.sign_in"]);
    expect(await answer(envelopeOf("Ada"))).toEqual([422, "signature.unavailable"]);
  });

  it("reads no person from an id that is no text, nor a setting that is no boolean", async () => {
    const { service, store, answer } = await setup();
    const document = envelopeOf("Ada") as never;
    await expect(service.receive({ document }, { person: 42 as never })).rejects.toThrow(HostContextError);
    expect(await answer(document, { person: 42 as never })).toEqual([503, "server.unavailable"]);
    expect(await store.countRecords()).toBe(0);
    await expect(setup({ anonymousSigning: "false" as never })).rejects.toThrow(/anonymousSigning is true or false/);
  });
});

describe("user verification", () => {
  it("is asked of the signer only where the form says it is required", async () => {
    const { service, store, sign, answer } = await setup({ userVerified: false });
    const signing = (userVerification: "required" | "preferred") =>
      service.updateSettings("f@1", { signing: { userVerification } });
    const { record } = await service.receive({ document: (await sign("Ada")) as never }, ADA);
    expect(record.signatures?.envelope.status).toBe("valid");
    expect((await service.inspectRecord(record.id)).envelope.summary.status).toBe("valid");

    await signing("required");
    expect(await answer(await sign("Eve"))).toEqual([422, "signature.invalid"]);
    expect(await store.countRecords()).toBe(1);

    await signing("preferred");
    await service.receive({ document: (await sign("Eve")) as never }, ADA);
    expect(await store.countRecords()).toBe(2);
  });

  it.each<[string, (service: SubmissionService) => Promise<unknown>]>([
    ["requires it", (service) => service.updateSettings("f@1", { signing: { userVerification: "required" } })],
    ["takes no signature", (service) => service.updateSettings("f@1", { signing: { mode: "off" } })],
    ["is not registered", (service) => service.deleteEntry("f@1")]
  ])("is no matter to an inspection of a signature taken before the form %s", async (_what, change) => {
    const signing = { mode: "required", userVerification: "preferred" } as const;
    const { service, sign } = await setup({ userVerified: false, signing });
    const document = await sign("Ada");
    const { record } = await service.receive({ document: document as never }, ADA);
    await change(service);
    const text = JSON.stringify(document);
    for (const { envelope } of [
      await service.inspectRecord(record.id),
      await service.inspectDocument({ kind: "json", text })
    ]) {
      expect(envelope?.signatures[0]).toMatchObject({ status: "valid", flags: { userVerified: false } });
    }
  });
});

describe("a browser without passkeys", () => {
  const unsigned = envelopeOf("Ada");
  const WITHOUT = { ...ADA, passkeysUnavailable: true };

  it("sends a form that requires a signature unsigned only where the form accepts it", async () => {
    const { service, answer } = await setup();
    expect(await answer(unsigned, WITHOUT)).toEqual([422, "signature.required"]);
    await service.updateSettings("f@1", { signing: { unavailable: "accept" } });
    expect(await answer(unsigned)).toEqual([422, "signature.required"]);
    expect(await answer(unsigned, { ...ADA, passkeysUnavailable: "available" as never })).toEqual([
      422,
      "signature.required"
    ]);
    const { record } = await service.receive({ document: unsigned as never }, WITHOUT);
    expect(record).toMatchObject({ status: "accepted", signatures: { envelope: { count: 0, status: "none" } } });
    expect(record.logs?.map((entry) => entry.message).join()).toContain("signature.unavailable");
  });

  it("changes nothing beside a signature", async () => {
    const { registry, authenticator, sign, answer } = await setup({
      signing: { mode: "required", unavailable: "accept" }
    });
    registry.get(authenticator.id)!.revoked = true;
    expect(await answer(await sign("Ada"), WITHOUT)).toEqual([422, "signature.unusable"]);
  });

  it("is every browser on a service that can check no signature", async () => {
    const { answer } = await setup({ signing: { mode: "required", unavailable: "accept" }, verifier: null });
    expect(await answer(unsigned)).toEqual([200]);
    expect(await answer(unsigned, VISITOR)).toEqual([422, "signature.sign_in"]);
  });

  it("is a visitor's too on such a service, where visitors may sign", async () => {
    const { service, answer } = await setup({
      signing: { mode: "required", unavailable: "accept" },
      verifier: null,
      anonymousSigning: true
    });
    expect(await answer(unsigned, VISITOR)).toEqual([200]);
    await service.updateSettings("f@1", { signing: { unavailable: "refuse" } });
    expect(await answer(unsigned, VISITOR)).toEqual([422, "signature.unavailable"]);
  });

  it("says so in one word", () => {
    expect(saysPasskeysUnavailable("unavailable")).toBe(true);
    for (const other of ["Unavailable", "available", "", ["unavailable"], null, undefined]) {
      expect(saysPasskeysUnavailable(other)).toBe(false);
    }
  });
});
