/**
 * The rename seam for formulas: when a component's id changes, every rule that reads it
 * follows. A formula string is rewritten in place over the parser's `paths` spans, so the
 * author's spacing, quotes, comments-by-layout and case ladder stay as written; the object form
 * has its `formula` renamed. The builder's `formRenamed` seams call this for component rules,
 * journey `when` and PDF layout `when`.
 *
 * A path follows the rename when its field segment is `from`: the bare id (`amount`), a value
 * under it (`address.city` → `home.city`), and the entry and ancestor scopes (`row.amount`,
 * `ancestor.amount`). `host.` and `component` paths name no field and never change.
 *
 * One text follows that is not a path: the key of `pluck(items, "amount")`, a row key of the
 * section the call names. It follows a move of that key as `row.amount` does, and so does the
 * key in a read of one entry, `items.0.amount`
 * ({@link pluckKeyMovesOf}, {@link renamePluckKeysInRuleSource}).
 */
import { isScopedExpressionPath } from "../../core/expressions/condition-shape.js";
import type { RuleSource } from "../../core/expressions/expression.js";
import { kernelFormulaStringValue, kernelParseFormula } from "../../core/expressions/formula.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { collectionPathOf } from "../../core/tree/data-scope.js";
import type { FormulaFunctionSignature, FormulaParseResult } from "../../core/expressions/formula-types.js";
import { formulaFunctionSignatures } from "../../core/expressions/function-table.js";
import { rewritePlaceholders } from "../../core/text/placeholders.js";
import { feelName } from "./feel-functions.js";
import { isRecord } from "../../core/util/values.js";

/** Whether `path` names the field `from`: the path a rename from `from` would rewrite. */
export function pathNamesField(path: string, from: string): boolean {
  return from !== "" && renameFormulaPath(path, from, from + "_") !== path;
}

/** `path` with its field segment `from` replaced by `to`; `path` itself when it names another field. */
export function renameFormulaPath(path: string, from: string, to: string): string {
  return renamePathIn(path, from, to, ENTRY_SCOPES);
}

/** The scopes that lead into an entry or an ancestor, where a path's next segment names a field. */
const ENTRY_SCOPES: readonly string[] = ["row.", "ancestor."];

/** {@link renameFormulaPath}, following the field into the given entry scopes only. */
function renamePathIn(path: string, from: string, to: string, scopes: readonly string[]): string {
  if (from === "" || from === to) {
    return path;
  }
  // A scope read names no field of its own: `host.role` and `component` are the host's and the
  // component's, and `row.`/`ancestor.` lead into the entry or the ancestor, so a field whose id
  // spells one of those words (`host`, `row`) is not what they read.
  if (isScopedExpressionPath(path)) {
    for (const scope of scopes) {
      if (path.startsWith(scope)) {
        const rest = path.slice(scope.length);
        if (rest === from) {
          return scope + to;
        }
        if (rest.startsWith(from + ".")) {
          return scope + to + rest.slice(from.length);
        }
      }
    }
    return path;
  }
  if (path === from) {
    return to;
  }
  if (path.startsWith(from + ".") || path.startsWith(from + "[")) {
    return to + path.slice(from.length);
  }
  return path;
}

/** Where a renamed component's data went: its data path before and after, with `[]` for a repeating section's entries. */
export interface ValuePathMove {
  from: string;
  to: string;
}

/**
 * Where data went: one move (a rename's), or every move one edit made (two data keys swapped,
 * a grid's key and a row field's key changed together).
 */
export type ValuePathMoves = ValuePathMove | readonly ValuePathMove[];

/**
 * A path that reads answers (a PDF template's `path` source, a generated layout's collection path)
 * after a rename: by the move of the data when the rename carries one (`applicant.email` to
 * `applicant.mail`, which a leading-name rename cannot see), else as {@link renameFormulaPath}
 * does, the id being the data path.
 */
export function renameAnswerPath(path: string, from: string, to: string, dataPath?: ValuePathMoves): string {
  return dataPath === undefined ? renameFormulaPath(path, from, to) : moveValuePath(path, dataPath);
}

/**
 * Template text (`"Dear {{firstName}},"`: a PDF text block, a signature caption, a template
 * fill, a printed header or footer) after a rename. A bare placeholder always reads the form by
 * value path, so it follows as a path source does: by the move of the data when the rename
 * carries one, else by its leading name, whatever that name spells (`{{host.x}}` is a field at
 * `host.x`). A `$` name is the renderer's and is never touched, with two exceptions that lead into
 * the form's data: an enclosing repeat's entry (`{{$ancestor.orders.ref}}`) is filed under the
 * collection path the repeat binds, which follows as a path does (its key within the entry is the
 * entry's own); and `{{$row.<key>}}` follows a move of that key within the rows of
 * `rowCollection`, the collection path (before or after the edit) of the repeat the text sits in, when the
 * caller knows it ({@link rowKeyMoveOf}). `text` itself when no placeholder changes.
 */
export function renamePlaceholderPaths(
  text: string,
  from: string,
  to: string,
  dataPath?: ValuePathMoves,
  rowCollection?: string
): string {
  const keys = rowCollection === undefined || dataPath === undefined ? [] : rowKeyMovesIn(dataPath, rowCollection);
  return rewritePlaceholders(text, (path) => {
    if (path.startsWith(PLACEHOLDER_ANCESTOR)) {
      const rest = path.slice(PLACEHOLDER_ANCESTOR.length);
      const moved = renamePlaceholderFieldPath(rest, from, to, dataPath);
      return moved === rest ? path : PLACEHOLDER_ANCESTOR + moved;
    }
    if (path.startsWith(PLACEHOLDER_ROW)) {
      const key = moveRowKey(path.slice(PLACEHOLDER_ROW.length), keys);
      return key === undefined ? path : PLACEHOLDER_ROW + key;
    }
    return path.startsWith("$") ? path : renamePlaceholderFieldPath(path, from, to, dataPath);
  });
}

/** The value path a placeholder reads from the form (a bare path, or an enclosing entry's under `$ancestor.`); `undefined` for any other `$` name. */
export function placeholderFieldPath(path: string): string | undefined {
  if (path.startsWith(PLACEHOLDER_ANCESTOR)) {
    return path.slice(PLACEHOLDER_ANCESTOR.length);
  }
  return path.startsWith("$") ? undefined : path;
}

/** Whether a placeholder's value path (`placeholderFieldPath`) leads with the field `from`: the path itself, a value under it, an entry of it. */
export function placeholderPathNamesField(path: string, from: string): boolean {
  return from !== "" && (path === from || path.startsWith(from + ".") || path.startsWith(from + "["));
}

/** A placeholder's value path after a rename: by the data's move when there is one, else by its leading name, which no scope word shadows. */
function renamePlaceholderFieldPath(path: string, from: string, to: string, dataPath?: ValuePathMoves): string {
  if (dataPath !== undefined) {
    return moveValuePath(path, dataPath);
  }
  return from === to || !placeholderPathNamesField(path, from) ? path : to + path.slice(from.length);
}

/** The row keys `moves` moved in the entries of `collection` (the collection path before the edit, or after it). */
function rowKeyMovesIn(moves: ValuePathMoves, collection: string): { from: string; to: string }[] {
  const list: readonly ValuePathMove[] = Array.isArray(moves) ? moves : [moves as ValuePathMove];
  const out: { from: string; to: string }[] = [];
  for (const row of rowKeyMovesWithin(list)) {
    // The repeat's path as it was, or as it is once the same edit moved it too (a caller that reads it after).
    if ((row.collectionBefore === collection || row.collection === collection) && row.from !== row.to) {
      out.push({ from: row.from, to: row.to });
    }
  }
  return out;
}

/** A row key read (`sku`, `sku.x`, `address.city`) after `keys` moved, the most specific key first; `undefined` when none reaches it. */
function moveRowKey(read: string, keys: readonly { from: string; to: string }[]): string | undefined {
  let best: { from: string; to: string } | undefined;
  for (const key of keys) {
    const reaches = read === key.from || read.startsWith(key.from + ".") || read.startsWith(key.from + "[");
    if (reaches && (best === undefined || key.from.length > best.from.length)) {
      best = key;
    }
  }
  return best === undefined ? undefined : best.to + read.slice(best.from.length);
}

/** The renderer's scopes a placeholder reads an entry through. */
const PLACEHOLDER_ANCESTOR = "$ancestor.";
const PLACEHOLDER_ROW = "$row.";

/**
 * A value path after the moves of one edit, applied as one map: the path follows the most
 * specific move that reaches it (the longest `from`: a row field's own move over its grid's)
 * and is never handed on to the next move, so two keys swapped stay swapped.
 */
export function moveValuePath(path: string, moves: ValuePathMoves): string {
  const list: readonly ValuePathMove[] = Array.isArray(moves) ? moves : [moves as ValuePathMove];
  let best: ValuePathMove | undefined;
  let moved = path;
  for (const move of list) {
    const next = renameValuePathByMove(path, move);
    if (next !== path && (best === undefined || move.from.length > best.from.length)) {
      best = move;
      moved = next;
    }
  }
  return moved;
}

/**
 * A move of a grid row field's data (`items[].sku` to `items[].code`) read as a move of its key
 * within the row, which is how a rule inside the row (`row.sku`) and a scenario's `add row`
 * name it. The key is the path past the innermost `[]` (`address.city` under a data-scoping
 * container); `collection` is the row's collection after the move, `collectionBefore` the one
 * before, which differ when the grid's own key changed in the same edit. `undefined` for a move
 * outside a row, or one that leaves or enters a row.
 */
export function rowKeyMoveOf(
  move: ValuePathMove
): { collection: string; collectionBefore: string; from: string; to: string } | undefined {
  const at = move.from.lastIndexOf("[].");
  const atTo = move.to.lastIndexOf("[].");
  if (at < 0 || atTo < 0) {
    return undefined;
  }
  const from = move.from.slice(at + 3);
  const to = move.to.slice(atTo + 3);
  return from.includes("[") || to.includes("[")
    ? undefined
    : { collection: move.to.slice(0, atTo), collectionBefore: move.from.slice(0, at), from, to };
}

/**
 * The keys one edit's `moves` moved within the rows of a section ({@link rowKeyMoveOf}): a section whose own path
 * moved with them (its `items` to `lines`, among the moves) keeps its rows. A field that went from
 * one section's rows into another's is a new column there, not a key of it that moved.
 */
function rowKeyMovesWithin(moves: readonly ValuePathMove[]): NonNullable<ReturnType<typeof rowKeyMoveOf>>[] {
  return moves
    .map(rowKeyMoveOf)
    .filter(
      (row): row is NonNullable<typeof row> =>
        row !== undefined &&
        (row.collection === row.collectionBefore ||
          moves.some((move) => move.from === row.collectionBefore && move.to === row.collection))
    );
}

/**
 * A value path (`items[0].sku`, `applicant.email`: how a template source or a generated
 * binding reaches an answer) after the data at `move.from` moved to `move.to`. The path follows
 * only when it starts with the old data path at a segment boundary, an entry index (`[0]`)
 * read as `[]`, and keeps its own indexes. This is the move of the data itself, not a rename of
 * every segment spelling the id: a field with its own data key, or a section with its own
 * collection path, does not move when its id changes, and a segment can spell an id by accident.
 */
export function renameValuePathByMove(path: string, move: ValuePathMove): string {
  const { from, to } = move;
  if (from === "" || from === to) {
    return path;
  }
  // Walk `path` and `from` together; an entry index in the path stands for `[]` in the data path.
  const indexes: string[] = [];
  let at = 0;
  let matched = 0;
  while (matched < from.length) {
    const bracket = /^\[\d+\]/.exec(path.slice(at));
    if (bracket && from.startsWith("[]", matched)) {
      indexes.push(bracket[0]);
      at += bracket[0].length;
      matched += 2;
    } else if (path[at] === from[matched] && path[at] !== undefined) {
      at += 1;
      matched += 1;
    } else {
      return path;
    }
  }
  const rest = path.slice(at);
  if (rest !== "" && !rest.startsWith(".") && !rest.startsWith("[")) {
    return path;
  }
  // The new data path takes the entry indexes the old one read, in order.
  let used = 0;
  const head = to.replace(/\[\]/g, () => indexes[used++] ?? "[]");
  return head + rest;
}

/**
 * Parse `text` for its paths, tolerating calls to functions the signatures lack: a rename must
 * reach a formula that calls a plugin function the builder has not been told about, so an
 * `unknownFunction` error adds that name (any arity) to a copy of the signatures and parses
 * again. Bounded by the number of distinct names in the text.
 */
function parseForRename(text: string, signatures: readonly FormulaFunctionSignature[]): FormulaParseResult {
  let known: FormulaFunctionSignature[] = [...signatures];
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const result = kernelParseFormula(text, known);
    if (result.ok || result.code !== "unknownFunction" || typeof result.params.name !== "string") {
      return result;
    }
    const name = result.params.name;
    if (known.some((signature) => signature.name === name)) {
      return result;
    }
    known = [...known, { name, min: 0, max: Number.POSITIVE_INFINITY }];
  }
  return kernelParseFormula(text, known);
}

/**
 * `text` with every path that names `from` renamed to `to`, the rest byte for byte. A formula
 * that does not parse is returned as it is: there is no span to trust. `signatures` defaults
 * to the built-ins; unknown functions do not stop the rename (see {@link parseForRename}).
 */
export function renamePathsInFormula(
  text: string,
  from: string,
  to: string,
  signatures: readonly FormulaFunctionSignature[] = formulaFunctionSignatures()
): string {
  if (from === "" || from === to) {
    return text;
  }
  return mapPathsInFormula(text, (path) => renameFormulaPath(path, from, to), signatures);
}

/**
 * `text` with every path `map` changes written as it says, the rest byte for byte; as it is when
 * it does not parse. A new path goes bare where the grammar takes it so and the bare spelling
 * cannot join the text beside it (`` `qty`-1 `` stays `` `amount`-1 ``, never the one name
 * `amount-1`); the result must parse to the same tree with the paths renamed, else every changed
 * path is backticked, and when even that reads otherwise the text stays as it is.
 */
function mapPathsInFormula(
  text: string,
  map: (path: string) => string,
  signatures: readonly FormulaFunctionSignature[]
): string {
  if (text === "") {
    return text;
  }
  const parsed = parseForRename(text, signatures);
  if (!parsed.ok) {
    return text;
  }
  const edits = parsed.paths
    .map((ref) => ({ ref, path: map(ref.path) }))
    .filter((edit) => edit.path !== edit.ref.path)
    .sort((a, b) => b.ref.start - a.ref.start);
  if (edits.length === 0) {
    return text;
  }
  for (const spell of [spellBeside, backticked]) {
    let result = text;
    for (const edit of edits) {
      const name = spell(edit.path, result.slice(0, edit.ref.start), result.slice(edit.ref.end));
      result = result.slice(0, edit.ref.start) + name + result.slice(edit.ref.end);
    }
    const reread = parseForRename(result, signatures);
    if (reread.ok && sameTreeRenamed(parsed.expression, reread.expression, map)) {
      return result;
    }
  }
  return text;
}

/** A character a bare name may hold, and so the one that glues a `-` or `.` into it. */
const NAME_CHAR = /[A-Za-z0-9_]/;

/** `path` spelt bare when it can go so between `before` and `after` without joining either. */
function spellBeside(path: string, before: string, after: string): string {
  const name = feelName(path);
  if (name.startsWith("`")) {
    return name;
  }
  const next = after.charAt(0);
  const joinsAfter = NAME_CHAR.test(next) || ((next === "-" || next === ".") && NAME_CHAR.test(after.charAt(1)));
  const previous = before.charAt(before.length - 1);
  const joinsBefore =
    NAME_CHAR.test(previous) ||
    ((previous === "-" || previous === ".") && NAME_CHAR.test(before.charAt(before.length - 2)));
  return joinsAfter || joinsBefore ? "`" + path + "`" : name;
}

/** `path` in backticks, which nothing beside it can join. */
function backticked(path: string): string {
  return "`" + path + "`";
}

/**
 * Whether `after` is `before` with each path read through `map` and nothing else changed: the
 * check that a rewritten formula still means what it meant. Explicit stack, so a long formula is
 * no recursion.
 */
function sameTreeRenamed(before: unknown, after: unknown, map: (path: string) => string): boolean {
  const stack: Array<[unknown, unknown]> = [[before, after]];
  while (stack.length > 0) {
    const [left, right] = stack.pop()!;
    if (Array.isArray(left)) {
      if (!Array.isArray(right) || right.length !== left.length) {
        return false;
      }
      for (let index = 0; index < left.length; index += 1) {
        stack.push([left[index], right[index]]);
      }
    } else if (isRecord(left)) {
      if (!isRecord(right) || Array.isArray(right)) {
        return false;
      }
      const keys = Object.keys(left);
      if (keys.length !== Object.keys(right).length) {
        return false;
      }
      for (const key of keys) {
        if (!Object.hasOwn(right, key)) {
          return false;
        }
        if (key === "path" && left.kind === "path" && typeof left.path === "string") {
          if (right.path !== map(left.path)) {
            return false;
          }
        } else {
          stack.push([left[key], right[key]]);
        }
      }
    } else if (!Object.is(left, right)) {
      return false;
    }
  }
  return true;
}

/**
 * A stored rule with `from` renamed to `to`: a formula string through
 * {@link renamePathsInFormula}, the object form through its `formula`. The same reference comes
 * back when nothing changed, so
 * a caller can tell an untouched rule apart and keep it byte for byte.
 */
export function renameInRuleSource<T extends RuleSource | unknown>(
  source: T,
  from: string,
  to: string,
  signatures: readonly FormulaFunctionSignature[] = formulaFunctionSignatures()
): T {
  if (from === "" || from === to) {
    return source;
  }
  return mapRuleSourcePaths(source, (path) => renameFormulaPath(path, from, to), signatures);
}

/**
 * {@link renameInRuleSource} for a component's own id, with the reads of a grid row's keys
 * (`row.sku`) left as they are: the row scope reads by data key, which a field
 * keeps when it has one of its own, so those reads follow the keys that moved
 * ({@link renameRowKeysInRuleSource}), never the id.
 */
export function renameIdInRuleSource<T extends RuleSource | unknown>(
  source: T,
  from: string,
  to: string,
  signatures: readonly FormulaFunctionSignature[] = formulaFunctionSignatures()
): T {
  if (from === "" || from === to) {
    return source;
  }
  return mapRuleSourcePaths(source, (path) => renamePathIn(path, from, to, ["ancestor."]), signatures);
}

/**
 * A stored rule with each read of a grid row's key (`row.sku`, `row.sku.x`, `row.address.city`)
 * reading the key it moved to: a row field's data key or id changed (the row scope
 * reads by key), and the rules inside the row follow it. The keys of one edit are applied as one
 * map, each read once by the most specific key that reaches it, so two keys swapped stay
 * swapped. Nothing else is touched; the same reference comes back when nothing changed.
 */
export function renameRowKeysInRuleSource<T extends RuleSource | unknown>(
  source: T,
  keys: readonly { readonly from: string; readonly to: string }[],
  signatures: readonly FormulaFunctionSignature[] = formulaFunctionSignatures()
): T {
  const scope = "row.";
  const moved = keys.filter((key) => key.from !== "" && key.from !== key.to);
  if (moved.length === 0) {
    return source;
  }
  const map = (path: string): string => {
    if (!path.startsWith(scope)) {
      return path;
    }
    const key = moveRowKey(path.slice(scope.length), moved);
    return key === undefined ? path : scope + key;
  };
  return mapRuleSourcePaths(source, map, signatures);
}

/**
 * A row key that moved in the entries of a section: what `pluck(<section>, "<key>")` and
 * `<section>.0.<key>` read. A formula names the section by id, so the move carries the ids of the sections whose entries
 * hold the key (more than one only where a hand-written form gives two sections one collection
 * path).
 */
export interface PluckKeyMove {
  sections: readonly string[];
  from: string;
  to: string;
}

/**
 * The row keys `moves` moved ({@link rowKeyMoveOf}), each with the sections under `root` whose
 * entries live at the row's collection after the move, for {@link renamePluckKeysInRuleSource}.
 * A move outside a row, from one section's rows into another's, or in a collection no section of
 * `root` keeps, gives none. `moves` are all the moves of the edit, a section's own among them.
 */
export function pluckKeyMovesOf(root: ComponentNode, moves: readonly ValuePathMove[]): PluckKeyMove[] {
  const keys = rowKeyMovesWithin(moves).filter((move) => move.from !== move.to);
  if (keys.length === 0) {
    return [];
  }
  const sections = new Map<string, string[]>();
  const stack: ComponentNode[] = Object.values(root.children ?? {}).flat();
  while (stack.length > 0) {
    const node = stack.pop() as ComponentNode;
    const collection = collectionPathOf(node);
    if (collection !== undefined) {
      sections.set(collection, [...(sections.get(collection) ?? []), node.id]);
    }
    stack.push(...Object.values(node.children ?? {}).flat());
  }
  const out: PluckKeyMove[] = [];
  for (const key of keys) {
    const ids = sections.get(key.collection);
    if (ids !== undefined) {
      out.push({ sections: ids, from: key.from, to: key.to });
    }
  }
  return out;
}

/** Whether `ch` can sit inside a name the formula grammar reads (a backtick closing one too). */
function isNameChar(ch: string): boolean {
  return /[A-Za-z0-9_.`-]/.test(ch);
}

/**
 * A `pluck(<section>, "<key>")` call of a formula: the section the call names by id, the key as
 * the quoted text says it, and where that quoted text sits (its quotes included) and which quote
 * it has.
 */
export interface PluckCall {
  section: string;
  key: string;
  start: number;
  end: number;
  quote: string;
}

/**
 * Every `pluck(<section>, "<key>")` of `text` whose first argument is a read of one of
 * `sections` (any section when absent): the call's first argument a read by id, its second a
 * quoted text alone. The reads are the parser's, so a `pluck` in a quoted text is never found; a
 * formula that does not parse has none.
 */
export function pluckCallsOf(
  text: string,
  signatures: readonly FormulaFunctionSignature[] = formulaFunctionSignatures(),
  sections?: (section: string) => boolean
): PluckCall[] {
  if (text === "") {
    return [];
  }
  const parsed = parseForRename(text, signatures);
  if (!parsed.ok) {
    return [];
  }
  const space = (ch: string): boolean => ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
  const calls: PluckCall[] = [];
  for (const ref of parsed.paths) {
    if (sections !== undefined && !sections(ref.path)) {
      continue;
    }
    // `pluck(` before the read: the parser read the name as a call, as it reads one followed by `(`.
    let at = ref.start - 1;
    while (at >= 0 && space(text.charAt(at))) {
      at -= 1;
    }
    if (text.charAt(at) !== "(") {
      continue;
    }
    at -= 1;
    while (at >= 0 && space(text.charAt(at))) {
      at -= 1;
    }
    if (text.slice(at - 4, at + 1) !== "pluck" || (at - 5 >= 0 && isNameChar(text.charAt(at - 5)))) {
      continue;
    }
    // `, "<key>")` after it: a quoted text alone as the second argument.
    let next = ref.end;
    while (next < text.length && space(text.charAt(next))) {
      next += 1;
    }
    if (text.charAt(next) !== ",") {
      continue;
    }
    next += 1;
    while (next < text.length && space(text.charAt(next))) {
      next += 1;
    }
    const quote = text.charAt(next);
    if (quote !== '"' && quote !== "'") {
      continue;
    }
    let end = next + 1;
    while (end < text.length && text.charAt(end) !== quote) {
      end += text.charAt(end) === "\\" ? 2 : 1;
    }
    end += 1;
    let close = end;
    while (close < text.length && space(text.charAt(close))) {
      close += 1;
    }
    if (end > text.length || text.charAt(close) !== ")") {
      continue;
    }
    calls.push({ section: ref.path, key: kernelFormulaStringValue(text, next, end), start: next, end, quote });
  }
  return calls;
}

/**
 * The edits that make each `pluck(<section>, "<key>")` of `text` read the key it moved to
 * ({@link pluckCallsOf}): the call's section one of a move's sections, its key the move's key, or
 * a key under it (`address.city` after the container's key `address` moved). Of several moves
 * that reach a key, the most specific (the longest `from`) wins, and none is handed on to the
 * next, so two keys swapped stay swapped. Each edit is the quoted text's span and its new
 * spelling, in the quote it had.
 */
export function pluckKeyEdits(
  text: string,
  moves: readonly PluckKeyMove[],
  signatures: readonly FormulaFunctionSignature[] = formulaFunctionSignatures()
): Array<{ start: number; end: number; text: string }> {
  const real = moves.filter((move) => move.from !== "" && move.from !== move.to);
  if (text === "" || real.length === 0) {
    return [];
  }
  const edits: Array<{ start: number; end: number; text: string }> = [];
  for (const call of pluckCallsOf(text, signatures, (section) =>
    real.some((move) => move.sections.includes(section))
  )) {
    const edit = pluckCallEdit(call, real);
    if (edit !== undefined) {
      edits.push(edit);
    }
  }
  return edits;
}

/**
 * The edit that makes one `pluck` call read the key it moved to: the most specific of `moves`
 * (the longest `from`) whose sections hold the call's section and whose key is the call's key or
 * leads it, written in the quote the call had; `undefined` when none reaches it.
 */
export function pluckCallEdit(
  call: PluckCall,
  moves: readonly PluckKeyMove[]
): { start: number; end: number; text: string } | undefined {
  const { key, quote } = call;
  let move: PluckKeyMove | undefined;
  for (const entry of moves) {
    if (
      entry.from !== "" &&
      entry.from !== entry.to &&
      entry.sections.includes(call.section) &&
      (key === entry.from || key.startsWith(entry.from + ".")) &&
      (move === undefined || entry.from.length > move.from.length)
    ) {
      move = entry;
    }
  }
  if (move === undefined) {
    return undefined;
  }
  const moved = move.to + key.slice(move.from.length);
  return {
    start: call.start,
    end: call.end,
    text:
      quote +
      moved
        .replace(/\\/g, "\\\\")
        .split(quote)
        .join("\\" + quote) +
      quote
  };
}

/** `text` with `edits` applied, back to front so no edit moves another's span. */
function applyEdits(text: string, edits: ReadonlyArray<{ start: number; end: number; text: string }>): string {
  let result = text;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

/** `path` with the key in a read of one entry (`items.0.amount`, `items.0.address.city`) following `moves`, each read once. */
function moveEntryKey(path: string, moves: readonly PluckKeyMove[]): string {
  const entry = /^([^.[]+)(?:\.\d+|\[\d+\])\./.exec(path);
  if (entry === null) {
    return path;
  }
  const key = moveRowKey(
    path.slice(entry[0].length),
    moves.filter((move) => move.sections.includes(entry[1]!))
  );
  return key === undefined ? path : entry[0] + key;
}

/**
 * A stored rule (a formula, or the object form's `formula`) with each `pluck(<section>, "<key>")`
 * and each read of one entry (`<section>.0.<key>`) reading the key it moved to
 * ({@link pluckKeyEdits}, {@link moveEntryKey}), the rest byte for byte. The same reference
 * comes back when nothing changed.
 */
export function renamePluckKeysInRuleSource<T extends RuleSource | unknown>(
  source: T,
  moves: readonly PluckKeyMove[],
  signatures: readonly FormulaFunctionSignature[] = formulaFunctionSignatures()
): T {
  const text = isRecord(source) ? source.formula : source;
  // Looked at lexically first: a formula that spells none of the sections is not parsed.
  if (typeof text !== "string" || !moves.some((move) => move.sections.some((section) => text.includes(section)))) {
    return source;
  }
  const edits = pluckKeyEdits(text, moves, signatures);
  const plucked = edits.length > 0 ? applyEdits(text, edits) : text;
  const formula = mapPathsInFormula(plucked, (path) => moveEntryKey(path, moves), signatures);
  if (formula === text) {
    return source;
  }
  return (isRecord(source) ? { ...source, formula } : formula) as T;
}

/**
 * `source` (a formula, or a rule's object form) with every form-scoped path whose leading
 * segment (up to the first `.` or `[`) is a key of `renames` led by its new id instead: what a
 * copy reads of the nodes copied with it. Paths read from elsewhere (`row.`, `ancestor.`,
 * `host.`, `component`) and every other path are left as written, and so is a formula that does
 * not parse.
 */
export function repointLeadingIds<T>(source: T, renames: ReadonlyMap<string, string>): T {
  const map = (path: string): string => {
    const end = path.search(/[.[]/);
    const lead = end < 0 ? path : path.slice(0, end);
    const scoped = lead === "component" || lead === "row" || lead === "ancestor" || lead === "host";
    const to = scoped ? undefined : renames.get(lead);
    return to === undefined ? path : `${to}${path.slice(lead.length)}`;
  };
  return mapRuleSourcePaths(source, map);
}

/** {@link renameInRuleSource} over any path rewrite `map`: a formula that does not parse stays as written. */
export function mapRuleSourcePaths<T>(
  source: T,
  map: (path: string) => string,
  signatures: readonly FormulaFunctionSignature[] = formulaFunctionSignatures()
): T {
  if (typeof source === "string") {
    return mapPathsInFormula(source, map, signatures) as T;
  }
  if (!isRecord(source) || typeof source.formula !== "string") {
    return source;
  }
  const formula = mapPathsInFormula(source.formula, map, signatures);
  return formula !== source.formula ? ({ ...source, formula } as T) : source;
}

/** Whether the formula `text` reads the field `from` in any form a rename would follow; false for text that does not parse. */
export function formulaReadsField(
  text: string,
  from: string,
  signatures: readonly FormulaFunctionSignature[] = formulaFunctionSignatures()
): boolean {
  if (from === "" || text === "") {
    return false;
  }
  const parsed = parseForRename(text, signatures);
  return parsed.ok && parsed.paths.some((ref) => pathNamesField(ref.path, from));
}

/**
 * Whether `text` spells the id `from` as a word (bare, or in backticks) anywhere, strings
 * included: a lexical look for a formula the parser rejects, where there is no span to trust
 * and a rename cannot follow. A rename reports such a formula as left as written.
 */
export function formulaMentionsField(text: string, from: string): boolean {
  if (from === "" || text === "") {
    return false;
  }
  if (text.includes("`" + from + "`")) {
    return true;
  }
  let at = text.indexOf(from);
  while (at >= 0) {
    const before = at === 0 ? "" : text[at - 1]!;
    const after = text[at + from.length] ?? "";
    if (!/[A-Za-z0-9_]/.test(before) && !/[A-Za-z0-9_]/.test(after)) {
      return true;
    }
    at = text.indexOf(from, at + 1);
  }
  return false;
}

/**
 * The formula text of a stored rule (a string, or the object form's `formula`) that the
 * parser rejects while it spells `from`: what {@link renameInRuleSource} had to leave as
 * written, for the rename to report. `undefined` when the rule parses, holds no formula text,
 * or never names the field.
 */
export function unparsedFormulaNaming(
  source: unknown,
  from: string,
  signatures: readonly FormulaFunctionSignature[] = formulaFunctionSignatures()
): string | undefined {
  let text: string | undefined;
  if (typeof source === "string") {
    text = source;
  } else if (isRecord(source) && typeof source.formula === "string") {
    text = source.formula;
  }
  if (text === undefined || text === "" || from === "" || !formulaMentionsField(text, from)) {
    return undefined;
  }
  return parseForRename(text, signatures).ok ? undefined : text;
}
