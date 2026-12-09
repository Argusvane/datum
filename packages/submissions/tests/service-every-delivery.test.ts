import { describe, expect, it } from "vitest";
import type { FormDefinition } from "@argusvane/datum-engine";

import { InMemorySubmissionStore, createKernelValidator, createSubmissionService, statusOf } from "../src/index.js";

const form = (id: string, version: string): FormDefinition => ({
  id,
  version,
  schemaVersion: "1",
  root: {
    id: "form",
    type: "form",
    configuration: {},
    children: { content: [{ id: "name", type: "text", configuration: {} }] }
  }
});
const env = (values: Record<string, unknown> = { name: "yes" }) => ({
  versionContext: {
    form: { id: "f", version: "1" },
    client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
  },
  submission: { locale: "en", values }
});
const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as { code?: string }
  );

function make(options: { maxBodyBytes?: number } = {}) {
  const store = new InMemorySubmissionStore();
  let n = 0;
  const service = createSubmissionService({
    store,
    validator: createKernelValidator(),
    ids: () => `r${++n}`,
    ...options
  });
  return { store, service };
}

describe("receive keeps every delivery as a new record", () => {
  it("keeps the same document delivered twice as two records, one after the other or at once", async () => {
    const { store, service } = make();
    await service.register(form("f", "1"));
    const first = await service.receive({ document: env() as never });
    const again = await service.receive({ document: env() as never });
    expect(again.record.id).not.toBe(first.record.id);
    expect(again.record.digest).toBe(first.record.digest);
    expect([first.record.status, again.record.status]).toEqual(["accepted", "accepted"]);
    expect(again.receipt).toBeDefined();
    const [c, d] = await Promise.all([
      service.receive({ document: env({ name: "y" }) as never }),
      service.receive({ document: env({ name: "y" }) as never })
    ]);
    expect(d.record.id).not.toBe(c.record.id);
    // The bare-values route is the same.
    const one = await service.receive({ formId: "f", formVersion: "1", values: { name: "no" } });
    const two = await service.receive({ formId: "f", formVersion: "1", values: { name: "no" } });
    expect(two.record.id).not.toBe(one.record.id);
    expect(await store.countRecords()).toBe(6);
  });

  it("accepts the submissionKey an older page still sends beside the document, ignores it and keeps it nowhere", async () => {
    const { store, service } = make();
    await service.register(form("f", "1"));
    const keys: unknown[] = ["6f1c1a52-0d6b-4f39-9a3e-1f0e1f6a0001", "", "has space", 7, null, { nested: true }];
    for (const submissionKey of keys) {
      const { record } = await service.receive({ document: env(), submissionKey } as never);
      expect(record.status, JSON.stringify(submissionKey)).toBe("accepted");
      expect(record).not.toHaveProperty("submissionKey");
      expect(JSON.stringify(record)).not.toContain("submissionKey");
    }
    // The same key twice is two records: nothing remembers it.
    const retried = await service.receive({ document: env(), submissionKey: keys[0] } as never);
    expect(retried.record.id).not.toBe("r1");
    const bare = await service.receive({
      formId: "f",
      formVersion: "1",
      values: { name: "x" },
      submissionKey: "k"
    } as never);
    expect(bare.record.status).toBe("accepted");
    expect(await store.countRecords()).toBe(keys.length + 2);
    // A check takes it too, and stores nothing.
    expect((await service.validate({ document: env(), submissionKey: "k" } as never)).accepted).toBe(true);
    expect(await store.countRecords()).toBe(keys.length + 2);
  });

  it("still measures the body first: an oversized delivery is 413 with an old page's key or without", async () => {
    const { store, service } = make({ maxBodyBytes: 1024 });
    await service.register(form("f", "1"));
    const big = { name: "x".repeat(4096) };
    for (const withKey of [{}, { submissionKey: "attempt-1" }]) {
      for (const input of [
        { document: env(big), ...withKey },
        { formId: "f", formVersion: "1", values: big, ...withKey }
      ]) {
        const error = await refusal(service.receive(input as never));
        expect(error, JSON.stringify(withKey)).toMatchObject({ code: "payload_too_large" });
        expect(statusOf(error as never)).toBe(413);
      }
    }
    expect(await store.countRecords()).toBe(0);
  });
});
