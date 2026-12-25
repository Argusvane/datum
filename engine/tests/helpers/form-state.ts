import type { FormState } from "../../form-engine/core/state/form-state.js";

/** The state of a form holding these answers that nobody has touched, submitted or moved through. */
export function state(values: Record<string, unknown> = {}, locale = "en"): FormState {
  return {
    values,
    dirty: new Set(),
    validation: { valid: true },
    submission: { status: "idle", attempts: 0 },
    navigation: { mode: "normal", visitedSteps: new Set(), completedSteps: new Set() },
    locale
  };
}
