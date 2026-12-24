/**
 * `{{placeholders}}` in a line of text: `"Page {{$page}} of {{$pages}}"`, `"{{ firstName }} {{lastName}}"`.
 * One scanner for every text that names values by path — a PDF's template text, a printed
 * form's header and footer, a builder rename that follows a field into such text — so they agree
 * on what a placeholder is: two braces, a path with no brace in it, two braces; the whitespace
 * inside the braces is not part of the path. A brace that opens no placeholder is literal text.
 *
 * Two kinds of name, told apart by a `$` sigil a field's id cannot hold: a bare path always reads
 * a field of the form by value path (`{{applicant.email}}`, and `{{page}}` reads a field at
 * `page`), and a `$` name is one the renderer supplies (`{{$page}}`, `{{$row.qty}}`,
 * {@link RENDERER_KEYWORDS}, {@link RENDERER_SCOPES}).
 */

/** A run of literal text, or a placeholder's path (trimmed). */
export type PlaceholderPiece = { text: string } | { path: string };

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Adds `text` to the end of `pieces`, joined to a literal run already there; an empty one adds nothing. */
export function appendText<T extends object>(pieces: Array<T | { text: string }>, text: string): void {
  if (text.length === 0) {
    return;
  }
  const last = pieces[pieces.length - 1];
  if (last && "text" in last) {
    last.text += text;
  } else {
    pieces.push({ text });
  }
}

/**
 * `template` as literal runs and placeholders, in order. Adjacent literal text is one run and an
 * empty run is left out, so `""` is `[]`.
 */
export function scanPlaceholders(template: string): PlaceholderPiece[] {
  const pieces: PlaceholderPiece[] = [];
  let cursor = 0;
  PLACEHOLDER.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PLACEHOLDER.exec(template)) !== null) {
    appendText(pieces, template.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    pieces.push({ path: match[1]!.trim() });
  }
  appendText(pieces, template.slice(cursor));
  return pieces;
}

/** Whether `text` holds any placeholder at all. */
export function hasPlaceholders(text: string): boolean {
  PLACEHOLDER.lastIndex = 0;
  return PLACEHOLDER.test(text);
}

/**
 * `template` with each placeholder's path (trimmed, as {@link scanPlaceholders} reads it) handed
 * to `rewrite`: a new path takes the old one's place inside the same braces and spacing, `null`
 * takes the whole placeholder out, and the rest is kept byte for byte. `template` itself when
 * nothing changes.
 */
export function rewritePlaceholders(template: string, rewrite: (path: string) => string | null): string {
  let changed = false as boolean;
  const next = template.replace(PLACEHOLDER, (whole: string, inner: string) => {
    const path = inner.trim();
    const rewritten = rewrite(path);
    if (rewritten === path) {
      return whole;
    }
    changed = true;
    if (rewritten === null) {
      return "";
    }
    // The path holds no brace, so its first occurrence past the opening braces is the path itself.
    const at = whole.indexOf(path, 2);
    return whole.slice(0, at) + rewritten + whole.slice(at + path.length);
  });
  return changed ? next : template;
}

/** The sigil that opens a name the renderer supplies rather than a field's value path. */
export const RENDERER_SIGIL = "$";

/**
 * The bare names the renderer supplies (without the sigil): the page counters (`$page` and
 * `$pageNumber` alike, `$pages` and `$pageCount` alike), a repeat's row counters, and a printed
 * header's or footer's `$title` and `$date`. Which of them a surface reads is the surface's own.
 */
export const RENDERER_KEYWORDS: readonly string[] = [
  "page",
  "pages",
  "pageNumber",
  "pageCount",
  "rowNumber",
  "rowIndex",
  "rowCount",
  "title",
  "date"
];

/**
 * The scopes a `$` name reads into (without the sigil and the dot): the host's context
 * (`$host.role`), the host's receipt (`$receipt.reference`), a repeat's entry (`$row.qty`) and an
 * enclosing entry by its collection path (`$ancestor.orders.ref`).
 */
export const RENDERER_SCOPES: readonly string[] = ["host", "receipt", "row", "ancestor"];

/** Whether a placeholder's path is a name the renderer supplies (`$page`, `$row.qty`), never a field. */
export function isRendererPlaceholder(path: string): boolean {
  return path.startsWith(RENDERER_SIGIL);
}

/**
 * The renderer's name a bare `path` used to spell before those names took the `$` sigil
 * (`page` → `$page`, `row.qty` → `$row.qty`), for a note that says a bare placeholder naming no
 * field may mean it; `undefined` for any other path.
 */
export function rendererSpellingOf(path: string): string | undefined {
  if (RENDERER_KEYWORDS.includes(path)) {
    return RENDERER_SIGIL + path;
  }
  const dot = path.indexOf(".");
  return dot > 0 && dot < path.length - 1 && RENDERER_SCOPES.includes(path.slice(0, dot))
    ? RENDERER_SIGIL + path
    : undefined;
}
