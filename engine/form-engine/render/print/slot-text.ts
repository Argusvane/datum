/**
 * A printed form's header and footer slots (`configuration.print.header.start` and the rest): a
 * line of literal text with `{{placeholders}}`, resolved into what the page box draws. Paths
 * only, never formulas, and only a string or a finite number prints; every value is plain text
 * (answers, the host's receipt and context are the person's or the host's, never markup).
 *
 * The names a slot reads, one resolver for all of them. What the slot supplies itself is spelt
 * with the `$` sigil, which no field's id holds:
 * - `$title`: the form's title in the print's locale; `$date`: the day of printing in its words.
 * - `$page` and `$pages` (and `$pageNumber`, `$pageCount`, as a PDF's template text may spell
 *   them): the page counters, which only the printer knows.
 * - `$receipt.<path>`: the host's receipt (`FormNotice.data`).
 * - `$host.<path>`: the host's context, as the rules read it (`host.<path>`).
 * - any other `$` name: nothing.
 * - a bare name, always: a field's value path in the form scope (`{{page}}` reads a field at
 *   `page`, `{{host.x}}` one at `host.x`).
 */
import { isRendererPlaceholder, scanPlaceholders } from "../../core/text/placeholders.js";
import { kernelExprReadNested } from "../../core/rules/evaluator/evaluator.js";

/** What a margin box draws: literal text, or one of the page counters. */
export type PrintSlotPiece = { text: string } | { counter: "page" | "pages" };

/** What a slot's placeholders read. */
export interface PrintSlotScope {
  /** The form's title, worded; absent when it has none. */
  title?: string | undefined;
  /** The day of printing, worded for the print's locale. */
  date: string;
  /** The answers, keyed by value path. */
  values: Readonly<Record<string, unknown>>;
  /** What `$host.` reads. */
  hostContext?: Readonly<Record<string, unknown>> | undefined;
  /** What `$receipt.` reads: the host's receipt data. */
  receipt?: Readonly<Record<string, unknown>> | undefined;
}

const COUNTERS: ReadonlyMap<string, "page" | "pages"> = new Map([
  ["$page", "page"],
  ["$pageNumber", "page"],
  ["$pages", "pages"],
  ["$pageCount", "pages"]
]);

/**
 * Whether a slot's placeholder reads an answer by its value path, the one kind that follows a
 * field when its data moves: a bare name, always. A `$` name (the title, the date, the page
 * counters, the receipt, the host's context) is read by the slot for itself, whatever the form's
 * fields are called.
 */
export function printSlotReadsAnswer(path: string): boolean {
  return !isRendererPlaceholder(path);
}

/** A field's answer at `path` in the form scope: the exact key first (`items[0].note`), then nested. */
export function formScopeValue(values: Readonly<Record<string, unknown>>, path: string): unknown {
  return Object.prototype.hasOwnProperty.call(values, path) ? values[path] : kernelExprReadNested(values, path);
}

/** A value as slot text: a string as it is, a finite number in digits, anything else nothing. */
function slotTextOf(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return "";
}

function valueAt(path: string, scope: PrintSlotScope): unknown {
  if (!isRendererPlaceholder(path)) {
    return formScopeValue(scope.values, path);
  }
  if (path === "$title") {
    return scope.title;
  }
  if (path === "$date") {
    return scope.date;
  }
  if (path.startsWith("$receipt.")) {
    return kernelExprReadNested(scope.receipt ?? {}, path.slice("$receipt.".length));
  }
  if (path.startsWith("$host.")) {
    return kernelExprReadNested(scope.hostContext ?? {}, path.slice("$host.".length));
  }
  return undefined;
}

/**
 * The pieces `template` prints, adjacent text joined; `undefined` when it prints nothing. A slot
 * with no placeholders prints its own text (and nothing when that is only whitespace). A slot
 * with placeholders is left off the page when every value placeholder (everything but the page
 * counters) is empty, whatever words surround them: "Reference {{$receipt.reference}}" prints
 * nothing until a receipt exists. A page counter is a value only the printer knows, so a slot that
 * holds one always prints.
 */
export function resolvePrintSlot(template: string, scope: PrintSlotScope): PrintSlotPiece[] | undefined {
  const pieces: PrintSlotPiece[] = [];
  const pushText = (text: string): void => {
    if (text.length === 0) {
      return;
    }
    const last = pieces[pieces.length - 1];
    if (last && "text" in last) {
      last.text += text;
    } else {
      pieces.push({ text });
    }
  };
  let placeholders = 0;
  let counters = 0;
  let valued = 0;
  for (const piece of scanPlaceholders(typeof template === "string" ? template : "")) {
    if ("text" in piece) {
      pushText(piece.text);
      continue;
    }
    placeholders += 1;
    const counter = COUNTERS.get(piece.path);
    if (counter !== undefined) {
      counters += 1;
      pieces.push({ counter });
      continue;
    }
    const text = slotTextOf(valueAt(piece.path, scope));
    if (text.trim() !== "") {
      valued += 1;
    }
    pushText(text);
  }
  const prints =
    placeholders === 0
      ? pieces.some((piece) => "text" in piece && piece.text.trim() !== "")
      : counters > 0 || valued > 0;
  return prints ? pieces : undefined;
}

/** The calendar day where the code runs, `YYYY-MM-DD` (never the UTC day `toISOString` names). */
export function localPrintDay(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${year < 1000 ? String(year).padStart(4, "0") : year}-${month < 10 ? "0" : ""}${month}-${day < 10 ? "0" : ""}${day}`;
}
