/**
 * Pure helpers of the `documents` and `remove_part` bodies, imported only by `agentpart-documents.ts`, so they land in its chunk
 * (`datum-builder-agentpart-documents-*.js`).
 *
 * A language's removal is stated here with the controller's own arithmetic
 * (`builder/controller/language-edits.ts`: `withLanguageRemoved`, `defaultAfterRemoval`), a
 * pure module small enough to ship with the documents body, so the tool says what the
 * controller's `localizationActions.removeLocale` will leave.
 *
 * Nothing here runs at import time, keeps state or touches the DOM.
 */
import { defaultAfterRemoval, withLanguageRemoved } from "../../builder/controller/language-edits.js";
export { stableJsonOrEmpty as canonicalJson } from "../../core/util/values.js";

/**
 * `work`'s value, or `undefined` when `ms` pass first (the caller words its own timeout). A
 * rejection passes through. The timer goes when either settles.
 */
export function within<T>(work: Promise<T>, ms: number): Promise<{ value: T } | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve({ value });
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/**
 * The localization without `code`: the language leaves the list, and a default that goes follows to
 * the first language left (or goes when none is left). The controller's own arithmetic, so the
 * tool states what the removal will leave.
 */
export const localizationWithout = withLanguageRemoved;

/** The language the form starts in once `code` is removed: undefined when the default does not change, or none is left. */
export const defaultAfterRemoving = defaultAfterRemoval;
