/**
 * The answers never shown back in clear: wherever an answer is worded (print, Check answers, the
 * PDF's renditions and placeholders) a secret one shows {@link ANSWER_MASK} in its place. Read by
 * the component's type, and by its base engine type when the definition's `kinds` map gives one.
 */

/** The types whose answer is a secret. */
export const MASKED_ANSWER_TYPES: ReadonlySet<string> = new Set(["password"]);

/** What a given secret answer shows in its place. */
export const ANSWER_MASK = "••••••••";

/** Whether a component of `type` (with base type `base`, when known) holds a secret answer. */
export function isMaskedAnswerType(type: string, base?: string): boolean {
  return MASKED_ANSWER_TYPES.has(type) || (base !== undefined && MASKED_ANSWER_TYPES.has(base));
}
