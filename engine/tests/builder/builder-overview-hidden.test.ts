// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  defineBuilderOverview,
  DATUM_BUILDER_OVERVIEW_TAG,
  type DatumBuilderOverviewElement
} from "../../form-engine/builder/overview/overview-surface.js";
import type { PdfConfiguration } from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";

/*
 * The overview sits behind the canvas while another workspace is shown (its parent hidden). An
 * edit made there does not repaint it: the shell calls `refresh()` when the overview is shown
 * again, and that paint reads the definition as it then stands.
 */

defineBuilderOverview();

afterEach(() => {
  document.body.innerHTML = "";
});

const FORM: ComponentNode = {
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      { id: "name", type: "text", configuration: { label: "Name" } },
      { id: "phone", type: "text", configuration: { label: "Phone" } }
    ]
  }
};

const pdf = {
  layouts: [
    {
      id: "summary",
      kind: "generated",
      name: "Summary",
      root: {
        id: "document",
        type: "pdf-document",
        configuration: {},
        children: {
          body: [{ id: "f1", type: "pdf-field", configuration: { componentId: "phone" } }],
          header: [],
          footer: []
        }
      }
    }
  ]
} as unknown as PdfConfiguration;

describe("the overview while its workspace is hidden", () => {
  it("does not repaint on an edit, and refresh() paints the definition as it then stands", () => {
    const form = new BuilderController({ initialRoot: structuredClone(FORM) });
    const parent = document.createElement("div");
    document.body.append(parent);
    const element = document.createElement(DATUM_BUILDER_OVERVIEW_TAG) as DatumBuilderOverviewElement;
    parent.append(element);
    element.definition = () => ({ id: "claim", version: "1", root: form.snapshot(), pdf }) as unknown as FormDefinition;
    element.controller = form;
    element.section = "pdf";
    const problems = (): string[] =>
      [...element.shadowRoot!.querySelectorAll("[data-overview-problem]")].map((item) => item.textContent!);
    expect(problems()).toEqual([]);

    parent.hidden = true;
    const paint = vi.spyOn(element as unknown as { paint(): void }, "paint");
    form.remove("phone");
    expect(paint).not.toHaveBeenCalled();
    expect(problems()).toEqual([]);

    parent.hidden = false;
    element.refresh();
    expect(paint).toHaveBeenCalledTimes(1);
    expect(problems()).toHaveLength(1);
    expect(problems()[0]).toContain('Field "phone" is not in the form');

    // Shown, an edit repaints at once.
    form.undo();
    expect(problems()).toEqual([]);
  });
});
