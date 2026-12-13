// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  DATUM_BUILDER_PRINT_TAG,
  defineBuilderPrint,
  type DatumBuilderPrintElement
} from "../../form-engine/builder/print/print-surface.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/** The Header & footer card says under a slot which answers it reads that no field of the form holds. */

defineBuilderPrint();

afterEach(() => {
  document.body.innerHTML = "";
});

const root = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { print: { header: { start: "Ref {{amount}} on {{$date}}" }, footer: { end: "{{gone}} {{$page}}" } } },
  children: { content: [{ id: "amount", type: "text", configuration: { label: "Amount" } }] }
});

describe("the Header & footer card", () => {
  it("names a slot's placeholders no field holds, and follows the form as fields come and go", async () => {
    const controller = new BuilderController({ initialRoot: root() });
    const surface = document.createElement(DATUM_BUILDER_PRINT_TAG) as DatumBuilderPrintElement;
    surface.controller = controller;
    document.body.append(surface);
    await surface.previewSettled();
    const note = (id: string): HTMLElement =>
      surface.shadowRoot!.querySelector<HTMLElement>(`[data-print-slot-missing="${id}"]`)!;
    expect(note("header.start").hidden).toBe(true);
    expect(note("footer.end").hidden).toBe(false);
    expect(note("footer.end").textContent).toBe("Reads {{gone}}, which no field of the form holds: it prints blank.");
    controller.remove("amount");
    await surface.previewSettled();
    expect(note("header.start").hidden).toBe(false);
    expect(note("header.start").textContent).toContain("{{amount}}");
  });
});
