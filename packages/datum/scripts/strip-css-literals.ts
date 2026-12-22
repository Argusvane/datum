import MagicString from "magic-string";
// TypeScript 7 ships no JavaScript compiler API (only `typescript/unstable/*`); the AST walk below
// reads the last release that has one, installed under this alias beside the tsc the package builds with.
import ts from "typescript-api";
import type { Plugin } from "vite";

/**
 * Strips comments and the whitespace CSS does not need from the CSS the engine keeps in template
 * literals, at build time and on the source, never on bundle text.
 *
 * The engine writes its shadow-root CSS as template literals (`wrapperStyles()`, `DATUM_STYLES`,
 * `PROPERTIES_STYLES`, …) with long explanatory comments. esbuild minifies the code around them but
 * cannot see inside a string, so every comment and every indented line shipped: about 47 KB of
 * comments and 14 KB of indentation in `datum-builder.js`, 16 KB and 3 KB in `datum-form.js`.
 *
 * Why the source and not the bundle: in the bundle, `/*` also opens code (`"image/*"`, accept
 * lists, regular expressions), and the two largest `/* … *\/` spans in the builder bundle are code.
 * Here each literal is found by the TypeScript parser, so only template-literal text is touched,
 * and only in a literal that reads as CSS:
 *
 * - once its comments are gone it has a rule block (`{ … }`) and at least one `name: value;`
 *   declaration;
 * - it holds no markup (`<tag`, `</`, `<!`) and no script (`=>`, `function`, `return`, `const`,
 *   `let`, `import`, `def`);
 * - a comment counts only when `/*` starts the text or follows whitespace or one of `;{}(,`, and
 *   ends inside the same piece of text, never across a `${…}`;
 * - every `;` ends a declaration (`name: value`, the name possibly a substitution) or an at-rule
 *   (`@import …;`), every string, comment and `url(…)` closes, and only whitespace, substitutions
 *   and comments follow the last `}`: prose that names a call in braces
 *   (`end_session { undo: true }`) after a clause ending in `;`, or that holds an apostrophe, or
 *   that goes on after the braces, is not CSS.
 *
 * In such a literal each comment is dropped and the whitespace CSS does not need goes (compactCss):
 * all of it around `{`, `}`, `;`, `,` and `>` and after a `:`, and the `;` before a `}`; every
 * other run of whitespace becomes one space, so a descendant combinator, a value list
 * (`1px solid`), a `calc()` operator and a media query's `and (` keep theirs. Strings, comments
 * and `url(…)` are copied as written, also when one runs across a `${…}`. At a piece's edge the
 * text on the other side is a substitution the plugin cannot see, so the whitespace there stays
 * (as one space) unless punctuation on this side makes it unneeded. A literal holding a backslash
 * (a CSS escape, or a JavaScript one whose meaning the scan would have to follow) only has its
 * comments dropped and its line-broken whitespace made one line break. Literals that fail any
 * test are left exactly as written. The source map is kept (magic-string), so a bundle still maps
 * back to every line of the engine.
 *
 * Tests that read the engine's source read `src` files, not bundles, and run without this
 * plugin (it applies to `vite build` only).
 */

const COMMENT = /(^|[\s;{}(,])\/\*[\s\S]*?\*\//g;
const MARKUP = /<[a-zA-Z!/]/;
const SCRIPT = /=>|\bfunction\b|\breturn\b|\bconst\b|\blet\b|\bimport\b|\bdef\b/;
const RULE_BLOCK = /\{[^{}]*\}/;
const DECLARATION = /(^|[\s;{])-{0,2}[a-zA-Z][\w-]*\s*:\s*[^;{}]+;/;

/** A literal's pieces of text, raw as written, with where each sits in the file. */
export interface Piece {
  start: number;
  end: number;
  raw: string;
}

function piecesOf(node: ts.TemplateLiteral, text: string, file: ts.SourceFile): Piece[] {
  const piece = (part: ts.TemplateLiteralLikeNode, open: number, close: number): Piece => {
    const start = part.getStart(file) + open;
    const end = part.end - close;
    return { start, end, raw: text.slice(start, end) };
  };
  if (ts.isNoSubstitutionTemplateLiteral(node)) return [piece(node, 1, 1)];
  return [
    piece(node.head, 1, 2),
    ...node.templateSpans.map((span) => piece(span.literal, 1, ts.isTemplateTail(span.literal) ? 1 : 2))
  ];
}

/** CSS whitespace (a no-break space is not: it is part of a name). */
const SPACE = /[ \t\n\r\f]/;
/** Stands for a substitution where the statement test reads a literal's pieces as one text. */
const HOLE = "\0";
/** What a `;` may end: nothing, an at-rule, or a declaration, any of them after substitutions. */
const STATEMENT = /^[\s\0]*(?:$|@|-{0,2}[a-zA-Z_\0][\w\0-]*\s*:)/;
/** A `url(` whose address is not quoted (or is a substitution): its text runs to the `)` as written. */
const BARE_URL = /^url\(\s*(?:[^\s"')]|$)/i;

type Opaque = '"' | "'" | "comment" | "url";

/** What closes each run of text that CSS copies as written. */
const CLOSE: Record<Opaque, string> = { '"': '"', "'": "'", comment: "*/", url: ")" };

/** Where a run of text that CSS copies as written (a string, a comment, an unquoted `url(…)`) ends, or -1. */
function opaqueEnd(text: string, at: number, kind: Opaque): number {
  const close = CLOSE[kind];
  const found = text.indexOf(close, at);
  return found < 0 ? -1 : found + close.length;
}

/** The run of text CSS copies as written that starts at `at`, if one does. */
function opaqueAt(text: string, at: number): { kind: Opaque; open: number } | undefined {
  const c = text[at];
  if (c === '"' || c === "'") return { kind: c, open: 1 };
  if (c === "/" && text[at + 1] === "*") return { kind: "comment", open: 2 };
  if ((c === "u" || c === "U") && BARE_URL.test(text.slice(at, at + 64))) return { kind: "url", open: 4 };
  return undefined;
}

/**
 * Whether every `;` in the text (outside strings, comments and `url(…)`) ends a declaration or an
 * at-rule, every string, comment and `url(…)` closes, and nothing but whitespace, substitutions and
 * comments follows the last `}`. Prose fails it: a clause before a `;` is no `name: value`, an
 * apostrophe opens a string that never closes, and a sentence goes on after the braces it names.
 */
function statementsReadAsCss(text: string): boolean {
  let start = 0;
  // Whether text other than whitespace, a substitution or a comment came after the last `}`.
  let trailing = false;
  for (let i = 0; i < text.length; i += 1) {
    const opaque = opaqueAt(text, i);
    if (opaque) {
      const end = opaqueEnd(text, i + opaque.open, opaque.kind);
      if (end < 0) return false;
      if (opaque.kind !== "comment") trailing = true;
      i = end - 1;
      continue;
    }
    const c = text[i] as string;
    if (c === "}") {
      start = i + 1;
      trailing = false;
      continue;
    }
    if (c === "{") start = i + 1;
    else if (c === ";") {
      if (!STATEMENT.test(text.slice(start, i))) return false;
      start = i + 1;
    }
    if (c !== HOLE && !SPACE.test(c)) trailing = true;
  }
  return !trailing;
}

/** Whether a literal (its pieces, comments already removed) reads as CSS. */
export function readsAsCss(pieces: readonly string[]): boolean {
  const joined = pieces.join(" ");
  return (
    RULE_BLOCK.test(joined) &&
    DECLARATION.test(joined) &&
    !MARKUP.test(joined) &&
    !SCRIPT.test(joined) &&
    statementsReadAsCss(pieces.join(HOLE))
  );
}

/** Punctuation that never needs whitespace beside it. */
const TIGHT = new Set(["{", "}", ";", ",", ">"]);

type Token = { kind: "space" } | { kind: "char"; text: string } | { kind: "opaque"; text: string };

/**
 * The pieces of a CSS literal, comments dropped and the whitespace CSS does not need removed (see
 * the module comment). The pieces are read in order, so a string, comment or `url(…)` that a
 * `${…}` splits is still copied as written.
 */
export function compactCssPieces(raws: readonly string[]): string[] {
  const bare = raws.map((raw) => raw.replace(COMMENT, "$1"));
  if (bare.some((piece) => piece.includes("\\"))) return bare.map((piece) => piece.replace(/[ \t]*\n\s*/g, "\n"));
  let open: Opaque | undefined;
  return bare.map((piece) => {
    const tokens: Token[] = [];
    let i = 0;
    while (i < piece.length) {
      if (open) {
        const end = opaqueEnd(piece, i, open);
        const stop = end < 0 ? piece.length : end;
        tokens.push({ kind: "opaque", text: piece.slice(i, stop) });
        if (end >= 0) open = undefined;
        i = stop;
        continue;
      }
      const opaque = opaqueAt(piece, i);
      if (opaque) {
        tokens.push({ kind: "opaque", text: piece.slice(i, i + opaque.open) });
        open = opaque.kind;
        i += opaque.open;
        continue;
      }
      const c = piece[i] as string;
      if (SPACE.test(c)) {
        while (i < piece.length && SPACE.test(piece[i] as string)) i += 1;
        tokens.push({ kind: "space" });
        continue;
      }
      tokens.push({ kind: "char", text: c });
      i += 1;
    }
    const charOf = (token: Token | undefined): string | undefined => (token?.kind === "char" ? token.text : undefined);
    let out = "";
    tokens.forEach((token, k) => {
      if (token.kind !== "space") {
        const after = tokens[k + 1]?.kind === "space" ? tokens[k + 2] : tokens[k + 1];
        if (!(token.kind === "char" && token.text === ";" && charOf(after) === "}")) out += token.text;
        return;
      }
      const before = charOf(tokens[k - 1]);
      const after = charOf(tokens[k + 1]);
      if ((before !== undefined && (TIGHT.has(before) || before === ":")) || (after !== undefined && TIGHT.has(after)))
        return;
      out += " ";
    });
    return out;
  });
}

/** A CSS literal with no substitution, compacted as compactCssPieces does. */
export function compactCss(raw: string): string {
  return compactCssPieces([raw])[0] as string;
}

export interface StripResult {
  code: string;
  map: ReturnType<MagicString["generateMap"]>;
  /** Literals rewritten, and bytes saved, for the build log. */
  literals: number;
  saved: number;
}

/** A CSS literal the plugin rewrites: its pieces as written and as compacted, and its line. */
export interface CssLiteral {
  pieces: Piece[];
  compacted: string[];
  line: number;
}

/** The literals in one TypeScript module that read as CSS and that compaction changes. */
export function cssLiteralsOf(code: string, id: string): CssLiteral[] {
  if (!code.includes("`")) return [];
  const file = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found: CssLiteral[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      const pieces = piecesOf(node, code, file);
      if (readsAsCss(pieces.map((p) => p.raw.replace(COMMENT, "$1")))) {
        const compacted = compactCssPieces(pieces.map((p) => p.raw));
        if (compacted.some((next, index) => next !== pieces[index]?.raw)) {
          found.push({ pieces, compacted, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** Rewrites the CSS literals in one TypeScript module; `undefined` when nothing changes. */
export function stripCssLiterals(code: string, id: string): StripResult | undefined {
  const found = cssLiteralsOf(code, id);
  if (found.length === 0) return undefined;
  const out = new MagicString(code);
  let saved = 0;
  for (const { pieces, compacted } of found) {
    for (const [index, p] of pieces.entries()) {
      const next = compacted[index] as string;
      if (next === p.raw) continue;
      if (p.end > p.start) out.overwrite(p.start, p.end, next);
      saved += p.raw.length - next.length;
    }
  }
  return { code: out.toString(), map: out.generateMap({ hires: true, source: id }), literals: found.length, saved };
}

/** The engine's own source and this repository's packages, themes and plugins; never node_modules. */
const OWN_SOURCE = /\/(engine\/form-engine|(?:packages|themes|plugins)\/[\w-]+\/src)\/.*\.ts$/;

/** Whether the plugin reads a module at this path (a module id without its query). */
export function isOwnSource(path: string): boolean {
  return OWN_SOURCE.test(path) && !path.includes("/node_modules/") && !path.endsWith(".d.ts");
}

export function stripCssLiteralsPlugin(): Plugin {
  let literals = 0;
  let saved = 0;
  return {
    name: "datum:strip-css-literals",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      const path = id.split("?")[0] ?? id;
      if (!isOwnSource(path)) return null;
      const result = stripCssLiterals(code, path);
      if (!result) return null;
      literals += result.literals;
      saved += result.saved;
      return { code: result.code, map: result.map };
    },
    buildEnd() {
      if (literals > 0) this.info(`compacted ${literals} CSS literals, ${saved} bytes of comments and whitespace`);
    }
  };
}
