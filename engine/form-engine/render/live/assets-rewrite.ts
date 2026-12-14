/**
 * A composed stylesheet parsed and its rules rewritten in place for a shadow root: the page's
 * selectors made to name the host, page-only declarations dropped, `rem` lengths scaled, and the
 * `@font-face` rules taken out for the document's font sheet: the third of the steps the module
 * comment of `assets.ts` lists (`assets.ts` re-exports what it exported of these).
 */
import { resolveUrls, skipOpaque } from "./assets-compose.js";
import { AssetLoadError } from "./assets-errors.js";

// ── Rewriting the parsed rules for a shadow root ───────────────────────────────────────────

/** How a sheet's rules are rewritten; part of every cache key. */
export interface RewriteOptions {
  /**
   * `rem` lengths become `calc(n * var(--datum-rem))` when set: the root font size in px the
   * design system's sheet expects, and the one the host page has.
   */
  rem?: { expected: number; actual: number };
}

/** The ratio a rem is scaled by, or undefined when no rewrite is needed. */
export function remRatio(options: RewriteOptions): number | undefined {
  const rem = options.rem;
  if (!rem || !(rem.expected > 0) || !(rem.actual > 0) || rem.expected === rem.actual) {
    return undefined;
  }
  return Math.round((rem.expected / rem.actual) * 1e6) / 1e6;
}

export function rewriteKey(options: RewriteOptions): string {
  const ratio = remRatio(options);
  return ratio === undefined ? "" : `rem=${ratio}`;
}

/** Splits on commas outside parentheses, brackets and strings. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length;) {
    const skipped = skipOpaque(text, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    const c = text[i];
    if (c === "(" || c === "[") {
      depth += 1;
    } else if (c === ")" || c === "]") {
      depth -= 1;
    } else if (c === "," && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
    i += 1;
  }
  parts.push(text.slice(from));
  return parts;
}

/** Index of the bracket that closes the one at `open`. */
function closingBracket(text: string, open: number): number {
  const opener = text[open] as string;
  const closer = opener === "[" ? "]" : ")";
  let depth = 0;
  for (let i = open; i < text.length;) {
    const skipped = skipOpaque(text, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    if (text[i] === opener) {
      depth += 1;
    } else if (text[i] === closer && (depth -= 1) === 0) {
      return i;
    }
    i += 1;
  }
  return text.length - 1;
}

/** The length of the compound selector `text` opens with. */
function compoundLength(text: string): number {
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    if (/\s|[>+~,]/.test(c)) {
      break;
    }
    if (c === "[" || c === "(") {
      i = closingBracket(text, i) + 1;
      continue;
    }
    if (c === '"' || c === "'") {
      i = skipOpaque(text, i);
      continue;
    }
    i += 1;
  }
  return i;
}

const NAME_CHAR = /[-_a-zA-Z0-9\u00a0-\uffff\\]/;

/** The page element a compound opens with (`html`, `body`, `:root`), and what follows it in the compound. */
function pageElementOf(compound: string): { element: string; rest: string } | undefined {
  const match = /^(html|body|:root)/i.exec(compound);
  if (!match || NAME_CHAR.test(compound[match[0].length] ?? "")) {
    return undefined;
  }
  return { element: match[0].toLowerCase(), rest: compound.slice(match[0].length) };
}

/** `:host` with what qualified the page element: `.x[y]:not(z)` -> `:host(.x[y]:not(z))`, a pseudo-element kept after it. */
function hostOf(rest: string): string {
  const pseudo = rest.indexOf("::");
  const inner = pseudo < 0 ? rest : rest.slice(0, pseudo);
  const after = pseudo < 0 ? "" : rest.slice(pseudo);
  return `:host${inner ? `(${inner})` : ""}${after}`;
}

/** `:root` -> `:host` outside strings (it never matches in a shadow tree; `:host` is its stand-in there). */
function rootAsHost(text: string): string {
  let out = "";
  for (let i = 0; i < text.length;) {
    const skipped = skipOpaque(text, i);
    if (skipped !== i) {
      out += text.slice(i, skipped);
      i = skipped;
      continue;
    }
    if (text.startsWith(":root", i) && !NAME_CHAR.test(text[i + 5] ?? "")) {
      out += ":host";
      i += 5;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

/** One selector of a list: its leading page element (and an `html body` pair) as the host. */
function rewriteSelector(selector: string): { text: string; pageOnly: boolean } {
  const lead = /^(\s*)/.exec(selector)?.[1] ?? "";
  const body = selector.slice(lead.length);
  const compound = body.slice(0, compoundLength(body));
  const first = pageElementOf(compound);
  if (!first) {
    // `:where(html)`, `:is(:root, body)`: the page inside a leading `:where()`/`:is()` names the
    // host too, kept inside it so the selector's specificity stays what the sheet chose.
    const functional = /^:(where|is)\(/i.exec(compound);
    if (functional) {
      const open = functional[0].length - 1;
      const close = closingBracket(compound, open);
      const inner = rewriteSelectorList(compound.slice(open + 1, close));
      const after = compound.slice(close + 1);
      const tail = body.slice(compound.length);
      return {
        text: `${lead}${functional[0]}${inner.text})${rootAsHost(after)}${rootAsHost(tail)}`,
        pageOnly: inner.pageOnly && after === "" && tail.trim() === ""
      };
    }
    return { text: lead + rootAsHost(body), pageOnly: false };
  }
  let consumed = first.element.length + first.rest.length;
  let rest = first.rest;
  // `html body …` / `html > body …`: the two page elements are one host here.
  if (first.element !== "body") {
    const between = /^(\s*>?\s*)/.exec(body.slice(consumed))?.[1] ?? "";
    const next = body.slice(consumed + between.length);
    const second = between !== "" ? pageElementOf(next.slice(0, compoundLength(next))) : undefined;
    if (second && second.element === "body") {
      consumed += between.length + second.element.length + second.rest.length;
      rest += second.rest;
    }
  }
  const tail = body.slice(consumed);
  return {
    text: lead + hostOf(rootAsHost(rest)) + rootAsHost(tail),
    pageOnly: rest === "" && tail.trim() === "" && first.element !== ":root"
  };
}

/**
 * A selector list with every selector that opens with the page made to name the shadow host:
 * `:root`, `html` and `body` match nothing in a shadow tree. A qualified page element keeps its
 * qualifier on the host (`:root[data-theme=dark]` -> `:host([data-theme=dark])`,
 * `body.modal-open` -> `:host(.modal-open)`, `html[dir=rtl] .x` -> `:host([dir=rtl]) .x`).
 * `pageOnly` when every selector is a bare `html` or `body`.
 */
export function rewriteSelectorList(selectors: string): { text: string; pageOnly: boolean } {
  const parts = splitTopLevel(selectors).map(rewriteSelector);
  return { text: parts.map((part) => part.text).join(","), pageOnly: parts.every((part) => part.pageOnly) };
}

/**
 * What a page's bare `html` and `body` rules say about the page itself, not about what is in it:
 * scrolling, overflow, height, margins. On the form's host they would do harm (USWDS's
 * `body { overflow-x: hidden }` makes the host its own formatting context, so the first field's
 * margin no longer collapses through it). Face, colour, line height and background stay: they
 * are what a page hands down.
 */
const PAGE_ONLY_PROPERTIES = [
  "overflow",
  "overflow-x",
  "overflow-y",
  "overscroll-behavior",
  "overscroll-behavior-x",
  "overscroll-behavior-y",
  "scroll-behavior",
  "height",
  "min-height",
  "max-height",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left"
] as const;

const REM_LENGTH = /(^|[^\w.\\-])([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)rem(?![\w-])/gi;

/** `rem` lengths in a declaration block's text as multiples of `var(--datum-rem)`; strings and `url()`s untouched. */
export function remAsVariable(declarations: string): string {
  let out = "";
  let from = 0;
  const flush = (to: number): void => {
    out += declarations
      .slice(from, to)
      .replace(REM_LENGTH, (_match, before: string, number: string) => `${before}calc(${number} * var(--datum-rem))`);
  };
  for (let i = 0; i < declarations.length;) {
    const skipped = skipOpaque(declarations, i);
    if (skipped !== i) {
      flush(i);
      out += declarations.slice(i, skipped);
      from = i = skipped;
      continue;
    }
    if (/^url\(/i.test(declarations.slice(i, i + 4))) {
      flush(i);
      const close = declarations.indexOf(")", i);
      const end = close < 0 ? declarations.length : close + 1;
      out += declarations.slice(i, end);
      from = i = end;
      continue;
    }
    i += 1;
  }
  flush(declarations.length);
  return out;
}

/** The rules of a sheet or of a rule that holds rules (grouping, nested). */
interface RuleList {
  readonly cssRules: CSSRuleList;
  deleteRule(index: number): void;
}

const ruleName = (rule: CSSRule): string => (rule as { constructor?: { name?: string } }).constructor?.name ?? "";

/** CSSRule.type numbers, read where the constructor's name is not the standard one. */
const FONT_FACE_RULE_TYPE = 5;
const STYLE_RULE_TYPE = 1;

function isFontFace(rule: CSSRule): boolean {
  return ruleName(rule) === "CSSFontFaceRule" || rule.type === FONT_FACE_RULE_TYPE;
}

function isStyleRule(rule: CSSRule): rule is CSSStyleRule {
  return (
    (ruleName(rule) === "CSSStyleRule" || rule.type === STYLE_RULE_TYPE) &&
    typeof (rule as CSSStyleRule).selectorText === "string"
  );
}

function styleOf(rule: CSSRule): CSSStyleDeclaration | undefined {
  const style = (rule as { style?: unknown }).style;
  return typeof style === "object" && style !== null && typeof (style as CSSStyleDeclaration).cssText === "string"
    ? (style as CSSStyleDeclaration)
    : undefined;
}

function childRules(rule: CSSRule): RuleList | undefined {
  const holder = rule as unknown as Partial<RuleList>;
  return holder.cssRules !== undefined && typeof holder.deleteRule === "function" ? (holder as RuleList) : undefined;
}

/** Rewrites `list` in place (see the module comment); the `@font-face` rules it held, in order. */
function rewriteRules(list: RuleList, ratio: number | undefined, faces: string[]): void {
  for (let i = 0; i < list.cssRules.length;) {
    const rule = list.cssRules[i] as CSSRule;
    if (isFontFace(rule)) {
      faces.push(rule.cssText);
      list.deleteRule(i);
      continue;
    }
    if (isStyleRule(rule)) {
      const { text, pageOnly } = rewriteSelectorList(rule.selectorText);
      if (text !== rule.selectorText) {
        rule.selectorText = text;
      }
      if (pageOnly) {
        for (const property of PAGE_ONLY_PROPERTIES) {
          rule.style.removeProperty(property);
        }
      }
    }
    if (ratio !== undefined) {
      const style = styleOf(rule);
      if (style) {
        const before = style.cssText;
        const after = remAsVariable(before);
        if (after !== before) {
          style.cssText = after;
        }
      }
    }
    const children = childRules(rule);
    if (children) {
      rewriteRules(children, ratio, faces);
    }
    i += 1;
  }
}

type SheetConstructor = new (options?: { baseURL?: string }) => CSSStyleSheet;

function sheetConstructorOf(doc: Document): SheetConstructor {
  const view = doc.defaultView as (Window & { CSSStyleSheet?: SheetConstructor }) | null;
  const made =
    view?.CSSStyleSheet ??
    (typeof CSSStyleSheet === "function" ? (CSSStyleSheet as unknown as SheetConstructor) : undefined);
  if (made === undefined || typeof made.prototype.replaceSync !== "function") {
    throw new AssetLoadError(
      "This browser cannot construct stylesheets, so the design system's stylesheets cannot be adopted."
    );
  }
  return made;
}

export function constructSheet(doc: Document, baseURL?: string): CSSStyleSheet {
  const Sheet = sheetConstructorOf(doc);
  if (baseURL !== undefined) {
    try {
      return new Sheet({ baseURL });
    } catch {
      // A browser without the option: every url() is already absolute.
    }
  }
  return new Sheet();
}

/**
 * A stylesheet's composed text parsed and made to work inside a shadow root, in `doc`. The
 * `@font-face` rules it held come back apart: a face declared inside a shadow root is never
 * registered, so they go to the document's font sheet.
 */
export function shadowSheet(
  text: string,
  doc: Document,
  options: RewriteOptions = {},
  baseURL?: string
): { sheet: CSSStyleSheet; faces: string[] } {
  const sheet = constructSheet(doc, baseURL);
  sheet.replaceSync(text);
  const faces: string[] = [];
  rewriteRules(sheet, remRatio(options), faces);
  // A face goes to the document's sheet, which has no base of its own: a relative address in it
  // would be read against the page.
  return { sheet, faces: baseURL === undefined ? faces : faces.map((face) => resolveUrls(face, baseURL)) };
}

/** The `@font-face` rules of a sheet's text, without keeping the sheet, every address resolved against `address`. */
export function fontFacesOf(text: string, doc: Document, address: string): string[] {
  const sheet = constructSheet(doc);
  sheet.replaceSync(text);
  const faces: string[] = [];
  const collect = (list: RuleList): void => {
    for (const rule of Array.from(list.cssRules)) {
      if (isFontFace(rule)) {
        faces.push(resolveUrls(rule.cssText, address));
      } else {
        const children = childRules(rule);
        if (children) {
          collect(children);
        }
      }
    }
  };
  collect(sheet);
  return faces;
}
