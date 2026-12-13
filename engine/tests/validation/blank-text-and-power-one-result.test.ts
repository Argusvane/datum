// Two readings both validators must share to the last character and digit:
// - a text of white space and characters that draw nothing is no answer to a required field;
// - `power()` comes to one result whatever engine works it out.
import { describe, expect, it } from "vitest";

import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { kernelIsBlankText, kernelIsEmptyValue } from "../../form-engine/core/schema/answer-kinds.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { kernelNumberCall } from "../../form-engine/core/rules/evaluator/functions-number.js";
import { createFieldConstraintsStage, isEmptyValue } from "../../form-engine/validation/core/field-constraints.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

const INVISIBLE = ["​", "‌", "‍", "⁠", "﻿", "­", "᠎", "‎", "‮", "⁦", "ㅤ", "⠀", " ​\t⁠ ", " ​"];

describe("a text that draws nothing", () => {
  it("is blank, and empty to both sides' reading of an answer", () => {
    for (const text of INVISIBLE) {
      expect(kernelIsBlankText(text), JSON.stringify(text)).toBe(true);
      expect(kernelIsEmptyValue(text, "text"), JSON.stringify(text)).toBe(true);
      expect(isEmptyValue(text, "text"), JSON.stringify(text)).toBe(true);
    }
  });

  it("is not blank once it holds a character a person can see, which keeps its joiners", () => {
    for (const text of ["a", "​a", "می‌خواهم", "👨‍👩‍👧", "0", "."]) {
      expect(kernelIsBlankText(text), JSON.stringify(text)).toBe(false);
      expect(isEmptyValue(text, "text"), JSON.stringify(text)).toBe(false);
    }
  });

  it("does not answer a required field, in the browser's stage or the kernel", () => {
    const root = {
      id: "root",
      type: "form",
      configuration: {},
      children: { content: [{ id: "name", type: "text", configuration: { label: "Name", required: true } }] }
    } as unknown as ComponentNode;
    const stage = createFieldConstraintsStage(root);
    for (const text of ["​", "⁠‍", " ﻿ "]) {
      const browser = stage.validate({ formId: "f", values: { name: text }, locale: "en" });
      expect(
        (browser as { errors: Array<{ code: string }> }).errors.map((error) => error.code),
        JSON.stringify(text)
      ).toEqual(["required"]);
      const server = runKernel(
        { formId: "f", values: { name: text }, locale: "en", form: root },
        [],
        undefined,
        formulaFunctionSignatures()
      );
      expect(
        server.errors.map((error) => error.code),
        JSON.stringify(text)
      ).toEqual(["required"]);
    }
    const seen = stage.validate({ formId: "f", values: { name: "​x" }, locale: "en" });
    expect((seen as { errors: unknown[] }).errors).toEqual([]);
  });
});

describe("power()", () => {
  const power = (a: number, b: number): unknown => kernelNumberCall("power", [a, b]);

  it("multiplies a whole exponent out, so whole results are exact", () => {
    expect(power(2, 10)).toBe(1024);
    expect(power(2, 52)).toBe(4503599627370496);
    expect(power(3, 33)).toBe(5559060566555523);
    expect(power(-2, 3)).toBe(-8);
    expect(power(7, 0)).toBe(1);
    expect(power(0, 0)).toBe(1);
    expect(power(2, -2)).toBe(0.25);
    expect(power(10, -3)).toBe(0.001);
  });

  it("keeps a result that is not whole to 15 significant digits", () => {
    for (const [a, b] of [
      [1.05, 30],
      [1.0001, 365],
      [2, 0.5],
      [10, 0.1],
      [9.99, -7],
      [1.1, 1.1]
    ] as const) {
      const result = power(a, b) as number;
      expect(result, `power(${a}, ${b})`).toBe(Number(result.toPrecision(15)));
      expect(Math.abs(result - Math.pow(a, b)) / Math.pow(a, b), `power(${a}, ${b})`).toBeLessThan(1e-13);
    }
    expect(power(1.05, 2)).toBe(1.1025);
  });

  it("comes to nothing where there is no finite result", () => {
    expect(power(0, -1)).toBeUndefined();
    expect(power(10, 400)).toBeUndefined();
    expect(power(-8, 0.5)).toBeUndefined();
    expect(power(2, 5000)).toBeUndefined();
  });
});
