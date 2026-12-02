/**
 * The references the translations map holds. A component's translations are kept under its id
 * (`<locale> › components › <id>`), and a Check answers step's row wording under the id of the
 * component it words (`… › journeys › <journey> › pages › <page> › review › labels › <id>`): those
 * addresses name components. The printed form's header and footer and a PDF layout's text blocks,
 * signature captions and template fills are translated with the `{{path}}` placeholders their
 * default has, so a translation names the paths its default names. Locale by locale, in the
 * map's order.
 *
 * Which PDF texts take placeholders is the layout's to say (a `pdf-text`'s text, a
 * `pdf-signature`'s caption, a template mapping's fill), so the layouts' block is read beside
 * the map.
 */
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import type { FormTranslations } from "../../core/localization/translations.js";
import { isRecord } from "../../core/util/values.js";
import { PRINT_SLOTS } from "./collect-form.js";
import { PDF_TEMPLATE_TEXT_KEYS } from "./collect-pdf.js";
import type { Reference } from "./reference-types.js";

/** The text of a translation entry (`{ text, source }`), if it is one. */
function entryText(value: unknown): string | undefined {
  return isRecord(value) && typeof value.text === "string" ? value.text : undefined;
}

/** Every reference of the translations map, appended to `out`. */
export function collectTranslationReferences(translations: FormTranslations | undefined, pdf: PdfConfiguration | undefined, out: Reference[] = []): Reference[] {
  if (!isRecord(translations)) {
    return out;
  }
  const templated = pdfTemplatedTexts(pdf);
  for (const [locale, entries] of Object.entries(translations)) {
    if (!isRecord(entries)) {
      continue;
    }
    if (isRecord(entries.components)) {
      for (const owner of Object.keys(entries.components)) {
        out.push({ kind: "translation-owner", site: { document: "translations", path: [locale, "components", owner], locale }, target: { type: "component", id: owner } });
      }
    }
    if (isRecord(entries.journeys)) {
      for (const [journeyId, journey] of Object.entries(entries.journeys)) {
        for (const [pageId, page] of Object.entries(isRecord(journey) && isRecord(journey.pages) ? journey.pages : {})) {
          const labels = isRecord(page) && isRecord(page.review) ? page.review.labels : undefined;
          for (const key of isRecord(labels) ? Object.keys(labels) : []) {
            out.push({
              kind: "translation-review-label",
              site: { document: "translations", path: [locale, "journeys", journeyId, "pages", pageId, "review", "labels", key], locale, journey: { id: journeyId, index: -1, valid: true }, page: { id: pageId, index: -1 } },
              target: { type: "component", id: key }
            });
          }
        }
      }
    }
    const print = isRecord(entries.form) && isRecord(entries.form.print) ? entries.form.print : undefined;
    for (const { band, slot } of print ? PRINT_SLOTS : []) {
      const region = print![band];
      const text = entryText(isRecord(region) ? region[slot] : undefined);
      if (text !== undefined) {
        out.push({ kind: "translation-print-slot", site: { document: "translations", path: [locale, "form", "print", band, slot, "text"], locale, property: `print.${band}.${slot}` }, target: { type: "template", text } });
      }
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
                  site: { document: "translations", path: [locale, "pdf", layoutId, list, key, property, "text"], locale, nodeId: key, property, layout: { id: layoutId, index: -1, kind: undefined } },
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
        if (typeof key === "string" && isRecord(binding) && isRecord(binding.source) && binding.source.kind === "template") {
          keys.add(JSON.stringify([layoutId, list, key, "text"]));
        }
      }
    }
  }
  return keys;
}
