/**
 * How the translations of the PDF layouts' texts follow the form. A text block's text, a
 * signature's caption and a template mapping's or area's fill are translated with the `{{path}}`
 * placeholders their default has (the index's `translation-pdf-text`), so each translation follows
 * what its default follows: a rename and a move of data by the same rule
 * (`renamePlaceholderPaths`), and a removal that clears its references by losing the same
 * placeholders. One as fresh as its default was stays fresh: its fingerprint becomes the new
 * default's.
 */
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import {
  isStale,
  sourceHash,
  writeTranslation,
  writeTranslationEntry,
  type FormTranslations
} from "../../core/localization/translations.js";
import { isRecord } from "../../core/util/values.js";
import { collectPdfReferences } from "./collect-pdf.js";
import { collectTranslationTextReferences } from "./collect-translation-texts.js";

/** Each PDF text's default that takes placeholders, by its translation address (`[layout, list, key, property]`). */
function pdfTextDefaults(pdf: PdfConfiguration | undefined): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const layouts = isRecord(pdf) && Array.isArray(pdf.layouts) ? (pdf.layouts as unknown[]) : [];
  for (const reference of collectPdfReferences(pdf)) {
    const { layout, binding } = reference.site;
    if (reference.kind === "pdf-text" && reference.target.type === "template" && layout?.kind === "generated") {
      out.set(
        JSON.stringify([layout.id, "nodes", reference.site.nodeId, reference.site.property]),
        reference.target.text
      );
    } else if (
      reference.kind === "pdf-source-template" &&
      reference.target.type === "template" &&
      binding !== undefined &&
      layout !== undefined
    ) {
      const declared = (layouts[layout.index] as Record<string, unknown>)[binding.list] as unknown[];
      const entry = declared[binding.index] as Record<string, unknown>;
      const key = binding.list === "fields" ? entry.pdfField : entry.id;
      if (typeof key === "string") {
        out.set(JSON.stringify([layout.id, binding.list, key, "text"]), reference.target.text);
      }
    }
  }
  return out;
}

/**
 * `map` with every translated PDF text that `pdf` says takes placeholders rewritten by `rewrite`
 * (a text in, the text it becomes out; `where` says whose text it is: the layout, the list —
 * `nodes` for a generated layout's node, `fields` or `areas` for a template's — and the node's id
 * or the binding's key), as its default is by the same rewrite: a translation left
 * blank goes, and one as fresh as a plain default was stays fresh. The same map when none
 * changes.
 */
export function rewritePdfTextTranslations(
  map: FormTranslations | undefined,
  pdf: PdfConfiguration | undefined,
  rewrite: (text: string, where: { layoutId: string; list: string; key: string }) => string
): FormTranslations | undefined {
  const references = collectTranslationTextReferences(map, pdf);
  if (references.length === 0) {
    return map;
  }
  const defaults = pdfTextDefaults(pdf);
  let next = map;
  for (const reference of references) {
    if (reference.target.type !== "template" || typeof reference.target.text !== "string") {
      continue;
    }
    const [locale, , layoutId, list, key, property] = reference.site.path as string[];
    const text = reference.target.text;
    const where = { layoutId: layoutId!, list: list!, key: key! };
    const worded = rewrite(text, where);
    if (worded === text) {
      continue;
    }
    const address = { kind: "pdf" as const, owner: layoutId!, path: [list!, key!, property!] };
    if (worded.trim() === "") {
      next = writeTranslation(next, locale!, address, "", "");
      continue;
    }
    const before = defaults.get(JSON.stringify([layoutId, list, key, property]));
    const stored = sourceOf(next, reference.site.path);
    const fresh = typeof before === "string" && stored !== undefined && !isStale({ text, source: stored }, before);
    next = writeTranslationEntry(next, locale!, address, {
      text: worded,
      source: fresh ? sourceHash(rewrite(before as string, where)) : (stored ?? "")
    });
  }
  return next;
}

/** The `source` of the translation entry whose `text` sits at `path` in `map`. */
function sourceOf(map: FormTranslations | undefined, path: readonly (string | number)[]): string | undefined {
  let cursor: unknown = map;
  for (const segment of path.slice(0, -1)) {
    cursor = isRecord(cursor) ? cursor[segment as string] : undefined;
  }
  return isRecord(cursor) && typeof cursor.source === "string" ? cursor.source : undefined;
}
