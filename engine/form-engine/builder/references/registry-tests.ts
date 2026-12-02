/**
 * The registry's kinds of reference a test scenario holds, collected by `collect-tests.ts`; the
 * registry looks them up with its own (`referenceKind`), as a delete reads a scenario.
 */
import type { ReferenceKind } from "./reference-types.js";

/**
 * The tests' kinds, each (kept out of the list itself, which ships wherever the builder's
 * modules do):
 *
 * - `test-path`: a value path a scenario sets, clears or checks (`set items[0].qty = 2`).
 * - `test-collection`: a collection a scenario adds a row to, removes one from or counts.
 * - `test-row-key`: a row key `add row to items with qty = 2` names, relative to the new row.
 * - `test-formula-read`: a read inside `expect <formula>`, which names a component by its whole
 *   id, backticked or bare.
 * - `test-pluck`: the key of `pluck(<section>, "<key>")` inside `expect <formula>`.
 * - `test-page`: a journey page a scenario expects to be on, by page id.
 * - `test-journey`: the journey a scenario runs (`given journey = main`).
 * - `test-locale`: the language a scenario runs in (`given locale = "fr"`).
 */
export const TEST_REFERENCE_KINDS: readonly ReferenceKind[] = [
  { id: "test-path", document: "tests", reads: "path" },
  { id: "test-collection", document: "tests", reads: "path" },
  { id: "test-row-key", document: "tests", reads: "row-key" },
  { id: "test-formula-read", document: "tests", reads: "id" },
  { id: "test-pluck", document: "tests", reads: "row-key" },
  { id: "test-page", document: "tests", reads: "page" },
  { id: "test-journey", document: "tests", reads: "journey" },
  { id: "test-locale", document: "tests", reads: "locale" }
];
