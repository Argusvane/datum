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
const envelopeOf = (values: Record<string, unknown>) => ({
  versionContext: {
    form: { id: "f", version: "1" },
    client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
  },
  submission: { locale: "en", values }
});
const rpId = "localhost";
const origin = "http://localhost:5173";
const format = { scope: "envelope", placement: "embedded", digest: "sha-256", canonicalization: "jcs" };
const DEMO = { signature: "demo", algorithm: "demo-none", signedAt: 0, participantId: "p", format };

async function setup() {
  const known = await createSoftwareAuthenticator({ rpId, origin });
  const stranger = await createSoftwareAuthenticator({ rpId, origin });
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
    envelopeVerifier: {
      credentials: (id) => (id === known.id ? { publicKey: known.publicKey, algorithm: known.algorithm } : undefined),
      expectedOrigins: [origin],
      rpId,
      requireUserVerification: false
    }
  });
  await service.register(form);
  const sign = async (authenticator: typeof known, values: Record<string, unknown>) => {
    const provider = createWebAuthnSigningProvider({
      rpId,
      credentials: () => [authenticator.record()],
      credentialsContainer: authenticator.container()
    });
    const envelope = envelopeOf(values);
    const signatures = await provider.sign({
      canonical: signedCanonicalOf(envelope as never, "envelope"),
      participants: [],
      modeId: "m",
      format: normalizeSigningFormat({ scope: "envelope", placement: "embedded" })
    });
    return { ...envelope, signatures };
  };
  return { known, stranger, store, service, ran, sign };
}

describe("a signed delivery whose signature does not verify", () => {
  it("is refused under the wire's signature code, with no run, no hook and no record", async () => {
    const { known, stranger, store, service, ran, sign } = await setup();
    const good = await sign(known, { name: "Ada" });
    const [signature] = good.signatures;
    const unsigned = envelopeOf({ name: "Ada" });
    const wrapper = { format: { ...format, placement: "wrapper" }, payload: unsigned };
    const cases: Array<[string, unknown, number, string]> = [
      ["answers changed after signing", { ...good, ...envelopeOf({ name: "Eve" }) }, 422, "signature.invalid"],
      ["a passkey not registered here", await sign(stranger, { name: "Ada" }), 422, "signature.unknown"],
      ["a signature no passkey made", { ...unsigned, signatures: [DEMO] }, 422, "signature.invalid"],
      [
        "one that does not verify beside a good one",
        { ...good, signatures: [signature, DEMO] },
        422,
        "signature.invalid"
      ],
      ["a wrapper with an empty list", { ...wrapper, signatures: [] }, 422, "signature.invalid"],
      [
        "a format no verifier reads",
        { ...good, signatures: [{ ...signature, format: { ...format, canonicalization: "sorted" } }] },
        409,
        "signature.stale"
      ],
      [
        "answers the form refuses, and a bad signature",
        { ...envelopeOf({}), signatures: [DEMO] },
        422,
        "signature.invalid"
      ]
    ];
    for (const [what, document, status, code] of cases) {
      const error = await service.receive({ document: document as never }).then(
        () => undefined,
        (thrown: unknown) => thrown
      );
      expect(errorResponse(error), what).toEqual({ status, body: { errors: [{ code }] } });
    }
    expect(ran).toEqual([]);
    expect(await store.countRecords()).toBe(0);

    // None of them spent the good one's use.
    const kept = await service.receive({ document: good as never });
    expect(kept.record).toMatchObject({ status: "accepted", signatures: { envelope: { count: 1, status: "valid" } } });
    expect(ran).toEqual(["sandbox", "hook"]);
  });

  it("is still judged by a check, which keeps nothing and says nothing of the signature", async () => {
    const { store, service } = await setup();
    const verdict = await service.validate({
      document: { ...envelopeOf({ name: "Ada" }), signatures: [DEMO] } as never,
      scope: "journey"
    });
    expect(verdict).toEqual({ accepted: true, errors: [] });
    expect(await store.countRecords()).toBe(0);
  });

  it("is kept as a rejected record when its signature is valid and its answers are not", async () => {
    const { known, service, sign } = await setup();
    const result = await service.receive({ document: (await sign(known, {})) as never });
    expect(result.record).toMatchObject({ status: "rejected", signatures: { envelope: { status: "valid" } } });
    expect(result.errors.map((error) => error.code)).toEqual(["required"]);
  });
});
