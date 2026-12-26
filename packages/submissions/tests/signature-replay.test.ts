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
  COUNTER_REASON,
  InMemorySignatureUseStore,
  InMemorySubmissionStore,
  REPLAY_REASON,
  createKernelValidator,
  createSubmissionService,
  keySha256Of,
  type SignatureUse,
  type SignatureUseStore
} from "../src/index.js";

const form: FormDefinition = {
  id: "f",
  version: "1",
  schemaVersion: "1",
  root: {
    id: "form",
    type: "form",
    configuration: {},
    children: { content: [{ id: "name", type: "text", configuration: {} }] }
  }
};
const envelopeOf = (name: string) => ({
  versionContext: {
    form: { id: "f", version: "1" },
    client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
  },
  submission: { locale: "en", values: { name } }
});

const REGISTRY_DOWN = { path: "name", code: "registry.down", stage: "server", source: "server" as const };

const rp = "localhost";
const origin = "http://localhost:5173";

async function setup(
  options: {
    signCount?: number;
    uses?: SignatureUseStore;
    store?: InMemorySubmissionStore;
    refuses?: () => boolean;
  } = {}
) {
  const authenticator = await createSoftwareAuthenticator({
    rpId: rp,
    origin,
    ...(options.signCount !== undefined ? { signCount: options.signCount } : {})
  });
  const provider = createWebAuthnSigningProvider({
    rpId: rp,
    credentials: () => [authenticator.record()],
    credentialsContainer: authenticator.container()
  });
  const store = options.store ?? new InMemorySubmissionStore();
  let n = 0;
  const service = createSubmissionService({
    store,
    validator: createKernelValidator(),
    ids: () => `r${++n}`,
    ...(options.uses ? { signatureUses: options.uses } : {}),
    ...(options.refuses
      ? {
          serverValidationRunner: new ServerValidationRunner([
            {
              id: "registry",
              version: "1.0.0",
              validate: () => Promise.resolve({ errors: options.refuses?.() === true ? [REGISTRY_DOWN] : [] })
            }
          ])
        }
      : {}),
    envelopeVerifier: {
      credentials: (id) =>
        id === authenticator.id
          ? { publicKey: authenticator.publicKey, algorithm: authenticator.algorithm }
          : undefined,
      expectedOrigins: [origin],
      rpId: rp,
      requireUserVerification: false
    }
  });
  await service.register(form);
  const sign = async (name: string, statement?: string) => {
    const envelope = envelopeOf(name);
    const signatures = await provider.sign({
      canonical: signedCanonicalOf(envelope as never, "envelope", statement),
      ...(statement !== undefined ? { statement } : {}),
      participants: [],
      modeId: "m",
      format: normalizeSigningFormat({ scope: "envelope", placement: "embedded" })
    });
    return { ...envelope, signatures };
  };
  return { authenticator, service, store, sign };
}

describe("the submission service's replay guard", () => {
  it("refuses a signed envelope sent again (replay), and keeps the first record as it was", async () => {
    const { service, store, sign } = await setup();
    const signed = await sign("Ada");
    const first = await service.receive({ document: signed as never });
    expect(first.record.signatures?.envelope.status).toBe("valid");
    await expect(service.receive({ document: structuredClone(signed) as never })).rejects.toMatchObject({
      code: "signature.invalid",
      message: expect.stringContaining(REPLAY_REASON)
    });

    expect(await store.countRecords()).toBe(1);
    const original = await service.inspectRecord(first.record.id);
    expect(original.envelope.signatures[0]).toMatchObject({ status: "valid" });
  });

  it.each([
    ["signed again", true],
    ["the same signature", false]
  ])("takes the answers a hook refused when they are sent again, %s", async (_name, signedAgain) => {
    let down = true;
    const { service, sign } = await setup({ refuses: () => down });
    const signed = await sign("Ada");
    const refused = await service.receive({ document: signed as never });
    expect(refused.record).toMatchObject({ status: "rejected", signatures: { envelope: { status: "valid" } } });

    down = false;
    const again = signedAgain ? await sign("Ada") : structuredClone(signed);
    const taken = await service.receive({ document: again as never });
    expect(taken.record.status).toBe("accepted");
    // The rejected record used nothing, so the accepted one is no replay of it, nor it of the accepted one.
    for (const { record } of [refused, taken]) {
      expect((await service.inspectRecord(record.id)).envelope.signatures[0]).toMatchObject({ status: "valid" });
    }
    // The accepted one did: the same answers are refused from here on.
    await expect(service.receive({ document: (await sign("Ada")) as never })).rejects.toMatchObject({
      code: "signature.invalid",
      message: expect.stringContaining(REPLAY_REASON)
    });
  });

  it("keeps one of two copies in flight together and refuses the other", async () => {
    const { service, store, sign } = await setup();
    const signed = await sign("Ada");
    const settled = await Promise.allSettled([
      service.receive({ document: signed as never }),
      service.receive({ document: structuredClone(signed) as never })
    ]);
    expect(settled.map((entry) => entry.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(settled.find((entry) => entry.status === "rejected")).toMatchObject({
      reason: { code: "signature.invalid" }
    });
    const { items } = await store.listRecords();
    expect(items).toHaveLength(1);
    // The one kept still holds its use: a third copy is refused as well.
    await expect(service.receive({ document: structuredClone(signed) as never })).rejects.toMatchObject({
      code: "signature.invalid"
    });
  });

  it("refuses a counter that went back (a copied passkey), and accepts counters that keep going up", async () => {
    const { authenticator, service, store, sign } = await setup({ signCount: 5 });
    const one = await service.receive({ document: (await sign("one")) as never });
    const two = await service.receive({ document: (await sign("two")) as never });
    expect(one.record.signatures?.envelope.status).toBe("valid");
    expect(two.record.signatures?.envelope.status).toBe("valid");
    // The copy's counter is behind the original's.
    authenticator.signCount = 3;
    await expect(service.receive({ document: (await sign("three")) as never })).rejects.toMatchObject({
      code: "signature.invalid",
      message: expect.stringContaining(COUNTER_REASON)
    });
    expect(await store.countRecords()).toBe(2);
  });

  it("lets an authenticator that keeps no counter (always 0) sign different documents", async () => {
    const uses = new InMemorySignatureUseStore();
    const { authenticator, service, sign } = await setup({ uses });
    for (const name of ["a", "b"]) {
      authenticator.signCount = -1; // assert() adds one: 0 on the wire
      const result = await service.receive({ document: (await sign(name)) as never });
      expect(result.record.signatures?.envelope.status).toBe("valid");
    }
    expect(uses.counter(keySha256Of(authenticator.publicKey))).toBe(0);
  });

  it("records each valid use in the store handed in, with the record it was stored with", async () => {
    const seen: SignatureUse[] = [];
    const inner = new InMemorySignatureUseStore();
    const uses: SignatureUseStore = {
      find: (key, digest) => inner.find(key, digest),
      counter: (key) => inner.counter(key),
      record: async (use) => {
        seen.push(use);
        return inner.record(use);
      },
      release: (use) => inner.release(use)
    };
    const { authenticator, service, sign } = await setup({ uses });
    const result = await service.receive({ document: (await sign("Ada")) as never });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      keySha256: keySha256Of(authenticator.publicKey),
      credentialId: authenticator.id,
      submission: result.record.id,
      signCount: 1
    });
    expect(seen[0]?.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("gives the uses back when the record is not stored after all", async () => {
    const uses = new InMemorySignatureUseStore();
    const store = new InMemorySubmissionStore();
    const { service, sign } = await setup({ uses, store });
    const signed = await sign("Ada");
    const put = store.putRecord.bind(store);
    store.putRecord = () => Promise.reject(new Error("disk full"));
    await expect(service.receive({ document: signed as never })).rejects.toThrow("disk full");
    store.putRecord = put;
    const stored = await service.receive({ document: structuredClone(signed) as never });
    expect(stored.record.signatures?.envelope.status).toBe("valid");
  });

  /** A use store whose `record` throws at the calls `failsAt` names, and what was handed to `release`. */
  function failingUses(failsAt: number[], releaseFails: (use: SignatureUse) => boolean = () => false) {
    const inner = new InMemorySignatureUseStore();
    const released: SignatureUse[] = [];
    let calls = 0;
    const uses: SignatureUseStore = {
      find: (key, digest) => inner.find(key, digest),
      counter: (key) => inner.counter(key),
      record: async (use) => {
        calls += 1;
        if (failsAt.includes(calls)) {
          throw new Error("db timeout");
        }
        return inner.record(use);
      },
      release: async (use) => {
        released.push(use);
        if (releaseFails(use)) {
          throw new Error("release failed");
        }
        inner.release(use);
      }
    };
    return { inner, released, uses };
  }

  /** One document signed twice by one passkey, each signature over a statement of its own, so each is a use of its own. */
  async function signedTwice(sign: Awaited<ReturnType<typeof setup>>["sign"]) {
    const first = await sign("Ada", "I agree");
    const second = await sign("Ada", "I confirm");
    return { ...first, signatures: [...first.signatures, ...second.signatures] };
  }

  it("gives back the uses already claimed when a later one cannot be, so the same delivery can come again", async () => {
    const { inner, uses } = failingUses([2]);
    const { authenticator, service, store, sign } = await setup({ uses });
    const signed = await signedTwice(sign);
    await expect(service.receive({ document: signed as never })).rejects.toThrow("db timeout");
    expect(await store.countRecords()).toBe(0);
    expect(inner.counter(keySha256Of(authenticator.publicKey))).toBeUndefined();

    const again = await service.receive({ document: structuredClone(signed) as never });
    expect(again.record.signatures?.envelope).toMatchObject({ count: 2, status: "valid" });
  });

  it("gives back every use when the record is not stored, the passkey's counter as it was before them", async () => {
    const uses = new InMemorySignatureUseStore();
    const store = new InMemorySubmissionStore();
    const { authenticator, service, sign } = await setup({ uses, store });
    const signed = await signedTwice(sign);
    const put = store.putRecord.bind(store);
    store.putRecord = () => Promise.reject(new Error("disk full"));
    await expect(service.receive({ document: signed as never })).rejects.toThrow("disk full");
    expect(uses.counter(keySha256Of(authenticator.publicKey))).toBeUndefined();
    store.putRecord = put;
    const again = await service.receive({ document: structuredClone(signed) as never });
    expect(again.record.signatures?.envelope).toMatchObject({ count: 2, status: "valid" });
  });

  it("tries every release and reports what stopped the delivery, not a release that failed", async () => {
    const { released, uses } = failingUses([], (use) => use.signCount === 2);
    const store = new InMemorySubmissionStore();
    store.putRecord = () => Promise.reject(new Error("disk full"));
    const { service, sign } = await setup({ uses, store });
    await expect(service.receive({ document: (await signedTwice(sign)) as never })).rejects.toThrow("disk full");
    expect(released.map((use) => use.signCount)).toEqual([2, 1]);
  });

  it("the in-memory store: claim once, counter only up unless both 0, release only this use", () => {
    const store = new InMemorySignatureUseStore();
    const use: SignatureUse = {
      keySha256: "k",
      digest: "d",
      credentialId: "c",
      submission: "r1",
      signCount: 2,
      at: "t"
    };
    expect(store.record(use)).toBe("recorded");
    expect(store.record({ ...use, submission: "r2" })).toBe("replay");
    expect(store.record({ ...use, digest: "e", signCount: 2 })).toBe("counter");
    expect(store.record({ ...use, digest: "e", signCount: 1 })).toBe("counter");
    expect(store.find("k", "d")).toMatchObject({ submission: "r1" });
    // Another use of the same (key, digest) is not given back.
    store.release({ ...use, at: "other" });
    expect(store.find("k", "d")).toBeDefined();
    store.release(use);
    expect(store.find("k", "d")).toBeUndefined();
    expect(store.counter("k")).toBeUndefined();
    expect(store.record({ ...use, digest: "z", signCount: 0, keySha256: "zero" })).toBe("recorded");
    expect(store.record({ ...use, digest: "y", signCount: 0, keySha256: "zero" })).toBe("recorded");
    expect(REPLAY_REASON.startsWith("replay")).toBe(true);
    expect(COUNTER_REASON.startsWith("counter")).toBe(true);
  });
});
