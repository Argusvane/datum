/**
 * Following a component's rename into the form's tests. A test
 * names fields by their value path (`total`, `items[0].qty`), and a rename of a component's id
 * moves the segment that names it; the shell calls {@link renameInTests} after a controller
 * `change` carrying `renamed`, and stores what it returns in the rename's own step of the
 * history (`BuilderController.followRename`), so one Undo takes the id and the tests back.
 *
 * The rewriting is the parser's, never a text search: each source is parsed alone and the
 * references it records (`FormTestRef`, with their spans) say where a name sits, so a `"total"`
 * inside a string, a comment, or a page called `total` is never touched. A source that does not
 * parse is left as it is (its references are not trustworthy), and the other entries still change.
 *
 * The segment rules, from the value-path grammar (`core/tree/data-scope.ts`: a path is the
 * segments of the data containers around a field, then the field's own, and a repeating
 * section's rows add `[n]` after the collection's segment):
 * - a `path` ref (`set`, `clear`, every `expect` but a formula's), a `collection` ref (`add row to items`, `remove row 0 of items`, `rows of items`) and a
 *   `rowKey` ref (the `qty` of `add row to items with qty = 2`, relative to the new row) are
 *   dotted segments, each optionally followed by `[n]` indices;
 * - a segment equal to the old id becomes the new one, wherever it sits in the path: the lead
 *   (`items` in `items[0].qty`), a data container's (`applicant` in `applicant.email`) or the
 *   field's own (`qty` after `[0].`). Component ids are unique across a form, so a segment that
 *   spells the old id names that component; the one exception is a data key that
 *   happens to spell it, which the author finds with the next run;
 * - the digits inside `[ ]` are positions, never names, and a `host` ref (`host.role`) is the
 *   host's key, a `page`, `journey`, `layout` or `code` ref is another namespace: none of them
 *   follow a component's rename (a page or journey id is followed by its own call, below);
 * - a read inside `expect <formula>` is no value path: a formula reads a component by its id, as
 *   rules do, and the judge finds it among the snapshot's ids (`core/form-tests/form-test-run.ts`).
 *   It follows a rename only when it is the whole old id, also for a component whose data key
 *   keeps its value path (`formulaReadsOnly`), and never follows a move of the data;
 * - a formula read keeps the backticks round it: the parser's span is the name inside them, and
 *   a backticked name that is the whole old id is replaced whole, spaces and dots included;
 * - the key of `pluck(items, "amount")` inside `expect <formula>` is a row key of the section
 *   the call names, not a read: it follows the row key's move (`pluckKeys`, worked out from the
 *   form by `pluckKeyMovesOf`), as the form's own rules follow it;
 * - the new id is written so the language reads it back as that component (`tests-names.ts`): a
 *   bare formula read is backticked where the id would read as something else (`True`, `and`,
 *   `page` opening the line), and a value check `expect <path> =` whose path becomes `page`,
 *   `layout` or `path` has it in backticks, since `expect page = 5` is a page check (and loses
 *   them when it stops being one of those words).
 * Edits are applied back to front per source, so one rewrite never moves the next one's span.
 *
 * The names a source holds, with their spans, are the reference index's (`collectTestReferences`):
 * this module says how each kind of name follows a rename or a move of the data.
 *
 * Pages and journeys: the journeys mode announces a page node's rename (a page id is
 * the journey's own node id) and the shell calls {@link renameInTests} with
 * `kind: "page"`; `kind: "journey"` follows a journey id the same way. These ids are whole
 * bare tokens in the language, never dotted paths, so a rename replaces a ref only when its
 * whole text equals the old id: a field that happens to share the page's id stays (a page id
 * is no value path), and a `page` rename never reaches a `set` line. The one `page` ref that
 * is not a page is the exit of `expect path ends at stop`: the parser records it as a page
 * ref because it reads an id, but an exit is the journey's own and is renamed (if ever) by
 * the exit's own designer, so it is skipped by the line of its step. Layout ids never change
 * (the designer renames the label), so there is no `"layout"` kind.
 */
import type { FormulaFunctionSignature } from "../../core/expressions/formula-types.js";
import { kernelFormTestIsId } from "../../core/form-tests/form-test-parse.js";
import { readFormTests } from "../../core/form-tests/form-test-read.js";
import type { FormTestConfiguration } from "../../core/form-tests/form-test-types.js";
import {
  moveValuePath,
  pluckCallEdit,
  rowKeyMoveOf,
  type PluckCall,
  type PluckKeyMove,
  type ValuePathMove
} from "../formula/rename.js";
import { collectTestReferences } from "../references/collect-tests.js";
import type { Reference } from "../references/reference-types.js";
import { testsFormulaName, testsValuePathIsWord } from "./tests-names.js";

/** Characters of one path segment, as the language reads them. */
function isSegmentChar(ch: string): boolean {
  return /[A-Za-z0-9_-]/.test(ch);
}

/**
 * `text` with every segment equal to `from` replaced by `to`, or `undefined` when none was.
 * Bracketed positions (`[0]`) are skipped whole.
 */
function renameSegments(text: string, from: string, to: string): string | undefined {
  if (text === from) {
    return to;
  }
  let out = "";
  let changed = false;
  let i = 0;
  while (i < text.length) {
    const ch = text.charAt(i);
    if (ch === "[") {
      const close = text.indexOf("]", i);
      const end = close < 0 ? text.length : close + 1;
      out += text.slice(i, end);
      i = end;
    } else if (isSegmentChar(ch)) {
      let j = i + 1;
      while (j < text.length && isSegmentChar(text.charAt(j))) {
        j += 1;
      }
      const segment = text.slice(i, j);
      if (segment === from) {
        out += to;
        changed = true;
      } else {
        out += segment;
      }
      i = j;
    } else {
      out += ch;
      i += 1;
    }
  }
  return changed ? out : undefined;
}

/** What a rename follows: a component's value path, a journey page's id, or a journey's id. */
export type TestsRenameKind = "path" | "page" | "journey";

/**
 * The edit writing `next` as the path of a value check at `start..end` of `source`: in backticks
 * exactly when it is a word the line would read as another check (`expect page = 5` is the page
 * check), so a path that becomes one gains them and one that stops being one drops them; the
 * span covers the backticks the path already has.
 */
function valueCheckPathEdit(
  source: string,
  start: number,
  end: number,
  next: string
): { start: number; end: number; text: string } {
  const ticked = source.charAt(start - 1) === "`" && source.charAt(end) === "`";
  return {
    start: ticked ? start - 1 : start,
    end: ticked ? end + 1 : end,
    text: testsValuePathIsWord(next) ? "`" + next + "`" : next
  };
}

/**
 * The new id for a formula read at `start..end` of `source`: as written inside the backticks a
 * read already has, else spelt so the line reads it back as that component, the first thing after
 * `expect` included.
 */
function formulaReadText(source: string, start: number, end: number, to: string): string {
  if (source.charAt(start - 1) === "`" && source.charAt(end) === "`") {
    return to;
  }
  const lineStart = source.lastIndexOf("\n", start - 1) + 1;
  return testsFormulaName(to, /^\s*expect\s+$/i.test(source.slice(lineStart, start)));
}

/** What a rename may change beside `kind`: for a page, the journey it is a page of. */
export interface TestsRenameOptions {
  kind?: TestsRenameKind;
  /**
   * For `kind: "path"`: the renamed component keeps its value path (its data key names it), so
   * only the reads inside `expect <formula>`, which name it by id, follow; every value path stays.
   */
  formulaReadsOnly?: boolean;
  /**
   * For `kind: "path"`: the row keys the rename moved (`pluckKeyMovesOf`), which a
   * `pluck(<section>, "<key>")` inside `expect <formula>` follows.
   */
  pluckKeys?: readonly PluckKeyMove[];
  /**
   * For `kind: "page"`: the journey whose page was renamed. Page ids are per journey (two
   * journeys may each have a `details` page), so only the scenarios that run this journey
   * follow it: their `given journey`, else `defaultJourneyId`. Absent, every scenario
   * follows.
   */
  journeyId?: string;
  /** The journey a scenario with no `given journey` runs (the definition's default, else its first); absent, such a scenario follows. */
  defaultJourneyId?: string;
}

/** Whether a `page` rename in `journeyId` reaches the scenario a reference is in: it runs that journey, as coverage reads it (`coversRule`). */
function runsJourney(reference: Reference, options: TestsRenameOptions): boolean {
  if (options.journeyId === undefined) {
    return true;
  }
  const used = reference.site.scenario?.journey ?? options.defaultJourneyId;
  return used === undefined || used === options.journeyId;
}

/** The `pluck` call a `test-pluck` reference is, in its source. */
function pluckCallOf(source: string, reference: Reference): PluckCall {
  const { start, end } = reference.site.span!;
  const target = reference.target as { key: string; collection: string };
  return { section: target.collection, key: target.key, start, end, quote: source.charAt(start) };
}

type Edit = { start: number; end: number; text: string };

/** `source` with `edits` applied back to front, or `undefined` when there are none. */
function applied(source: string, edits: ReadonlyMap<number, Edit>): string | undefined {
  if (edits.size === 0) {
    return undefined;
  }
  let result = source;
  for (const edit of [...edits.values()].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

/** The references of `tests` by the scenario entry they are in. */
function referencesByEntry(
  tests: FormTestConfiguration,
  signatures: readonly FormulaFunctionSignature[]
): Map<number, Reference[]> {
  const out = new Map<number, Reference[]>();
  for (const reference of collectTestReferences(tests, signatures)) {
    const index = reference.site.scenario!.index;
    out.set(index, [...(out.get(index) ?? []), reference]);
  }
  return out;
}

/** One source with the old id renamed, or `undefined` when it does not parse or names nothing to change. */
function renameInSource(
  source: string,
  references: readonly Reference[],
  from: string,
  to: string,
  kind: TestsRenameKind,
  options: TestsRenameOptions
): string | undefined {
  const edits = new Map<number, Edit>();
  for (const reference of references) {
    // The source's own slice, not the parser's text: it is what the span covers.
    let { start, end } = reference.site.span!;
    const current = source.slice(start, end);
    let next: string | undefined;
    if (kind === "path") {
      if (reference.kind === "test-formula-read") {
        // A formula reads the component by its whole id, whatever value path it stores at.
        next = current === from ? formulaReadText(source, start, end, to) : undefined;
      } else if (reference.kind === "test-pluck") {
        const edit =
          options.pluckKeys === undefined
            ? undefined
            : pluckCallEdit(pluckCallOf(source, reference), options.pluckKeys);
        if (edit !== undefined) {
          edits.set(edit.start, edit);
        }
        continue;
      } else if (
        reference.kind !== "test-path" &&
        reference.kind !== "test-collection" &&
        reference.kind !== "test-row-key"
      ) {
        continue;
      } else if (options.formulaReadsOnly === true) {
        continue;
      } else {
        next = renameSegments(current, from, to);
        if (next !== undefined && reference.kind === "test-path" && reference.site.statement === "expectValue") {
          ({ start, end, text: next } = valueCheckPathEdit(source, start, end, next));
        }
      }
    } else {
      // Whole-token match: these ids carry no segments. A new id the language could not read
      // back as one token would break the source, so such a rename leaves the tests alone.
      if (
        reference.kind !== `test-${kind}` ||
        (kind === "page" && !runsJourney(reference, options)) ||
        current !== from ||
        !kernelFormTestIsId(to)
      ) {
        continue;
      }
      next = to;
    }
    if (next !== undefined && next !== source.slice(start, end)) {
      edits.set(start, { start, end, text: next });
    }
  }
  return applied(source, edits);
}

/**
 * The `tests` block with `from` renamed `to` in every scenario, or `undefined` when no entry
 * changed (so the shell stores nothing and spends no undo step). `options.kind` says what
 * `from` names: a component (`"path"`, the default), a
 * journey page (`"page"`, scoped to `options.journeyId` when given) or a journey (`"journey"`).
 */
export function renameInTests(
  tests: FormTestConfiguration | undefined,
  from: string,
  to: string,
  signatures: readonly FormulaFunctionSignature[],
  options: TestsRenameOptions = {}
): FormTestConfiguration | undefined {
  const kind = options.kind ?? "path";
  if (tests === undefined || from === "" || to === "" || from === to) {
    return undefined;
  }
  const byEntry = referencesByEntry(tests, signatures);
  // The entries as the definition's reader keeps them: a stored entry the reader would drop
  // (no id, a repeated id) is not the panel's, so it is not carried into the rewritten block.
  let changed = false as boolean;
  const scenarios = readFormTests({ tests }).map((entry, index) => {
    const source = renameInSource(entry.source, byEntry.get(index) ?? [], from, to, kind, options);
    if (source === undefined) {
      return entry;
    }
    changed = true;
    return { ...entry, source };
  });
  return changed ? { ...tests, scenarios } : undefined;
}

/**
 * The `tests` block with every value path that reads data moved by `moves` (a data key or a
 * container's key changed: `applicant.email` to `contact.email`, `items[].sku` to
 * `items[].code`) following the move, or `undefined` when no entry changed. A read inside
 * `expect <formula>` names a component by id, which a move of the data leaves as it was, so it
 * stays. Any other `path` or `collection` ref follows by the move of the data (`moveValuePath`: an entry index in
 * the ref stands for `[]` and is kept), except into rows it names no entry of (`rate` to
 * `items[].rate`), where it stays as written; a `rowKey` ref (the `sku` of `add row to items with
 * sku = 1`) follows when its statement's collection, as written, is the one whose row key moved
 * (the grid's own key may have moved in the same edit, `items` to `lines`), and so does the key
 * of a `pluck(<section>, "<key>")` inside `expect <formula>` (`pluckKeys`, the same moves read
 * against the form by `pluckKeyMovesOf`). A source
 * that does not parse is left as it is, as {@link renameInTests} leaves one.
 */
export function moveValuePathsInTests(
  tests: FormTestConfiguration | undefined,
  moves: readonly ValuePathMove[],
  signatures: readonly FormulaFunctionSignature[],
  pluckKeys: readonly PluckKeyMove[] = []
): FormTestConfiguration | undefined {
  const real = moves.filter((move) => move.from !== "" && move.from !== move.to);
  if (tests === undefined || real.length === 0) {
    return undefined;
  }
  const byEntry = referencesByEntry(tests, signatures);
  let changed = false as boolean;
  const scenarios = readFormTests({ tests }).map((entry, index) => {
    const source = moveInSource(entry.source, byEntry.get(index) ?? [], real, pluckKeys);
    if (source === undefined) {
      return entry;
    }
    changed = true;
    return { ...entry, source };
  });
  return changed ? { ...tests, scenarios } : undefined;
}

/** One source with `moves` followed, or `undefined` when it does not parse or reads none of them. */
function moveInSource(
  source: string,
  references: readonly Reference[],
  moves: readonly ValuePathMove[],
  pluckKeys: readonly PluckKeyMove[]
): string | undefined {
  const keyMoves = moves.map(rowKeyMoveOf).filter((move): move is NonNullable<typeof move> => move !== undefined);
  const edits = new Map<number, Edit>();
  for (const reference of references) {
    const { start, end } = reference.site.span!;
    const current = source.slice(start, end);
    let next: string;
    switch (reference.kind) {
      case "test-path":
      case "test-collection":
        // All of one edit's moves as one map: a path moves once, so two keys swapped stay swapped.
        next = moveValuePath(current, moves);
        if (next.includes("[]")) {
          // The data went into rows and the line names none, which no statement can say: the path stays
          // as written, for the run to name, and is right again once the data is moved back.
          next = current;
        }
        break;
      case "test-row-key": {
        // The line names the collection as it was written, before the move.
        const collection = reference.target.type === "row-key" ? reference.target.collection : undefined;
        const move = keyMoves.find((entry) => entry.collectionBefore === collection && entry.from === current);
        next = move?.to ?? current;
        break;
      }
      case "test-pluck": {
        const edit = pluckCallEdit(pluckCallOf(source, reference), pluckKeys);
        if (edit !== undefined) {
          edits.set(edit.start, edit);
        }
        continue;
      }
      default:
        // A formula's read is a component id: the data moved, the id did not.
        continue;
    }
    if (next !== current) {
      const edit =
        reference.kind === "test-path" && reference.site.statement === "expectValue"
          ? valueCheckPathEdit(source, start, end, next)
          : { start, end, text: next };
      edits.set(edit.start, edit);
    }
  }
  return applied(source, edits);
}

/** The `given locale` statements of `tests` that name `code`, by the scenario entry they are in. */
function localeGivens(
  tests: FormTestConfiguration,
  code: string,
  signatures: readonly FormulaFunctionSignature[]
): Map<number, Array<{ start: number; end: number }>> {
  const out = new Map<number, Array<{ start: number; end: number }>>();
  for (const reference of collectTestReferences(tests, signatures)) {
    if (reference.kind === "test-locale" && reference.target.type === "locale" && reference.target.code === code) {
      const index = reference.site.scenario!.index;
      out.set(index, [...(out.get(index) ?? []), { start: reference.site.span!.start, end: reference.site.span!.end }]);
    }
  }
  return out;
}

/**
 * The `tests` block with the language `from` renamed `to` in every `given locale = "…"` of every
 * scenario, or `undefined` when no entry changed. A scenario sets its language with that
 * statement, and the driver refuses one the form does not declare, so a language renamed in the
 * Languages workspace would leave the scenarios that name it unable to start. Like
 * {@link renameInTests}, the parser finds the statement (a `"fr"` in a string or a comment is never
 * touched) and a source that does not parse is left as it is. The match is on the code as the
 * scenario spells it, and its quotes stay as they were.
 */
export function renameLocaleInTests(
  tests: FormTestConfiguration | undefined,
  from: string,
  to: string,
  signatures: readonly FormulaFunctionSignature[]
): FormTestConfiguration | undefined {
  if (tests === undefined || from === "" || to.trim() === "" || from === to || /["'\n\\]/.test(to)) {
    return undefined;
  }
  const givens = localeGivens(tests, from, signatures);
  let changed = false as boolean;
  const scenarios = readFormTests({ tests }).map((entry, index) => {
    const spans = givens.get(index);
    if (spans === undefined || spans.length === 0) {
      return entry;
    }
    let source = entry.source;
    for (const span of [...spans].sort((a, b) => b.start - a.start)) {
      source = source.slice(0, span.start) + to + source.slice(span.end);
    }
    changed = true;
    return { ...entry, source };
  });
  return changed ? { ...tests, scenarios } : undefined;
}

/**
 * How many scenarios set the language `code` with `given locale`: what a removal of that
 * language would leave unable to start, for the question that asks before it goes.
 */
export function testsNamingLocale(
  tests: FormTestConfiguration | undefined,
  code: string,
  signatures: readonly FormulaFunctionSignature[] = []
): number {
  if (tests === undefined || code === "") {
    return 0;
  }
  return localeGivens(tests, code, signatures).size;
}
