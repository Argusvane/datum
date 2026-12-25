import { describe, expect, it } from "vitest";
import type { FormDefinition } from "@argusvane/datum-engine";

import {
  InMemorySubmissionStore,
  createKernelValidator,
  createSubmissionService,
  parseReceiveRequest,
  parseValidateRequest,
  statusOf
} from "../src/index.js";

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

  it("refuses any other member beside the document, on a delivery and on a check", async () => {
    const { store, service } = make();
    await service.register(form("f", "1"));
    for (const member of ["other", "hostContext", "versionContext"]) {
      const body = { document: env(), [member]: 1 };
      const check = { ...body, scope: "journey" };
      for (const [name, answer] of [
        ["receive", () => service.receive(body as never)],
        ["validate", () => service.validate(check as never)],
        ["parseReceiveRequest", async () => parseReceiveRequest(body)],
        ["parseValidateRequest", async () => parseValidateRequest(check)]
      ] as const) {
        const error = await refusal(answer());
        expect(error, `${name}: ${member}`).toMatchObject({ code: "bad_document" });
        expect(statusOf(error as never)).toBe(400);
      }
    }
    expect(await store.countRecords()).toBe(0);
  });

  it("reads a delivery's request strictly: { document } alone, and refuses the rest as bad_document (400)", async () => {
    const document = env();
    expect(parseReceiveRequest({ document })).toEqual({ document });
    for (const [name, body] of [
      ["no body", null],
      ["a list", []],
      ["the bare envelope", document],
      ["the in-process form of values", { formId: "f", formVersion: "1", values: {} }],
      ["a document that is no object", { document: "x" }],
      ["a check", { document, scope: "journey" }]
    ] as const) {
      const error = await refusal((async () => parseReceiveRequest(body))());
      expect(error, name).toMatchObject({ code: "bad_document" });
      expect(statusOf(error as never), name).toBe(400);
    }
  });

  it("still measures the body first: an oversized delivery is 413 whatever else it holds", async () => {
    const { store, service } = make({ maxBodyBytes: 1024 });
    await service.register(form("f", "1"));
    const big = { name: "x".repeat(4096) };
    for (const more of [{}, { other: "1" }]) {
      for (const input of [
        { document: env(big), ...more },
        { formId: "f", formVersion: "1", values: big, ...more }
      ]) {
        const error = await refusal(service.receive(input as never));
        expect(error, JSON.stringify(more)).toMatchObject({ code: "payload_too_large" });
        expect(statusOf(error as never)).toBe(413);
      }
    }
    expect(await store.countRecords()).toBe(0);
  });
});
