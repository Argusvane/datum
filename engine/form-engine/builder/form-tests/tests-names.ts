/**
 * A component's name as the Tests language reads it back as that component, for the builder's
 * own writers (a rename follow-up, Write a test, the Add step menu). The language reads two
 * kinds of names:
 *
 * - a value path (`set total = 5`, `expect total = 5`) is bare, and the words an `expect` line
 *   starts with come first: `expect page = 5` is a page check, `expect layout = 5` a PDF layout
 *   check and `expect path = 5` a journey path check, in any case
 *   (`core/form-tests/form-test-parse.ts`, `kernelFormTestParseExpect`). A field stored at one
 *   of those words is value-checked with its path in backticks (`` expect `page` = 5 ``), which
 *   the parser reads as a value check, so a list compares as the set it is, as any value check's does;
 * - a formula read (`expect total + 1 = 6`) is spelt as the formula grammar spells it
 *   (`feelName`: bare, else in backticks), except that this language reads a bare `TRUE`,
 *   `False` or `Null` as the literal in any case (`kernelFormTestFormulaText`), so those are
 *   backticked too; and a read that opens the line is backticked when it is one of the words
 *   an `expect` line starts with.
 *
 * The parser takes a backticked name as the name inside the ticks, whatever it spells.
 */
import { isBareFormulaName } from "../formula/feel-functions.js";

/** The words that, opening an `expect` line, start a statement of their own rather than a field's. */
const EXPECT_LEAD_WORDS: ReadonlySet<string> = new Set([
  "accepted",
  "refused",
  "no",
  "error",
  "message",
  "page",
  "path",
  "submitted",
  "rows",
  "layout"
]);

/** The words that, followed by `=`, make `expect <word> = …` another statement than a field's value check. */
const EXPECT_EQUALS_WORDS: ReadonlySet<string> = new Set(["page", "layout", "path"]);

function backticked(id: string): string {
  return "`" + id + "`";
}

/**
 * `id` as an `expect <formula>` reads it back as that component. `opensLine` says the read is the
 * first thing after `expect`, where the words an expectation starts with are taken as those.
 */
export function testsFormulaName(id: string, opensLine = false): string {
  const lower = id.toLowerCase();
  if (
    !isBareFormulaName(id) ||
    lower === "true" ||
    lower === "false" ||
    lower === "null" ||
    (opensLine && EXPECT_LEAD_WORDS.has(lower))
  ) {
    return backticked(id);
  }
  return id;
}

/** Whether `expect <path> = …` reads as another statement than a value check of `path`. */
export function testsValuePathIsWord(path: string): boolean {
  return EXPECT_EQUALS_WORDS.has(path.toLowerCase());
}

/**
 * `path` as a value check names it after `expect`: as written, in backticks where the language
 * would read `expect <path> =` as another statement.
 */
export function testsValueCheckPath(path: string): string {
  return testsValuePathIsWord(path) ? backticked(path) : path;
}

/** The start of a value check, `expect <path> =`, for a component stored at `path`. */
export function testsValueCheckHead(path: string): string {
  return `expect ${testsValueCheckPath(path)} =`;
}
