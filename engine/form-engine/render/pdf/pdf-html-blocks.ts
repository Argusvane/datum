/**
 * An `html` component's sanitized markup as PDF blocks: paragraphs, headings and lists of
 * styled runs, the entities decoded as a browser decodes them.
 */
import type { PdfBlock, PdfHeadingBlock, PdfListBlock, PdfListItem, PdfTextRun } from "./pdf-document.js";
import type { PdfRenditionContext } from "./pdf-renditions.js";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] === "#") {
      const code = entity[1]?.toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      // As a browser decodes it: NUL, a surrogate or a number past U+10FFFF is the replacement character.
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "\uFFFD";
    }
    // Own names only: `&constructor;` is no entity, and the table's prototype holds no words.
    const name = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(ENTITIES, name) ? (ENTITIES[name] ?? whole) : whole;
  });
}

/** Tags that end the paragraph they meet; everything inside them is text for the next one. */
const PARAGRAPH_TAGS = new Set([
  "p",
  "div",
  "section",
  "article",
  "header",
  "footer",
  "blockquote",
  "pre",
  "table",
  "caption",
  "tr",
  "td",
  "th",
  "figure",
  "figcaption",
  "hr"
]);

interface HtmlList {
  ordered: boolean;
  items: PdfListItem[];
  /** The item being filled, its runs so far. */
  current: PdfTextRun[] | undefined;
  /** The last item's `<li>` is still open after a list nested in it closed: text that follows is that item's. */
  resume: boolean;
}

/**
 * Authored HTML as blocks: paragraphs, headings, bulleted and numbered lists (one
 * level of nesting), with `strong`/`b` and `em`/`i` as bold and italic runs, `a` as a run in
 * the link colour, and `br` as a line break. Any other tag loses itself and keeps its text.
 * The engine sanitized the markup already.
 */
export function htmlToPdfBlocks(html: string, context: PdfRenditionContext): PdfBlock[] {
  const blocks: PdfBlock[] = [];
  const lists: HtmlList[] = [];
  let runs: PdfTextRun[] = [];
  let heading: PdfHeadingBlock["level"] | undefined;
  let bold = 0;
  let italic = 0;
  let link: string | undefined;

  const target = (): PdfTextRun[] => {
    const list = lists[lists.length - 1];
    if (list) {
      list.current ??= [];
      return list.current;
    }
    return runs;
  };
  const trimRuns = (list: PdfTextRun[]): PdfTextRun[] => {
    const out = list.map((run) => ({ ...run }));
    if (out.length > 0) {
      out[0]!.text = out[0]!.text.replace(/^\s+/, "");
      out[out.length - 1]!.text = out[out.length - 1]!.text.replace(/\s+$/, "");
    }
    return out.filter((run) => run.text !== "");
  };
  const flushParagraph = (): void => {
    const kept = trimRuns(runs);
    runs = [];
    if (kept.length === 0) {
      heading = undefined;
      return;
    }
    if (heading !== undefined) {
      blocks.push({
        id: context.nextId("h"),
        kind: "heading",
        componentId: context.model.id,
        level: heading,
        runs: kept
      });
      heading = undefined;
    } else {
      blocks.push({ id: context.nextId("p"), kind: "paragraph", componentId: context.model.id, runs: kept, role: "P" });
    }
  };
  const endItem = (): void => {
    const list = lists[lists.length - 1];
    if (!list) {
      return;
    }
    const resume = list.resume;
    list.resume = false;
    if (list.current === undefined) {
      return;
    }
    const kept = trimRuns(list.current);
    list.current = undefined;
    const last = list.items[list.items.length - 1];
    // An item opened by text before any `<li>`, or a nested list's host: the runs join the item.
    if (last && last.runs.length === 0) {
      last.runs = kept;
    } else if (last && resume) {
      // Text after a nested list, inside the same `<li>`: a line of the item's own.
      last.runs = kept.length > 0 ? [...last.runs, { text: "\n" }, ...kept] : last.runs;
    } else if (kept.length > 0) {
      list.items.push({ runs: kept });
    }
  };
  const openItem = (): void => {
    const list = lists[lists.length - 1];
    if (!list) {
      return;
    }
    endItem();
    list.items.push({ runs: [] });
    list.current = [];
  };
  const endList = (): void => {
    // The list's own open item ends with it, before the list is closed.
    endItem();
    const list = lists.pop();
    if (!list) {
      return;
    }
    const items = list.items.filter((item) => item.runs.length > 0 || (item.blocks && item.blocks.length > 0));
    if (items.length === 0) {
      return;
    }
    const block: PdfListBlock = {
      id: context.nextId("list"),
      kind: "list",
      componentId: context.model.id,
      ordered: list.ordered,
      items
    };
    const parent = lists[lists.length - 1];
    if (parent) {
      // A list inside an item nests under it.
      const host = parent.items[parent.items.length - 1];
      if (host) {
        if (parent.current !== undefined) {
          host.runs = trimRuns(parent.current);
          parent.current = undefined;
          parent.resume = true;
        }
        host.blocks = [...(host.blocks ?? []), block];
      } else {
        parent.items.push({ runs: [], blocks: [block] });
      }
    } else {
      blocks.push(block);
    }
  };
  const pushText = (raw: string): void => {
    const text = decodeEntities(raw).replace(/\s+/g, " ");
    if (text === "") {
      return;
    }
    const list = target();
    const previous = list[list.length - 1];
    const style = {
      ...(bold > 0 ? { bold: true } : {}),
      ...(italic > 0 ? { italic: true } : {}),
      ...(link !== undefined ? { link } : {})
    };
    if (previous && previous.bold === style.bold && previous.italic === style.italic && previous.link === style.link) {
      previous.text += text;
    } else {
      list.push({ text, ...style });
    }
  };

  const pattern = /<\/?([a-z][a-z0-9]*)\b([^>]*)>/gi;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    pushText(html.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    const closing = match[0].startsWith("</");
    const tag = match[1]!.toLowerCase();
    const attributes = match[2] ?? "";
    const headingMatch = /^h([1-6])$/.exec(tag);
    if (headingMatch) {
      if (lists.length === 0) {
        flushParagraph();
        heading = closing ? undefined : (Number(headingMatch[1]) as PdfHeadingBlock["level"]);
      }
      continue;
    }
    switch (tag) {
      case "br": {
        // A break joins the run it interrupts, so ".\nThen" stays one run of one style.
        const list = target();
        const previous = list[list.length - 1];
        if (previous && !previous.bold && !previous.italic && previous.link === undefined) {
          previous.text += "\n";
        } else {
          list.push({ text: "\n" });
        }
        break;
      }
      case "ul":
      case "ol":
        if (closing) {
          endList();
        } else {
          if (lists.length === 0) {
            flushParagraph();
          }
          lists.push({ ordered: tag === "ol", items: [], current: undefined, resume: false });
        }
        break;
      case "li":
        if (closing) {
          endItem();
        } else {
          openItem();
        }
        break;
      case "strong":
      case "b":
        bold = Math.max(0, bold + (closing ? -1 : 1));
        break;
      case "em":
      case "i":
        italic = Math.max(0, italic + (closing ? -1 : 1));
        break;
      case "a": {
        if (closing) {
          link = undefined;
        } else {
          const href = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attributes);
          link = decodeEntities(href?.[1] ?? href?.[2] ?? href?.[3] ?? "").trim() || undefined;
        }
        break;
      }
      default:
        if (PARAGRAPH_TAGS.has(tag) && lists.length === 0) {
          flushParagraph();
        } else if (PARAGRAPH_TAGS.has(tag)) {
          // A block tag inside a list item separates its lines.
          target().push({ text: "\n" });
        }
        break;
    }
  }
  pushText(html.slice(cursor));
  while (lists.length > 0) {
    endList();
  }
  flushParagraph();
  return blocks;
}
