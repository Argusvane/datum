/**
 * A stylesheet fetched and composed as text: fetched once per page per `(url, integrity)`, every
 * relative address resolved against the sheet's own, and its leading `@import`s inlined under
 * their conditions (`assets.ts` re-exports what it exported of these).
 */
import { absolute, AssetLoadError } from "./assets-errors.js";
import { messageOf } from "../core/thrown.js";

// ── Fetching and composing a sheet's text ──────────────────────────────────────────────────

/** Fetched text by `(url, integrity)`, with its `url()`s resolved: never fetched twice on a page. */
/** A fetched sheet's text and the address it was finally served from, after any redirect. */
interface FetchedText {
  text: string;
  base: string;
}

const fetchedTexts = new Map<string, Promise<FetchedText>>();

export const keyOf = (...parts: ReadonlyArray<string | undefined>): string =>
  parts.map((part) => part ?? "").join("\u0000");

/** The deepest `@import` chain followed; a deeper one is an error, not a silent cut. */
const IMPORT_DEPTH = 16;

async function fetchText(address: string, integrity: string | undefined, importedBy?: string): Promise<FetchedText> {
  const what = importedBy === undefined ? `Stylesheet ${address}` : `Stylesheet ${address} (imported by ${importedBy})`;
  if (typeof fetch !== "function") {
    throw new AssetLoadError(`${what} could not be fetched: this page has no fetch().`, address);
  }
  let response: Response;
  try {
    response = await fetch(address, integrity !== undefined ? { integrity } : {});
  } catch (thrown) {
    const integrityNote = integrity !== undefined ? ", and that its integrity matches" : "";
    throw new AssetLoadError(
      `${what} could not be fetched (${messageOf(thrown)}). Check it is served from this page's origin or from an origin that allows CORS${integrityNote}.`,
      address
    );
  }
  if (!response.ok) {
    throw new AssetLoadError(`${what} answered ${response.status}.`, address);
  }
  // A redirected sheet's relative addresses are relative to where it was served, as a <link>'s are.
  const base = typeof response.url === "string" && response.url !== "" ? response.url : address;
  try {
    return { text: resolveUrls(await response.text(), base), base };
  } catch (thrown) {
    throw new AssetLoadError(`${what} could not be read (${messageOf(thrown)}).`, address);
  }
}

function fetchedText(address: string, integrity: string | undefined, importedBy?: string): Promise<FetchedText> {
  const key = keyOf(address, integrity);
  let text = fetchedTexts.get(key);
  if (!text) {
    text = fetchText(address, integrity, importedBy);
    fetchedTexts.set(key, text);
    // Forgotten on failure, so a corrected server or a retry is not answered from it.
    text.catch(() => {
      if (fetchedTexts.get(key) === text) {
        fetchedTexts.delete(key);
      }
    });
  }
  return text;
}

/** An address that stands on its own: a scheme (`data:`, `blob:`, `https:`), protocol-relative, or a fragment. */
const STANDS_ALONE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
/** A character of a CSS name: what the function name before a `(` is made of. */
const FUNCTION_NAME_CHAR = /[-\w\\\u0080-￿]/;
/** The functions whose strings are addresses as a `url()` is. */
const IMAGE_SET = new Set(["image-set", "-webkit-image-set"]);

/** `path` resolved against `address`, or undefined when it stands on its own or is no address. */
function resolvedPath(path: string, address: string): string | undefined {
  const trimmed = path.trim();
  if (trimmed === "" || STANDS_ALONE.test(trimmed)) {
    return undefined;
  }
  try {
    return new URL(trimmed, address).href;
  } catch {
    return undefined;
  }
}

/** The name of the function whose `(` is at `open`, lowercased; empty for a bare parenthesis. */
function functionNameBefore(text: string, open: number): string {
  let from = open;
  while (from > 0 && FUNCTION_NAME_CHAR.test(text[from - 1] as string)) {
    from -= 1;
  }
  return text.slice(from, open).toLowerCase();
}

/**
 * Every relative address resolved against `address`: a `url()` (any case, quoted or not) and a
 * string inside `image-set()`. One that stands on its own is left as it is, and nothing inside a
 * comment or a string (a `content` naming `url(x)`) is touched.
 */
export function resolveUrls(text: string, address: string): string {
  let out = "";
  let copied = 0;
  /** The functions open around the scan, innermost last. */
  const open: string[] = [];
  for (let i = 0; i < text.length;) {
    const c = text[i] as string;
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || text.startsWith("/*", i)) {
      const end = skipOpaque(text, i);
      const closed = text[end - 1] === c && end - i >= 2;
      if (c !== "/" && closed && IMAGE_SET.has(open[open.length - 1] ?? "")) {
        const resolved = resolvedPath(text.slice(i + 1, end - 1), address);
        if (resolved !== undefined) {
          out += `${text.slice(copied, i)}${c}${resolved}${c}`;
          copied = end;
        }
      }
      i = end;
      continue;
    }
    if (c === "(") {
      const name = functionNameBefore(text, i);
      if (name === "url") {
        // A url() runs to its own parenthesis: a quoted address may hold one, a bare one cannot.
        let at = i + 1;
        while (at < text.length && /\s/.test(text[at] as string)) {
          at += 1;
        }
        const quote = text[at] === '"' || text[at] === "'" ? (text[at] as string) : "";
        const pathEnd = quote !== "" ? skipOpaque(text, at) : text.indexOf(")", at);
        const close = quote !== "" ? text.indexOf(")", pathEnd) : pathEnd;
        if (close < 0) {
          break;
        }
        const path = quote !== "" ? text.slice(at + 1, pathEnd - 1) : text.slice(at, close);
        const wellFormed = quote !== "" ? text.slice(pathEnd, close).trim() === "" : !/[\s'"(]/.test(path.trim());
        const resolved = wellFormed ? resolvedPath(path, address) : undefined;
        if (resolved !== undefined) {
          out += `${text.slice(copied, i - name.length)}url(${quote}${resolved}${quote})`;
          copied = close + 1;
        }
        i = close + 1;
        continue;
      }
      open.push(name);
    } else if (c === ")") {
      open.pop();
    }
    i += 1;
  }
  return copied === 0 ? text : out + text.slice(copied);
}

/** Index just past the comment or string starting at `at`, or `at` when neither starts there. */
export function skipOpaque(text: string, at: number): number {
  if (text.startsWith("/*", at)) {
    const end = text.indexOf("*/", at + 2);
    return end < 0 ? text.length : end + 2;
  }
  const quote = text[at];
  if (quote === '"' || quote === "'") {
    let i = at + 1;
    while (i < text.length && text[i] !== quote) {
      i += text[i] === "\\" ? 2 : 1;
    }
    return Math.min(i + 1, text.length);
  }
  return at;
}

/** Index just past the `;` that ends the statement starting at `at` (strings, comments and `url(...)` skipped). */
function statementEnd(text: string, at: number): number {
  let depth = 0;
  for (let i = at; i < text.length;) {
    const skipped = skipOpaque(text, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    if (/^url\(/i.test(text.slice(i, i + 4))) {
      // An unquoted url may hold a semicolon (a Google Fonts address does): to its parenthesis.
      const close = text.indexOf(")", i);
      i = close < 0 ? text.length : close + 1;
      continue;
    }
    const c = text[i];
    if (c === "(" || c === "[") {
      depth += 1;
    } else if (c === ")" || c === "]") {
      depth -= 1;
    } else if (c === ";" && depth <= 0) {
      return i + 1;
    } else if (c === "{" && depth <= 0) {
      return -1;
    }
    i += 1;
  }
  return text.length;
}

interface LeadingImport {
  target: string;
  conditions: string;
}

interface LeadingImports {
  /**
   * The `@layer a, b;` statements and the imports, in the order the sheet has them: a layer
   * statement fixes the layer order where it stands, so one after an import names its layers
   * after the imported one's.
   */
  prelude: Array<{ layer: string } | LeadingImport>;
  /** The imports alone, in order. */
  imports: LeadingImport[];
  /** The text after the imports. */
  rest: string;
}

const IMPORT_TARGET = /^@import\s*(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)|"([^"]*)"|'([^']*)')([\s\S]*);$/i;

/**
 * The `@import` rules a sheet opens with. Only those count: an `@import` after any other rule is
 * invalid CSS, and one inside a comment or a string is not a rule at all.
 */
export function leadingImports(text: string): LeadingImports {
  const prelude: LeadingImports["prelude"] = [];
  const imports: LeadingImport[] = [];
  let at = 0;
  for (;;) {
    while (at < text.length && /\s/.test(text[at] as string)) {
      at += 1;
    }
    if (text.startsWith("/*", at)) {
      at = skipOpaque(text, at);
      continue;
    }
    const keyword = /^@([-\w]+)/.exec(text.slice(at, at + 32))?.[1]?.toLowerCase();
    if (keyword !== "charset" && keyword !== "import" && keyword !== "layer") {
      break;
    }
    const end = statementEnd(text, at);
    if (end < 0) {
      // `@layer name { ... }`, a block: the rules have started.
      break;
    }
    const statement = text.slice(at, end).trim();
    if (keyword === "layer") {
      prelude.push({ layer: statement });
    } else if (keyword === "import") {
      const match = IMPORT_TARGET.exec(statement);
      if (match) {
        const target = [match[1], match[2], match[3], match[4], match[5]].find((part) => part !== undefined) ?? "";
        const found = { target: target.trim(), conditions: (match[6] ?? "").trim() };
        prelude.push(found);
        imports.push(found);
      }
    }
    at = end;
  }
  return { prelude, imports, rest: text.slice(at) };
}

/**
 * An `@import`'s conditions as the at-rules that wrap the imported text, outermost first:
 * `layer` / `layer(name)`, then `supports(...)`, then the media query list. Imported text is
 * inlined, so the conditions the import named must hold over it still.
 */
export function importWrappers(conditions: string): { open: string; close: string } {
  let rest = conditions.trim();
  const open: string[] = [];
  const layer = /^layer(?:\(\s*([^)]*?)\s*\))?(?=\s|$|supports\()/i.exec(rest);
  if (layer) {
    open.push(layer[1] ? `@layer ${layer[1]}{` : "@layer{");
    rest = rest.slice(layer[0].length).trim();
  }
  if (/^supports\(/i.test(rest)) {
    // The condition runs to the parenthesis that closes `supports(`.
    let depth = 0;
    let at = "supports".length;
    for (; at < rest.length; at += 1) {
      if (rest[at] === "(") {
        depth += 1;
      } else if (rest[at] === ")" && (depth -= 1) === 0) {
        break;
      }
    }
    const condition = rest.slice("supports(".length, at).trim();
    open.push(`@supports (${condition}){`);
    rest = rest.slice(at + 1).trim();
  }
  if (rest !== "") {
    open.push(`@media ${rest}{`);
  }
  return { open: open.join(""), close: "}".repeat(open.length) };
}

/**
 * A stylesheet's text with its `@import`s inlined under their conditions, every `url()` absolute.
 * An import that cannot be fetched fails the sheet; one that imports a sheet already on its own
 * chain is skipped, as a browser skips it.
 */
export async function composedCss(
  address: string,
  integrity: string | undefined,
  chain: readonly string[] = []
): Promise<string> {
  const { text, base } = await fetchedText(address, integrity, chain[chain.length - 1]);
  const { prelude, imports, rest } = leadingImports(text);
  if (imports.length === 0) {
    return text;
  }
  if (chain.length >= IMPORT_DEPTH) {
    throw new AssetLoadError(`Stylesheet ${address} imports sheets more than ${IMPORT_DEPTH} deep.`, address);
  }
  const onChain = [...chain, address];
  // Each import's text stands where the import stood, among the layer statements around it.
  const inlined = await Promise.all(
    prelude.map(async (item) => {
      if ("layer" in item) {
        return item.layer;
      }
      const { target, conditions } = item;
      const imported = absolute(target, base);
      if (onChain.includes(imported)) {
        return "";
      }
      const css = await composedCss(imported, undefined, onChain);
      const { open, close } = importWrappers(conditions);
      return open === "" ? css : `${open}\n${css}\n${close}`;
    })
  );
  return [...inlined, rest].join("\n");
}

/** Forgets every fetched text. For tests (`resetAssetCaches`). */
export function resetFetchedTexts(): void {
  fetchedTexts.clear();
}
