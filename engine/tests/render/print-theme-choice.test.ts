import { afterEach, describe, expect, it, vi } from "vitest";

import { basicPrintTheme, datumPrintTheme, resolvePrintTheme } from "../../form-engine/render/print/index.js";
import type { PrintThemeChoice } from "../../form-engine/render/print/index.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("resolvePrintTheme", () => {
  it('answers the basic theme when nothing or "basic" is chosen', () => {
    expect(resolvePrintTheme(undefined)).toBe(basicPrintTheme);
    expect(resolvePrintTheme("basic")).toBe(basicPrintTheme);
  });

  it("answers Datum's own theme by name, and a theme object as it is", () => {
    expect(resolvePrintTheme("datum")).toBe(datumPrintTheme);
    const own = { ...basicPrintTheme, id: "own" };
    expect(resolvePrintTheme(own)).toBe(own);
  });

  it("prints with the basic theme, and says so, for a name it does not know", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(resolvePrintTheme("gcds" as PrintThemeChoice)).toBe(basicPrintTheme);
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]?.[0])).toContain("gcds");
  });
});
