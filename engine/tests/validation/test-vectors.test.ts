import { describe, expect, it } from "vitest";

import type { ValidationResult } from "../../form-engine/core/schema/contracts.js";
import { normalizeErrors, stableErrorSignature } from "../../form-engine/validation/core/test-vectors.js";

type StageError = ValidationResult["errors"][number];

const required: StageError = {
  code: "validation.required",
  componentId: "firstName",
  stage: "field",
  source: "client"
};
const form: StageError = { code: "form.invalid", stage: "form", source: "client" };

describe("deterministic validation vectors", () => {
  it("gives the same signatures whatever order the errors come in", () => {
    expect(normalizeErrors([required, form])).toEqual(normalizeErrors([form, required]));
  });

  it("tells errors apart by code, component, severity and parameters", () => {
    const signature = stableErrorSignature(required);
    expect(stableErrorSignature({ ...required, severity: "error" })).toBe(signature);
    expect(stableErrorSignature({ ...required, componentId: "email" })).not.toBe(signature);
    expect(stableErrorSignature({ ...required, severity: "warning" })).not.toBe(signature);
    expect(stableErrorSignature({ ...required, parameters: { min: 1 } })).not.toBe(signature);
    expect(stableErrorSignature({ ...required, parameters: { min: 1, max: 2 } })).toBe(
      stableErrorSignature({ ...required, parameters: { max: 2, min: 1 } })
    );
  });
});
