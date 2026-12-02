/**
 * The registry's kinds of reference a test scenario holds: kept with the Tests chunk, which
 * collects them (`collect-tests.ts`), rather than in the registry every edit of the builder reads.
 */
import type { ReferenceKind } from "./reference-types.js";

export const TEST_REFERENCE_KINDS: readonly ReferenceKind[] = [
  /** A value path a scenario sets, clears or checks (`set items[0].qty = 2`). */
  { id: "test-path", document: "tests", reads: "path" },
  /** A collection a scenario adds a row to, removes one from or counts. */
  { id: "test-collection", document: "tests", reads: "path" },
  /** A row key `add row to items with qty = 2` names, relative to the new row. */
  { id: "test-row-key", document: "tests", reads: "row-key" },
  /** A read inside `expect <formula>`, which names a component by its whole id, backticked or bare. */
  { id: "test-formula-read", document: "tests", reads: "id" },
  /** The key of `pluck(<section>, "<key>")` inside `expect <formula>`. */
  { id: "test-pluck", document: "tests", reads: "row-key" },
  /** A journey page a scenario expects to be on, by page id. */
  { id: "test-page", document: "tests", reads: "page" },
  /** The journey a scenario runs (`given journey = main`). */
  { id: "test-journey", document: "tests", reads: "journey" },
  /** The language a scenario runs in (`given locale = "fr"`). */
  { id: "test-locale", document: "tests", reads: "locale" }
];
