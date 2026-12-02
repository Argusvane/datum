/**
 * The reference index's entry point: every reference a form definition and the documents beside
 * it hold, in document order (the form's tree, the journeys, the PDF layouts, the translations),
 * each in the order its own collector reads it. The tests' references are the Tests chunk's
 * (`collect-tests.ts`, which needs the test language's parser), so they are collected only when a
 * caller hands their collector in.
 */
import { collectFormReferences } from "./collect-form.js";
import { collectJourneyReferences } from "./collect-journeys.js";
import { collectPdfReferences } from "./collect-pdf.js";
import { collectTranslationTextReferences } from "./collect-translation-texts.js";
import { collectTranslationReferences } from "./collect-translations.js";
import type { Reference, ReferenceDocument, ReferenceSource } from "./reference-types.js";

/** The documents {@link collectReferences} reads unless told otherwise. */
const ALL: readonly ReferenceDocument[] = ["form", "journeys", "pdf", "translations", "tests"];

/**
 * Every reference `source` holds, document by document, of the `documents` asked for (all of
 * them by default). `tests` collects the scenarios' references when the caller has the Tests
 * chunk's collector at hand; without it a test scenario's references are not read.
 */
export function collectReferences(
  source: ReferenceSource,
  documents: readonly ReferenceDocument[] = ALL,
  tests?: (source: ReferenceSource, out: Reference[]) => void
): Reference[] {
  const out: Reference[] = [];
  if (documents.includes("form")) {
    collectFormReferences(source.root, out);
  }
  if (documents.includes("journeys")) {
    collectJourneyReferences(source.journey, out);
  }
  if (documents.includes("pdf")) {
    collectPdfReferences(source.pdf, out);
  }
  if (documents.includes("translations")) {
    collectTranslationReferences(source.translations, out);
    collectTranslationTextReferences(source.translations, source.pdf, out);
  }
  if (documents.includes("tests") && tests) {
    tests(source, out);
  }
  return out;
}
