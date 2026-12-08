import { afterEach, describe, expect, it, vi } from "vitest";

import "../src/form.js";
import type { DatumFormElement } from "../src/form.js";
import type { FormDefinition } from "@argusvane/datum-engine";

import { until } from "./helpers.js";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** A form with a repeating section and a data grid, neither with a maximum of its own. */
const definition = (): FormDefinition =>
  ({
    id: "rows-cap-form",
    version: "1.0.0",
    schemaVersion: "1",
    root: {
      id: "root",
      type: "form",
      configuration: { title: "Rows" },
      children: {
        content: [
          {
            id: "people",
            type: "repeatingSection",
            configuration: { label: "People" },
            collection: { collectionPath: "people", itemFields: ["name"] },
            children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
          },
          {
            id: "lines",
            type: "dataGrid",
            configuration: { label: "Lines", initialRows: 0 },
            collection: { collectionPath: "lines" },
            children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
          }
        ]
      }
    }
  }) as unknown as FormDefinition;

function mount(configure: (element: DatumFormElement) => void = () => undefined): DatumFormElement {
  const element = document.createElement("datum-form");
  configure(element);
  element.definition = definition();
  document.body.append(element);
  return element;
}

// The host's row cap: the `rows-cap` attribute and the `rowsCap` property, handed to the runtime.
describe("<datum-form> rows-cap", () => {
  it("leaves the runtime at 500 when unset", async () => {
    const element = mount();
    await until(() => element.runtime);
    expect(element.rowsCap).toBeUndefined();
    expect(element.runtime!.rowsCap()).toBe(500);
  });

  it("hands the attribute's number to the runtime, which refuses a row past it in a section and in a grid", async () => {
    const element = mount((el) => el.setAttribute("rows-cap", "2"));
    await until(() => element.runtime);
    expect(element.rowsCap).toBe(2);
    const runtime = element.runtime!;
    expect(runtime.rowsCap()).toBe(2);
    for (const collection of ["people", "lines"]) {
      runtime.addRow(collection);
      runtime.addRow(collection);
      expect(() => runtime.addRow(collection)).toThrow(`Collection ${collection} holds the most rows it may (2)`);
    }
  });

  it("rebuilds the runtime when the property changes, and goes back to 500 when it is cleared", async () => {
    const element = mount();
    await until(() => element.runtime);
    element.rowsCap = 3;
    await until(() => element.runtime?.rowsCap() === 3);
    element.rowsCap = undefined;
    await until(() => element.runtime?.rowsCap() === 500);
  });

  it("reports a value that is no whole number above 0 and keeps the cap it had", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const element = mount((el) => el.setAttribute("rows-cap", "4"));
    const errors: Array<{ code: string; message: string }> = [];
    element.addEventListener("datum-error", (event) => errors.push((event as CustomEvent).detail));
    await until(() => element.runtime);
    for (const bad of ["0", "-1", "2.5", "many", ""]) {
      element.setAttribute("rows-cap", bad);
    }
    for (const bad of [0, -1, 2.5, Number.NaN, "3" as unknown as number]) {
      element.rowsCap = bad;
    }
    expect(errors.map((error) => error.code)).toEqual(Array.from({ length: 10 }, () => "attribute.invalid"));
    expect(errors[0]!.message).toContain("rows-cap must be a whole number of rows above 0");
    expect(element.rowsCap).toBe(4);
    expect(element.runtime!.rowsCap()).toBe(4);
  });
});
