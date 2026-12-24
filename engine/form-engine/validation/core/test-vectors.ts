import type { ValidationResult } from "../../core/schema/contracts.js";

export function stableErrorSignature(error: ValidationResult["errors"][number]): string {
  const sortedParams = error.parameters
    ? Object.keys(error.parameters)
        .sort()
        .map((key) => `${key}:${String(error.parameters?.[key])}`)
        .join(",")
    : "";

  // Convert structured errors into stable comparable signatures so vector
  // checks are order-independent and environment-independent.
  return [
    error.code,
    error.componentId ?? "",
    error.path ?? "",
    error.stage,
    error.source,
    error.severity ?? "error",
    sortedParams
  ].join("|");
}

export function normalizeErrors(errors: ValidationResult["errors"]): string[] {
  // Sorting signatures ensures deterministic equality checks even when
  // validators emit equivalent errors in different orders.
  return errors.map(stableErrorSignature).sort();
}
