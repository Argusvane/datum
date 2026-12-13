// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { FormStateStore } from "../../form-engine/core/state/form-state.js";
import type { PresentationField } from "../../form-engine/render/core/presentation-tree.js";
import type { DataSourceResolver } from "../../form-engine/render/core/component-options.js";
import { buildRenderOutput } from "../../form-engine/render/core/render-orchestrator.js";
import { EagerJourneyRenderKit } from "../../form-engine/render/core/journey-render-kit-eager.js";
import type { CheckboxesFieldState, FieldState } from "../../form-engine/render/live/contract.js";
import { FIELD_STATE_BUILDERS } from "../../form-engine/render/live/fields.js";
import type { DrawContext } from "../../form-engine/render/live/mount.js";
import {
  answerTextOf,
  buildPrintDocument,
  buildPrintModel,
  type PrintField
} from "../../form-engine/render/print/index.js";
import { runtimeOf } from "../live-chrome-harness.js";

/*
 * A checkboxes answer arrives from JSON (a draft, a host's setValues, a stored submission), which
 * can carry an entry that has its own non-callable `toString`, or one with no prototype at all.
 * Such an entry is not a pick: the Check answers wording, the print and the live field read the
 * other entries and never throw.
 */

const options = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" }
];

const picks: ComponentNode = { id: "picks", type: "checkboxes", configuration: { label: "Picks", options } };

const hostileAnswers: Array<[string, unknown[]]> = [
  ["an entry with its own toString", JSON.parse('["a", {"toString": 1}]') as unknown[]],
  ["an entry with no prototype", ["a", Object.create(null)]]
];

describe("a checkboxes answer with an entry that is not text", () => {
  it.each(hostileAnswers)("words only the real picks on Check answers: %s", async (_name, value) => {
    const state = { ...new FormStateStore("en").snapshot(), values: { picks: value } };
    const root: ComponentNode = { id: "form", type: "form", configuration: {}, children: { content: [picks] } };
    const output = await buildRenderOutput({
      mode: "readonly",
      root,
      state,
      resolver: { resolveDataSource: async () => undefined } as DataSourceResolver
    });
    const model = output.components.find((component) => component.id === "picks")!;
    expect(() => answerTextOf(model, "checkboxes", "en")).not.toThrow();
    expect(answerTextOf(model, "checkboxes", "en")?.text).toContain("Alpha");
    expect(answerTextOf(model, "checkboxes", "en")?.text).not.toContain("Beta");
  });

  it.each(hostileAnswers)("prints with only the real picks ticked: %s", async (_name, value) => {
    const form = {
      id: "f",
      version: "1",
      schemaVersion: "1",
      root: { id: "root", type: "form", configuration: { title: "T" }, children: { content: [picks] } }
    } as FormDefinition;
    const runtime = runtimeOf(form);
    // `setValue`, which stores what it is given: `setValues` refuses a list no choice takes.
    runtime.setValue("picks", value);
    const model = await buildPrintModel(runtime, {
      render: { journeyKit: EagerJourneyRenderKit },
      today: "2026-03-15",
      rendition: "filled"
    });
    expect(() => buildPrintDocument(model)).not.toThrow();
    const field = model.nodes.find((node): node is PrintField => node.kind === "field" && node.id === "picks")!;
    expect(field.answer).toMatchObject({
      shape: "choices",
      options: [
        { label: "Alpha", chosen: true },
        { label: "Beta", chosen: false }
      ]
    });
  });

  // A list is no shape the kernel takes for a group, so the live field ticks nothing from it
  // (the runtime stores a list written for a group as its record, which the print test above reads).
  it.each(hostileAnswers)("ticks nothing from such a list on the live field, and never throws: %s", (_name, value) => {
    const node = {
      model: { node: { configuration: {} }, optionState: { items: options } }
    } as unknown as PresentationField;
    const state = { id: "picks", answer: value, value: "" } as unknown as FieldState;
    const built = () => FIELD_STATE_BUILDERS.checkboxes?.(state, node, {} as DrawContext) as CheckboxesFieldState;
    expect(built).not.toThrow();
    expect(built().selected).toEqual([]);
  });
});
