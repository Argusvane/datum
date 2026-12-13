// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { CanvasScenarioShowing } from "../../form-engine/builder/form-tests/tests-model.js";
import {
  DATUM_BUILDER_CANVAS_TAG,
  defineBuilderPanels,
  type DatumBuilderCanvasElement
} from "../../form-engine/builder/web-component/builder-panels.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/**
 * Try it on the canvas runs on the author's calendar day, as the form's runtime takes the local
 * day when its host gives none: a rule reading `today()` decides there as it does in the form.
 * Editing reads no clock, and a showing's `given today` is the day while it is shown.
 */

defineBuilderPanels();

afterEach(() => {
  document.body.innerHTML = "";
});

function mount(): { canvas: DatumBuilderCanvasElement; controller: BuilderController } {
  const controller = new BuilderController({
    initialRoot: {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          {
            id: "recent",
            type: "text",
            configuration: { label: "Recent" },
            rules: { visibleWhen: 'today() >= @"2020-01-01"' }
          }
        ]
      }
    } as ComponentNode
  });
  const canvas = document.createElement(DATUM_BUILDER_CANVAS_TAG) as DatumBuilderCanvasElement;
  canvas.controller = controller;
  document.body.append(canvas);
  return { canvas, controller };
}

function authorDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

describe("Try it's calendar day", () => {
  it("is the author's while Try it is on, so a today() rule decides as in the form, and none while editing", () => {
    const { canvas } = mount();
    const preview = canvas.previewRuntime()!;
    expect(preview.today()).toBe("");
    canvas.previewing = true;
    expect(preview.today()).toBe(authorDay());
    expect(preview.effectiveStatesMap().get("recent")?.visible).toBe(true);
    canvas.previewing = false;
    expect(preview.today()).toBe("");
  });

  it("gives way to a showing's given today, and comes back when the showing stops", () => {
    const { canvas } = mount();
    const preview = canvas.previewRuntime()!;
    canvas.previewing = true;
    const showing = {
      name: "Old day",
      step: 1,
      steps: 1,
      line: 1,
      values: {},
      givens: { today: "2019-06-01" },
      onStep: vi.fn(),
      onStop: vi.fn()
    } as unknown as CanvasScenarioShowing;
    canvas.showScenario(showing);
    expect(preview.today()).toBe("2019-06-01");
    expect(preview.effectiveStatesMap().get("recent")?.visible).toBe(false);
    canvas.showScenario(undefined);
    expect(preview.today()).toBe(authorDay());
    canvas.previewing = false;
    expect(preview.today()).toBe("");
  });
});
