import { describe, expect, it } from "vitest";

import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { kernelRunFieldConstraints, runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

/**
 * A file answer's attachments go through the storage the field names (`configuration.storage`,
 * `base64` when it names none). One that names another storage — a `url` reference sent for a
 * field that takes inline files — is refused with `file.storage` by the browser's stage and the
 * kernel alike: a host resolving it would fetch a file the person never uploaded.
 */

function formOf(configuration: Record<string, unknown>): ComponentNode {
  return {
    id: "form",
    type: "form",
    configuration: {},
    children: { content: [{ id: "doc", type: "file", configuration: { label: "Document", ...configuration } }] }
  };
}

const inline = { storage: "base64", name: "a.pdf", type: "application/pdf", size: 3, data: "YWJj" };
const reference = {
  storage: "url",
  name: "contract.pdf",
  type: "application/pdf",
  size: 3,
  ref: "/templates/other.pdf"
};

function bothSides(root: ComponentNode, values: Record<string, unknown>): { client: string[]; kernel: string[] } {
  const stage = createFieldConstraintsStage(root);
  const client = (
    stage.validate({ formId: "f", values, locale: "en" }) as { errors: Array<{ componentId?: string; code: string }> }
  ).errors.map((error) => `${error.componentId}:${error.code}`);
  const kernel = kernelRunFieldConstraints(root, values, "en").map((error) => `${error.componentId}:${error.code}`);
  return { client, kernel };
}

describe("a file attachment goes through the field's storage", () => {
  it("refuses a url reference on a field that takes inline files, on both sides", () => {
    const root = formOf({});
    expect(bothSides(root, { doc: reference })).toEqual({ client: ["doc:file.storage"], kernel: ["doc:file.storage"] });
    expect(bothSides(root, { doc: [inline, reference] })).toEqual({
      client: ["doc:fileCount"],
      kernel: ["doc:fileCount"]
    });
    expect(bothSides(formOf({ multiple: true }), { doc: [inline, reference] })).toEqual({
      client: ["doc:file.storage"],
      kernel: ["doc:file.storage"]
    });
    expect(bothSides(root, { doc: inline })).toEqual({ client: [], kernel: [] });
  });

  it("holds a field that names its storage to that storage", () => {
    const root = formOf({ storage: "url" });
    expect(bothSides(root, { doc: reference })).toEqual({ client: [], kernel: [] });
    expect(bothSides(root, { doc: inline })).toEqual({ client: ["doc:file.storage"], kernel: ["doc:file.storage"] });
  });

  it("names the storage sent and the field's, and refuses the whole run", () => {
    const outcome = runKernel({ formId: "f", values: { doc: reference }, locale: "en", form: formOf({}) }, []);
    expect(outcome.errors).toEqual([
      {
        code: "file.storage",
        componentId: "doc",
        path: "doc",
        stage: "field-constraints",
        source: "wasm",
        parameters: { file: "contract.pdf", storage: "url", expected: "base64" }
      }
    ]);
    expect(outcome.values).toBeUndefined();
  });
});
