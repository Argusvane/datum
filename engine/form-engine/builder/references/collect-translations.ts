/**
 * The references the translations map holds. A component's translations are kept under its id
 * (`<locale> › components › <id>`), and a Check answers step's row wording under the id of the
 * component it words (`… › journeys › <journey> › pages › <page> › review › labels › <id>`): those
 * addresses name components. The printed form's header and footer are translated with the
 * `{{path}}` placeholders their default has, so a translation names the paths its default names.
 * Locale by locale, in the map's order. The PDF layouts' translated texts are read apart
 * (`collect-translation-texts.ts`), as which of them take placeholders is the layouts' to say.
 */
import type { FormTranslations } from "../../core/localization/translations.js";
import { isRecord } from "../../core/util/values.js";
import { PRINT_SLOTS } from "./collect-form.js";
import type { Reference } from "./reference-types.js";

/** The text of a translation entry (`{ text, source }`), if it is one. */
export function entryText(value: unknown): string | undefined {
  return isRecord(value) && typeof value.text === "string" ? value.text : undefined;
}

/** Every reference of the translations map, appended to `out`. */
export function collectTranslationReferences(
  translations: FormTranslations | undefined,
  out: Reference[] = []
): Reference[] {
  if (!isRecord(translations)) {
    return out;
  }
  for (const [locale, entries] of Object.entries(translations)) {
    if (!isRecord(entries)) {
      continue;
    }
    if (isRecord(entries.components)) {
      for (const owner of Object.keys(entries.components)) {
        out.push({
          kind: "translation-owner",
          site: { document: "translations", path: [locale, "components", owner], locale },
          target: { type: "component", id: owner }
        });
      }
    }
    if (isRecord(entries.journeys)) {
      for (const [journeyId, journey] of Object.entries(entries.journeys)) {
        for (const [pageId, page] of Object.entries(
          isRecord(journey) && isRecord(journey.pages) ? journey.pages : {}
        )) {
          const labels = isRecord(page) && isRecord(page.review) ? page.review.labels : undefined;
          for (const key of isRecord(labels) ? Object.keys(labels) : []) {
            out.push({
              kind: "translation-review-label",
              site: {
                document: "translations",
                path: [locale, "journeys", journeyId, "pages", pageId, "review", "labels", key],
                locale,
                journey: { id: journeyId, index: -1, valid: true },
                page: { id: pageId, index: -1 }
              },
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
        out.push({
          kind: "translation-print-slot",
          site: {
            document: "translations",
            path: [locale, "form", "print", band, slot, "text"],
            locale,
            property: `print.${band}.${slot}`
          },
          target: { type: "template", text }
        });
      }
    }
  }
  return out;
}
