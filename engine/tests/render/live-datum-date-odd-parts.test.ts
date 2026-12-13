// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { definitionOf, runtimeOf, settled, unmountAll, wrapper } from "../live-chrome-harness.js";
import { mountDatum } from "../live-datum-kit.js";

/*
 * Odd parts typed into Datum's three date boxes: a real date is stored as an ISO date (a short
 * month or day padded, a month name read), and anything else (a day the month does not have, a
 * year of more than four digits or with a sign, year zero, a padded month, other digits, a
 * fraction, a negative, a hex literal) is kept as typed and refused by the field-constraints
 * check (`date`), never read as some other date.
 */

afterEach(unmountAll);

const typeIn = (element: HTMLInputElement, value: string): void => {
  element.value = value;
  element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  element.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
};

async function typedDate(year: string, month: string, day: string): Promise<{ stored: unknown; codes: string[] }> {
  const definition = definitionOf([{ id: "born", type: "date", configuration: { label: "Born" } }]);
  const runtime = runtimeOf(definition);
  const m = await mountDatum(definition, { runtime });
  const part = (name: string) =>
    wrapper(m.root, "born").querySelector(`[data-value-part="${name}"]`) as HTMLInputElement;
  typeIn(part("day"), day);
  typeIn(part("month"), month);
  typeIn(part("year"), year);
  await settled(m.form);
  const errors = await runtime.validate();
  return { stored: runtime.state().values["born"], codes: errors.map((error) => error.code) };
}

describe("parts typed into Datum's date boxes", () => {
  it.each([
    ["2024", "02", "29", "2024-02-29"],
    ["2024", "1", "5", "2024-01-05"],
    ["2024", "Feb", "3", "2024-02-03"]
  ])("%s / %s / %s is stored as %s and accepted", async (year, month, day, iso) => {
    expect(await typedDate(year, month, day)).toEqual({ stored: iso, codes: [] });
  });

  it.each([
    ["2023", "02", "29", "2023-02-29"],
    ["20245", "01", "01", "20245-01-01"],
    ["+2024", "01", "01", "+2024-01-01"],
    ["0000", "01", "01", "0000-01-01"],
    ["2024", "001", "05", "2024-001-05"],
    ["２０２４", "01", "01", "２０２４-01-01"],
    ["2024", "01", "1.5", "2024-01-1.5"],
    ["2024", "01", "-1", "2024-01--1"],
    ["2024", "01", "0x1", "2024-01-0x1"]
  ])("%s / %s / %s is kept as typed (%s) and refused", async (year, month, day, typed) => {
    expect(await typedDate(year, month, day)).toEqual({ stored: typed, codes: ["date"] });
  });
});
