import { describe, expect, it } from "vitest";

import { formatPrintDate, formatPrintNumber } from "../../form-engine/render/print/index.js";
import { signGapOf } from "../../form-engine/render/print/field-answer.js";

/*
 * The print keeps its Intl formatters by locale and options. A formatter kept for one locale or one
 * set of options is never the one another call is worded with: each call words its answer as a
 * formatter built for it alone would, whatever was formatted before it.
 */

const fresh = {
  date: (value: string, locale: string, gregorian = false): string =>
    new Intl.DateTimeFormat(locale.replace(/_/g, "-"), {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
      ...(gregorian ? { calendar: "gregory" } : {})
    }).format(new Date(`${value}T00:00:00Z`)),
  // A decimal string is formatted exactly, as the print formats it.
  number: (value: string, locale: string, digits: number): string =>
    new Intl.NumberFormat(locale.replace(/_/g, "-"), {
      useGrouping: false,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    }).format(value as unknown as number)
};

describe("the print's kept formatters", () => {
  it("word each date in its own locale and calendar, however the calls interleave", () => {
    const calls: Array<[string, boolean]> = [
      ["en", false],
      ["fr", false],
      ["fa", false],
      ["fa", true],
      ["en", false],
      ["pt_BR", false],
      ["fa", false],
      ["fr", true]
    ];
    for (const [locale, gregorian] of calls) {
      expect(formatPrintDate("2026-03-15", locale, gregorian)).toBe(fresh.date("2026-03-15", locale, gregorian));
    }
    expect(formatPrintDate("2026-03-15", "fa", true)).not.toBe(formatPrintDate("2026-03-15", "fa"));
  });

  it("write each number at its own precision and in its own locale", () => {
    const calls: Array<[string, string, number]> = [
      ["1250.5", "fr", 1],
      ["1250.50", "fr", 2],
      ["1250.5", "en", 1],
      ["-3", "ar_EG", 0],
      ["1250.5", "fr", 1],
      ["0.125", "de", 3]
    ];
    for (const [value, locale, digits] of calls) {
      expect(formatPrintNumber(value, locale)).toBe(fresh.number(value, locale, digits));
    }
    expect(formatPrintNumber("1250.5", "fr")).toBe("1250,5");
    expect(formatPrintNumber("1250.50", "fr")).toBe("1250,50");
  });

  it("read each locale's sign gap from its own currency format", () => {
    expect(signGapOf("en")).toBe("");
    expect(signGapOf("fr")).not.toBe("");
    expect(signGapOf("en")).toBe("");
  });

  it("keep answering past the number of formatters kept, and leave a locale Intl refuses as stored", () => {
    const locales = ["en", "fr", "de", "es", "it", "nl", "pt", "sv", "pl", "ja", "fa", "ar"];
    for (let digits = 0; digits <= 20; digits += 1) {
      const value = digits === 0 ? "7" : `7.${"1".repeat(digits)}`;
      for (const locale of locales) {
        expect(formatPrintNumber(value, locale)).toBe(fresh.number(value, locale, digits));
      }
    }
    expect(formatPrintNumber("1.5", "not a locale!")).toBe("1.5");
    expect(formatPrintNumber("1.5", "not a locale!")).toBe("1.5");
    expect(formatPrintDate("2026-03-15", "not a locale!")).toBe("2026-03-15");
  });
});
