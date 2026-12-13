/**
 * Template text for a PDF: `"{{firstName}} {{lastName}}"`, `"Total: {{$row.qty}}"`,
 * `"Page {{$page}} of {{$pages}}"`. The one place several answers are written into one block of
 * text. A placeholder holds a path, never an expression. A bare path always reads a field of the
 * form by value path (`{{page}}` reads a field at `page`); a name the PDF supplies carries the `$`
 * sigil no field's id holds, and reads the scope a rule expression spells without it:
 * `{{$row.qty}}` is the rules' `row.qty`, `{{$ancestor.orders.ref}}` their `ancestor.orders.ref`,
 * `{{$host.role}}` their `host.role`, and `{{$rowNumber}}` (`$rowIndex`, `$rowCount`) the row
 * counter a repeating region puts in the host scope. Any other `$` name prints nothing.
 *
 * A placeholder resolves to the component's *formatted* value when the caller can format it
 * (an option's label rather than its stored key), else to the raw value as text. `{{$page}}`
 * and `{{$pages}}` (and `{{$pageNumber}}`, `{{$pageCount}}`) stay tokens: only the kernel knows
 * them, per page.
 *
 * The context is the evaluator's own: `today` beside `hostContext` lets an expression source
 * call `today()`, and `functions` carries the plugin functions it may call. An `if` with no
 * matching case and no `else` evaluates to no answer, which prints as "".
 */
import type { Expression } from "../../core/expressions/expression.js";
import { hasPlaceholders, isRendererPlaceholder, scanPlaceholders } from "../../core/text/placeholders.js";
import {
  evaluateExpression,
  kernelExprReadNested,
  kernelExprReadScopedPath,
  type RuleEvaluationContext
} from "../../core/rules/evaluator/evaluator.js";
import type { PdfTextRun } from "./pdf-document.js";
import { formatPdfPlainValue } from "./pdf-values.js";

/**
 * A piece of rendered template text. A placeholder's value is a text segment of its own with
 * `isolate` set (never merged with the author's words around it): drawn, it is a bidi isolate.
 */
export type TemplateSegment =
  { kind: "text"; text: string; isolate?: true } | { kind: "token"; token: "pageNumber" | "pageCount" };

export interface TemplateTextContext extends RuleEvaluationContext {
  /**
   * Formats a placeholder's value with what the caller knows about the path — the bound
   * component's option labels, a file's names. `path` is the placeholder's as written: a bare
   * value path, or a `$` name (`$row.qty`). Return `undefined` to fall back to plain text.
   */
  formatPath?: (path: string, raw: unknown) => string | undefined;
}

export interface RenderedTemplateText {
  segments: TemplateSegment[];
  /** The text with tokens left as their placeholders (`{{$page}}`), for previews and tests. */
  text: string;
  /** Placeholders that resolved to nothing. */
  unresolved: string[];
}

const PAGE_TOKENS: Record<string, TemplateSegment> = {
  $page: { kind: "token", token: "pageNumber" },
  $pageNumber: { kind: "token", token: "pageNumber" },
  $pages: { kind: "token", token: "pageCount" },
  $pageCount: { kind: "token", token: "pageCount" }
};

/** The `$` names a repeating region supplies about the current row, which it keeps in the host scope (`host.rowNumber`). */
const ROW_ALIASES = new Set(["$rowNumber", "$rowIndex", "$rowCount"]);

/** The `$` scopes a placeholder reads into, as the rules evaluator spells them. */
const SCOPES = ["$row.", "$ancestor.", "$host."] as const;

/**
 * Whether a placeholder's path is a name the PDF supplies rather than a form field: any `$` name
 * (the page tokens, the row counters, `$row.`, `$ancestor.`, `$host.`). The builder leaves them
 * out of what a layout's text reads from the form, and a rename never touches them.
 */
export function isPdfTemplateKeyword(path: string): boolean {
  return isRendererPlaceholder(path);
}

/**
 * The scoped path a `$` placeholder reads, as the rules evaluator spells it (`$row.qty` →
 * `row.qty`, `$rowNumber` → `host.rowNumber`); `undefined` for a bare path (a field) and for a `$`
 * name the PDF does not supply.
 */
export function pdfPlaceholderScopedPath(path: string): string | undefined {
  if (ROW_ALIASES.has(path)) {
    return `host.${path.slice(1)}`;
  }
  for (const scope of SCOPES) {
    if (path.startsWith(scope) && path.length > scope.length) {
      return path.slice(1);
    }
  }
  return undefined;
}

/** A placeholder's raw value: a bare path from the form scope alone, a `$` name from its scope. */
function placeholderValue(path: string, context: RuleEvaluationContext): unknown {
  if (!isRendererPlaceholder(path)) {
    return Object.prototype.hasOwnProperty.call(context.values, path)
      ? context.values[path]
      : kernelExprReadNested(context.values, path);
  }
  const scoped = pdfPlaceholderScopedPath(path);
  return scoped === undefined ? undefined : kernelExprReadScopedPath(scoped, context);
}

/** Whether the text holds any placeholder at all. */
export function hasTemplatePlaceholders(text: string): boolean {
  return hasPlaceholders(text);
}

export function renderTemplateText(template: string, context: TemplateTextContext): RenderedTemplateText {
  const segments: TemplateSegment[] = [];
  const unresolved: string[] = [];
  let text = "";
  const pushText = (value: string): void => {
    if (value.length === 0) {
      return;
    }
    const last = segments[segments.length - 1];
    if (last && last.kind === "text" && last.isolate !== true) {
      last.text += value;
    } else {
      segments.push({ kind: "text", text: value });
    }
    text += value;
  };
  for (const piece of scanPlaceholders(template)) {
    if ("text" in piece) {
      pushText(piece.text);
      continue;
    }
    const path = piece.path;
    const token = Object.prototype.hasOwnProperty.call(PAGE_TOKENS, path) ? PAGE_TOKENS[path] : undefined;
    if (token) {
      segments.push({ ...token });
      text += `{{${path}}}`;
      continue;
    }
    const raw = placeholderValue(path, context);
    const formatted = context.formatPath?.(path, raw) ?? formatPdfPlainValue(raw);
    if (raw === undefined || raw === null) {
      unresolved.push(path);
    }
    if (formatted.length > 0) {
      // An answer stands apart from the author's words: its direction stays its own.
      segments.push({ kind: "text", text: formatted, isolate: true });
      text += formatted;
    }
  }
  return { segments, text, unresolved };
}

/** Segments as runs, tokens carrying their page-number fallback text. */
export function templateSegmentsToRuns(segments: readonly TemplateSegment[]): PdfTextRun[] {
  return segments.map((segment) =>
    segment.kind === "text"
      ? { text: segment.text, ...(segment.isolate ? { isolate: true } : {}) }
      : { text: "#", token: segment.token }
  );
}

/**
 * The regex cache a PDF's expressions evaluate under: it makes `matches` refuse a pattern of a
 * catastrophic shape built or written anywhere (a tree-written rule is never looked at by the
 * compile), unless the host allows risky patterns (`riskyPatterns: "allow"`). One per document or
 * per evaluator, so a pattern is analysed once.
 */
export function pdfRegexCache(riskyPatterns?: "refuse" | "allow" | undefined): Record<string, unknown> {
  return riskyPatterns === "allow" ? {} : { refuseRisky: true };
}

/** An authored expression's value as text; a failing expression is empty rather than fatal. */
export function evaluateTemplateExpression(expression: Expression, context: RuleEvaluationContext): string {
  try {
    return formatPdfPlainValue(evaluateExpression(expression, context));
  } catch {
    return "";
  }
}
