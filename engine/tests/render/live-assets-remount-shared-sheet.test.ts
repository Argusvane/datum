// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { resetAssetCaches } from "../../form-engine/render/live/assets.js";
import { assetsFeature } from "../../form-engine/render/live/assets-feature.js";
import type { FieldAdapter, LiveBinding } from "../../form-engine/render/live/contract.js";
import { lit } from "../../form-engine/render/live/lit.js";
import { mountLive } from "../../form-engine/render/live/mount.js";

/*
 * A host that swaps the runtime unmounts the form and mounts a new one on the same shadow root,
 * possibly while the first mount's design-system sheets are still being fetched. The first
 * mount's late undo leaves the shared constructed sheet in place: the new form keeps it adopted.
 */

const definition: FormDefinition = {
  id: "f",
  version: "1",
  schemaVersion: "1",
  root: {
    id: "root",
    type: "form",
    configuration: {},
    children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
  }
};
const text: FieldAdapter = {
  kind: "field",
  name: "text",
  template: (s) => lit.html`<label for=${s.id}>${s.label}</label><input id=${s.id} />`
};
const binding: LiveBinding = { id: "race-ds", label: "Race DS", designSystem: { name: "Race" }, components: { text } };

function runtime(): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definition, {
    submissionModes: modes,
    validationPipeline: new ValidationPipeline([createFieldConstraintsStage(definition.root)])
  });
}

beforeEach(() => {
  resetAssetCaches();
  vi.stubGlobal("fetch", async () => {
    await new Promise((r) => setTimeout(r, 5));
    return { ok: true, status: 200, text: async () => ".ds-marker{color:red}" };
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const adoptsDesignSystem = (root: ShadowRoot): boolean =>
  root.adoptedStyleSheets.some((sheet) =>
    Array.from(sheet.cssRules).some((rule) => rule.cssText.includes("ds-marker"))
  );

it("keeps the design-system sheet adopted after an unmount and remount while the sheet is loading", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  const assets = { stylesheets: [{ url: "https://cdn.example/ds.css" }] };

  const first = mountLive(root, { runtime: runtime(), binding, assets, features: [assetsFeature()] });
  first.ready.catch(() => undefined);
  first.unmount();
  const second = mountLive(root, { runtime: runtime(), binding, assets, features: [assetsFeature()] });
  await second.ready;
  await new Promise((r) => setTimeout(r, 20));

  expect(root.querySelector("input")).not.toBeNull();
  expect(adoptsDesignSystem(root)).toBe(true);
  second.unmount();
  expect(adoptsDesignSystem(root)).toBe(false);
});

it("adopts the sheet on a single mount, and takes it out on unmount", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  const form = mountLive(root, {
    runtime: runtime(),
    binding,
    assets: { stylesheets: [{ url: "https://cdn.example/ds.css" }] },
    features: [assetsFeature()]
  });
  await form.ready;
  await new Promise((r) => setTimeout(r, 20));
  expect(adoptsDesignSystem(root)).toBe(true);
  form.unmount();
  expect(adoptsDesignSystem(root)).toBe(false);
});
