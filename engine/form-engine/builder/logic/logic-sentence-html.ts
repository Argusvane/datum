/**
 * A rule's sentence as the Logic surface draws it: the tokens the model words it in
 * (`logic-model.ts`) as one string, or as markup, each token its own piece.
 */
import { esc } from "../web-component/builder-shared.js";
import type { LogicToken } from "./logic-types.js";

/** The sentence as one string: the tokens carry their own spaces (logic-model.ts). */
export function sentenceText(tokens: readonly LogicToken[]): string {
  return tokens
    .map((token) => token.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Each token its own piece, trimmed: the card lays them out with a gap of its own. A comma or
 * semicolon that opens a token (the cases' ", otherwise" and "; ") attaches to the piece before
 * it, so the gap never comes before the mark: inside a word, or wrapped with a chip.
 */
export function sentenceHtml(tokens: readonly LogicToken[], separator = ""): string {
  const pieces: string[] = [];
  for (const token of tokens) {
    const text = token.text.trim();
    if (text === "") {
      continue;
    }
    const mark = /^[,;]/.exec(text)?.[0];
    if (mark !== undefined && pieces.length > 0) {
      pieces[pieces.length - 1] = withMark(pieces[pieces.length - 1]!, mark);
      const rest = text.slice(mark.length).trim();
      if (rest !== "") {
        pieces.push(tokenHtml({ ...token, text: rest }));
      }
      continue;
    }
    pieces.push(tokenHtml({ ...token, text }));
  }
  return pieces.join(separator);
}

function tokenHtml(token: LogicToken): string {
  switch (token.kind) {
    case "verb":
      return `<span class="verb">${esc(token.text)}</span>`;
    case "word":
      return `<span class="word">${esc(token.text)}</span>`;
    case "expression":
      return `<code class="ref-chip token--expr">${esc(token.text)}</code>`;
    case "field":
      return `<span class="ref-chip token--field${token.unknown ? " token--unknown" : ""}"${token.unknown ? ` title="${esc(token.text)}"` : ""}>${esc(token.text)}</span>`;
    default:
      return `<span class="ref-chip token--${token.kind}">${esc(token.text)}</span>`;
  }
}

/** `piece` with a punctuation mark attached: inside a plain word, or wrapped with a chip. */
function withMark(piece: string, mark: string): string {
  if (piece.startsWith('<span class="word">') || piece.startsWith('<span class="verb">')) {
    return `${piece.slice(0, -"</span>".length)}${esc(mark)}</span>`;
  }
  return `<span class="with-mark">${piece}${esc(mark)}</span>`;
}
