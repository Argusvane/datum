import { describe, expect, it } from "vitest";

import { typedNumberAnswer, typedNumberStandsFor } from "../../form-engine/render/live/fields.js";
import { readTypedNumber } from "../../form-engine/core/localization/typed-answers.js";

/*
 * Text typed in a number box is read as a decimal numeral in the form's locale. JavaScript's
 * radix literals ("0x10", "0b101", "0o17") are not numbers a person wrote: they read as no
 * number, and the typed text is kept as the answer for validation to name, never stored as 16,
 * 5 or 15. Ordinary decimals, signs, exponents and locale-grouped numbers still read.
 */

const RADIX_LITERALS: Array<[string, string]> = [
  ["0x10", "en"],
  ["0b101", "en"],
  ["0o17", "fr"],
  [" 0X1f ", "fr-CA"],
  ["-0x10", "en"],
  ["0B11", "de"]
];

describe("radix literals typed in a number box", () => {
  it.each(RADIX_LITERALS)("%j (%s) reads as no number", (text, locale) => {
    expect(readTypedNumber(text, locale)).toBeUndefined();
    expect(typedNumberAnswer(text, locale)).toBe(text);
  });

  it("do not stand for the number JavaScript would read them as", () => {
    expect(typedNumberStandsFor("0x10", "16", "en")).toBe(false);
    expect(typedNumberStandsFor("0b101", "5", "en")).toBe(false);
  });
});

describe("decimal numbers typed in a number box", () => {
  it.each([
    ["42", "en", 42],
    ["-3.5", "en", -3.5],
    ["+5", "en", 5],
    [" 5 ", "en", 5],
    [".5", "en", 0.5],
    ["1e5", "en", 100000],
    ["2.5E-3", "en", 0.0025],
    ["010", "en", 10],
    ["1,000", "en", 1000],
    ["1,234.5", "en", 1234.5],
    ["1.234,5", "de", 1234.5],
    ["1,5", "fr", 1.5]
  ] as Array<[string, string, number]>)("%j (%s) reads as %d", (text, locale, value) => {
    expect(readTypedNumber(text, locale)).toBe(value);
    expect(typedNumberAnswer(text, locale)).toBe(value);
  });
});
