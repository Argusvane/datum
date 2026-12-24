import { FORM_TOKENS, type FormTokenSpec } from "../../form-engine/render/live/datum/tokens.js";

const BY_NAME: ReadonlyMap<string, FormTokenSpec> = new Map(FORM_TOKENS.map((spec) => [spec.name, spec]));

/** The manifest entry for a token, by its name with or without the dashes; `undefined` for one the engine does not read. */
export function formTokenSpec(name: string): FormTokenSpec | undefined {
  return BY_NAME.get(name.replace(/^--/, ""));
}
