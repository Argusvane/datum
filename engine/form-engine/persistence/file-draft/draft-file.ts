import { stableJson } from "../../core/util/values.js";
import { readDraftJourney, type FormDraft } from "../core/draft-store.js";

export function serializeDraftFile(draft: FormDraft): string {
  // Keys sorted by code unit, at every level, so the same draft writes the same bytes on every
  // machine (collation, `localeCompare`'s order, differs between engines and ICU versions).
  // Reading a file back never depends on its key order.
  return stableJson(draft);
}

export function parseDraftFile(payload: string): FormDraft {
  const parsed = JSON.parse(payload) as Partial<FormDraft> | null;

  if (parsed === null || typeof parsed !== "object") {
    throw new Error("Invalid draft file: not a JSON object.");
  }

  if (!parsed.id || !parsed.formId || !parsed.formVersion) {
    throw new Error("Invalid draft file: missing required identifiers.");
  }

  if (!parsed.runtime?.schemaVersion || !parsed.runtime.rendererVersion) {
    throw new Error("Invalid draft file: missing runtime version context.");
  }

  if (!parsed.locale || !parsed.values || !parsed.state) {
    throw new Error("Invalid draft file: missing locale, values, or state.");
  }

  const state = parsed.state as FormDraft["state"];
  if (state.journey !== undefined) {
    const journey = readDraftJourney(state.journey);
    if (journey) {
      state.journey = journey;
    } else {
      delete state.journey;
    }
  }

  return parsed as FormDraft;
}
