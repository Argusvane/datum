import { afterEach, describe, expect, it, vi } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";
import type { DatumErrorDetail } from "../src/support.js";

import { sampleDefinition, until } from "./helpers.js";

/*
 * The host's row cap on the builder (`rows-cap`, `rowsCap`): handed to the inner builder, whose
 * canvas, Try it and form tests run under it; a value that is no whole number above 0 is reported
 * and the cap stays; never written to the definition.
 */

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

async function mount(attributes: Record<string, string> = {}): Promise<{
  element: DatumFormBuilderElement;
  codes: string[];
}> {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const element = document.createElement("datum-form-builder");
  const codes: string[] = [];
  element.addEventListener("datum-error", (event) => {
    codes.push((event as CustomEvent<DatumErrorDetail>).detail.code);
  });
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  element.definition = sampleDefinition();
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  return { element, codes };
}

describe("<datum-form-builder> rows-cap", () => {
  it("is unset by default, the inner builder left at 500", async () => {
    const { element } = await mount();
    expect(element.rowsCap).toBeUndefined();
    expect(element.builder!.rowsCap).toBeUndefined();
    expect(element.builder!.controller.rowsCap()).toBeUndefined();
  });

  it("hands the attribute's number to the inner builder and its controller, and never to the definition", async () => {
    const { element } = await mount({ "rows-cap": "800" });
    expect(element.rowsCap).toBe(800);
    expect(element.builder!.rowsCap).toBe(800);
    expect(element.builder!.controller.rowsCap()).toBe(800);
    expect(JSON.stringify(element.definition)).not.toContain("rowsCap");
  });

  it("follows a later property change and its clearing", async () => {
    const { element } = await mount();
    element.rowsCap = 2000;
    expect(element.builder!.controller.rowsCap()).toBe(2000);
    element.removeAttribute("rows-cap");
    element.rowsCap = undefined;
    expect(element.builder!.controller.rowsCap()).toBeUndefined();
  });

  it("reports a value that is no whole number above 0 and keeps the cap", async () => {
    const { element, codes } = await mount({ "rows-cap": "800" });
    element.setAttribute("rows-cap", "0");
    element.setAttribute("rows-cap", "many");
    element.rowsCap = 1.5;
    expect(codes).toEqual(["attribute.invalid", "attribute.invalid", "attribute.invalid"]);
    expect(element.rowsCap).toBe(800);
    expect(element.builder!.controller.rowsCap()).toBe(800);
  });
});
