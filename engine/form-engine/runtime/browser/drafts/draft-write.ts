/**
 * The draft a runtime saves: the answers, locale and navigation of a state snapshot, the
 * journey's own block, and the versions the draft was saved under, which a later restore checks
 * against its own. And the summary of it that `saveDraft` hands back.
 */
import type { FormState } from "../../../core/state/form-state.js";
import type { FormDraft, FormDraftJourney, FormDraftSummary } from "../../../persistence/core/draft-store.js";
import type { RuntimeVersionContext } from "../form-runtime-types.js";

/** The draft of `state`, saved as `id` at `updatedAt`. */
export function draftOf(input: {
  id: string;
  formId: string;
  versionContext: RuntimeVersionContext;
  state: FormState;
  journey: FormDraftJourney | undefined;
  updatedAt: number;
}): FormDraft {
  const { state, journey, versionContext } = input;
  return {
    id: input.id,
    formId: input.formId,
    formVersion: versionContext.formVersion,
    runtime: {
      schemaVersion: versionContext.schemaVersion,
      rendererVersion: versionContext.rendererVersion
    },
    locale: state.locale,
    values: { ...state.values },
    state: {
      mode: state.navigation.mode,
      ...(state.navigation.currentStepId !== undefined ? { currentStep: state.navigation.currentStepId } : {}),
      touched: [...state.touched],
      dirty: [...state.dirty],
      visitedSteps: [...state.navigation.visitedSteps],
      completedSteps: [...state.navigation.completedSteps],
      ...(journey ? { journey } : {})
    },
    updatedAt: input.updatedAt
  };
}

/** What `saveDraft` reports of a draft it saved. */
export function draftSummaryOf(draft: FormDraft): FormDraftSummary {
  return {
    id: draft.id,
    formId: draft.formId,
    formVersion: draft.formVersion,
    locale: draft.locale,
    updatedAt: draft.updatedAt
  };
}
