import { DraftError, type FormDraft } from "./draft-store.js";

export interface DraftCompatibilityResult {
  compatible: boolean;
  issues: string[];
}

/** Checks a draft against the runtime it is being restored into: its schema version must be the runtime's. */
export function evaluateDraftCompatibility(
  draft: FormDraft,
  runtime: { schemaVersion: string }
): DraftCompatibilityResult {
  const issues: string[] = [];

  if (draft.runtime.schemaVersion !== runtime.schemaVersion) {
    issues.push(
      `draft schema version ${draft.runtime.schemaVersion} is incompatible with runtime schema ${runtime.schemaVersion}`
    );
  }

  return { compatible: issues.length === 0, issues };
}

export function assertDraftCompatible(draft: FormDraft, runtime: { schemaVersion: string }): void {
  const result = evaluateDraftCompatibility(draft, runtime);
  if (!result.compatible) {
    throw new DraftError("draft.incompatible", `Draft is incompatible: ${result.issues.join("; ")}`);
  }
}
