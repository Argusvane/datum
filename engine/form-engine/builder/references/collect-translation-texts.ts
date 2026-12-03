/**
 * The references the translations map holds for the PDF layouts' texts that take placeholders: a
 * text block's text, a signature's caption and a template mapping's fill are translated with the
 * `{{path}}` placeholders their default has, so a translation names the paths its default names.
 * Which texts take them is the layout's to say, so the layouts' block is read beside the map.
 * Locale by locale, in the map's order. Kept apart from the map's other references, as it reads
 * the layouts too; `rewrite-translation-texts.ts` follows them.
 */
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import type { FormTranslations } from "../../core/localization/translations.js";
import { isRecord } from "../../core/util/values.js";
import { PDF_TEMPLATE_TEXT_KEYS } from "./collect-pdf.js";
import type { Reference } from "./reference-types.js";

/** The text of a translation entry (`{ text, source }`), if it is one. */
function entryText(value: unknown): string | undefined {
  return isRecord(value) && typeof value.text === "string" ? value.text : undefined;
}

/** Every translated PDF text of `translations` that takes placeholders in `pdf`, appended to `out`. */
export function collectTranslationTextReferences(
  translations: FormTranslations | undefined,
  pdf: PdfConfiguration | undefined,
  out: Reference[] = []
): Reference[] {
  if (!isRecord(translations)) {
    return out;
  }
  const templated = pdfTemplatedTexts(pdf);
  for (const [locale, entries] of Object.entries(translations)) {
    if (!isRecord(entries)) {
      continue;
    }
    if (isRecord(entries.pdf)) {
      for (const [layoutId, owned] of Object.entries(entries.pdf)) {
        if (!isRecord(owned)) {
          continue;
        }
        for (const [list, byKey] of Object.entries(owned)) {
          for (const [key, texts] of Object.entries(isRecord(byKey) ? byKey : {})) {
            for (const [property, entry] of Object.entries(isRecord(texts) ? texts : {})) {
              const text = entryText(entry);
              if (text !== undefined && templated.has(JSON.stringify([layoutId, list, key, property]))) {
                out.push({
                  kind: "translation-pdf-text",
                  site: {
                    document: "translations",
                    path: [locale, "pdf", layoutId, list, key, property, "text"],
                    locale,
                    nodeId: key,
                    property,
                    layout: { id: layoutId, index: -1, kind: undefined }
                  },
                  target: { type: "template", text }
                });
              }
            }
          }
        }
      }
    }
  }
  return out;
}

/** The translation addresses of every PDF text that takes placeholders, as `[layout, list, key, property]` keys. */
function pdfTemplatedTexts(pdf: PdfConfiguration | undefined): Set<string> {
  const keys = new Set<string>();
  const layouts = isRecord(pdf) && Array.isArray(pdf.layouts) ? (pdf.layouts as unknown[]) : [];
  for (const layout of layouts) {
    if (!isRecord(layout) || typeof layout.id !== "string") {
      continue;
    }
    const layoutId = layout.id;
    if (layout.kind === "generated") {
      const stack: unknown[] = [layout.root];
      while (stack.length > 0) {
        const node = stack.pop();
        if (!isRecord(node)) {
          continue;
        }
        const type = typeof node.type === "string" ? node.type : "";
        if (typeof node.id === "string" && Object.prototype.hasOwnProperty.call(PDF_TEMPLATE_TEXT_KEYS, type)) {
          keys.add(JSON.stringify([layoutId, "nodes", node.id, PDF_TEMPLATE_TEXT_KEYS[type]]));
        }
        for (const group of isRecord(node.children) ? Object.values(node.children) : []) {
          if (Array.isArray(group)) {
            stack.push(...group);
          }
        }
      }
      continue;
    }
    for (const list of ["fields", "areas"] as const) {
      for (const binding of Array.isArray(layout[list]) ? (layout[list] as unknown[]) : []) {
        const key = isRecord(binding) ? (list === "fields" ? binding.pdfField : binding.id) : undefined;
        if (
          typeof key === "string" &&
          isRecord(binding) &&
          isRecord(binding.source) &&
          binding.source.kind === "template"
        ) {
          keys.add(JSON.stringify([layoutId, list, key, "text"]));
        }
      }
    }
  }
  return keys;
}
