// The cases the release gate `runtime-kernel-parity` runs: each filled through the browser's
// runtime, posted through `submit()` and judged by the kernel, the two agreeing on every one; and
// the comparison itself, which names a case where they do not.
import { describe, expect, it } from "vitest";

import {
  runRuntimeKernelParity,
  runtimeKernelCases
} from "../../form-engine/validation/parity/runtime-kernel-parity.js";

describe("the browser's runtime and the kernel over the gate's cases", () => {
  it("agree on every case", async () => {
    expect((await runRuntimeKernelParity(runtimeKernelCases)).mismatches).toEqual([]);
    expect(runtimeKernelCases.length).toBeGreaterThanOrEqual(16);
  });

  it("names a case whose errors differ, and one the browser refuses that the program accepts", async () => {
    const lenient = await runRuntimeKernelParity(runtimeKernelCases, {
      judge: () => ({ errors: [], values: {} })
    });
    const names = lenient.mismatches.map((mismatch) => mismatch.name);
    expect(names).toContain("a field's own limits and a required answer");
    expect(names).toContain("a calculation cycle through a row's hidden cell");
    expect(names).toContain("a calculation cycle between a total and the column it totals");
    expect(names).toContain("a calculation cycle through a column a worked-out key may name");
    expect(names).toContain("a default that feeds itself through a calculation");
    expect(lenient.mismatches.find((mismatch) => mismatch.name === "rows past a grid's maximum")?.browser).toEqual([
      "lines:rows.max:lines"
    ]);
  });

  it("names a case where the program stores something other than what was posted", async () => {
    const [accepted] = runtimeKernelCases.filter(
      (one) => one.name === "a row calculation reading a cell hidden in its own row"
    );
    const altered = await runRuntimeKernelParity(accepted ? [accepted] : [], {
      judge: () => ({ errors: [], values: { "items[0].show": false, "items[0].total": 500 } })
    });
    expect(altered.mismatches.map((mismatch) => mismatch.reason.slice(0, 18))).toEqual(["the program stores"]);
  });
});
