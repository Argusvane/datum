// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { constraintsOf } from "../../form-engine/agent/form/describe.js";
import type { RenderComponentModel } from "../../form-engine/render/core/component-model.js";
import { buildRuntimeRenderOutput } from "../../form-engine/render/core/runtime-render-bridge.js";
import { createDatumBinding, createDatumFeatures } from "../../form-engine/render/live/renderer.js";
import { buildPrintModel } from "../../form-engine/render/print/index.js";
import { cleanUp, definitionOf, mounted, quiet, runtimeOf, settled, wrapper } from "./live-extras-kit.js";

/*
 * A type of a plugin's or a design system's own, mapped to `file`, `text` or `textarea`, is the
 * same field as the engine type: it takes and prints files, and counts its characters. The map is
 * the definition's `kinds`, or for the drawing alone the binding's.
 */

afterEach(cleanUp);

const KINDS = { "acme-file": "file", "acme-notes": "textarea", "acme-line": "text" } as const;

const fields = (file: string, notes: string, line: string): ComponentNode[] => [
  { id: "doc", type: file, configuration: { label: "Document", required: true, accept: ".txt", maxFileSize: 5000 } },
  { id: "notes", type: notes, configuration: { label: "Notes", characterCount: true, maxLength: 10 } },
  { id: "line", type: line, configuration: { label: "Line", characterCount: true, maxLength: 10 } }
];
const ENGINE = fields("file", "textarea", "text");
const MAPPED = fields("acme-file", "acme-notes", "acme-line");
const ATTACHMENT = { storage: "base64", name: "a.txt", type: "text/plain", size: 3, data: "YWJj" };
const LONG = "far too long for it";

async function modelsOf(content: ComponentNode[], kinds?: Record<string, string>) {
  const runtime = runtimeOf(definitionOf(content, kinds ? { kinds } : {}));
  runtime.setValue("doc", ATTACHMENT);
  const output = await buildRuntimeRenderOutput(runtime, "interactive");
  return new Map((output.components as RenderComponentModel[]).map((model) => [model.id, model]));
}

/** A real pick in the field's file input. */
async function pick(root: ShadowRoot | HTMLElement, form: Parameters<typeof settled>[0]): Promise<void> {
  const input = wrapper(root as never, "doc").querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [new File(["abc"], "a.txt", { type: "text/plain" })] });
  input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  for (let round = 0; round < 5; round += 1) {
    await settled(form);
  }
}

describe("a field of a type mapped to a base", () => {
  it("has the engine type's file settings, attachments and character count", async () => {
    const engine = await modelsOf(ENGINE);
    const mapped = await modelsOf(MAPPED, KINDS);
    expect(engine.get("doc")!.file!.attachments).toHaveLength(1);
    expect(mapped.get("doc")!.file).toEqual(engine.get("doc")!.file);
    expect(constraintsOf(mapped.get("doc")!, "file")).toEqual(constraintsOf(engine.get("doc")!, "file"));
    for (const id of ["notes", "line"]) {
      expect(mapped.get(id)!.characterCount).toBe(true);
      expect(mapped.get(id)!.accessibility).toEqual(engine.get(id)!.accessibility);
    }
  });

  it("stays without them when nothing maps its type", async () => {
    const unmapped = await modelsOf(MAPPED);
    expect(unmapped.get("doc")!.file).toBeUndefined();
    expect(unmapped.get("notes")!.characterCount).toBe(false);
  });

  it("prints the file's name", async () => {
    const runtime = runtimeOf(definitionOf(MAPPED, { kinds: KINDS }));
    runtime.setValue("doc", ATTACHMENT);
    expect(JSON.stringify(await buildPrintModel(runtime))).toContain("a.txt");
  });

  it.each([
    ["the definition's map", { kinds: KINDS }, {}],
    ["the binding's own kinds", {}, { kinds: KINDS }]
  ])("takes a picked file and counts characters on screen, through %s", async (_name, definition, own) => {
    quiet();
    const datum = createDatumBinding();
    const { root, runtime, form } = await mounted(definitionOf(MAPPED, definition), {
      binding: { ...datum, ...own },
      datum,
      features: createDatumFeatures()
    });
    await pick(root, form);
    expect(runtime.state().values["doc"]).toMatchObject({ name: "a.txt", size: 3 });
    expect(wrapper(root, "doc").textContent).toContain("a.txt");
    for (const id of ["notes", "line"]) {
      runtime.setValue(id, LONG);
      await settled(form);
      expect(wrapper(root, id).textContent).toContain("9 characters over limit");
      expect(wrapper(root, id).hasAttribute("data-over-limit")).toBe(true);
    }
  });
});
