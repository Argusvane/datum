/**
 * The definition <datum-form-builder> reads back: the seed it was given, with what each side
 * authored written over it in place.
 */
import type {
  DatumBuilderElement,
  FormDefinition,
  JourneyBuilderMode,
  JourneyConfiguration,
  PdfBuilderMode,
  PdfConfiguration
} from "@argusvane/datum-engine";

import { DEFAULT_FORM_IDENTITY } from "../support.js";

/**
 * The definition as authored, from every side: the form's builder, the PDF side's mode and the
 * Journeys side's, over `seed`. Without a builder it is the seed itself. `pdfAsLoaded`, when
 * given, stands in for the PDF side's block (the saved baseline's declared layouts).
 */
export function composeDefinition(
  seed: FormDefinition,
  builder: DatumBuilderElement | undefined,
  pdfMode: Pick<PdfBuilderMode, "pdfConfiguration"> | undefined,
  journeyMode: Pick<JourneyBuilderMode, "journeyConfiguration"> | undefined,
  pdfAsLoaded?: PdfConfiguration
): FormDefinition {
  if (!builder) {
    return seed;
  }
  // The seed's keys in the seed's order, each side's own written over it in place — a key the
  // seed lacked goes last — so a definition read back before anything is edited is the one
  // given, byte for byte, and a host saving it on load writes no spurious diff.
  // The identity as authored on the Form panel's Identity section, over whatever else the
  // seed carried (metadata, accessibility) that the builder does not edit.
  const definition: FormDefinition = { ...seed, ...(builder.identity ?? {}), root: builder.value };
  // A definition handed over without an identity (or with one that is not text) reads back with
  // the default one, as the attribute and `src` routes fill it, never as a blank id.
  for (const key of ["id", "version", "schemaVersion"] as const) {
    if (typeof definition[key] !== "string") {
      definition[key] = DEFAULT_FORM_IDENTITY[key];
    }
  }
  const localization = builder.localization;
  if (localization) {
    // The seed's own object while the builder holds the same locales, which it may keep with
    // their keys in another order.
    definition.localization =
      seed.localization && sameData(localization, seed.localization) ? seed.localization : localization;
  } else {
    delete definition.localization;
  }
  // The form's translations: the seed's own object while the builder holds the same
  // map, and nothing once the last language is removed, as the localization goes with it.
  const translations = builder.controller.translations();
  if (translations) {
    definition.translations =
      seed.translations && sameData(translations, seed.translations) ? seed.translations : translations;
  } else {
    delete definition.translations;
  }
  // The form's `kinds` map: the engine type each plugin or binding type it uses reads
  // as, so validation, the sandbox and the PDF treat a `gcds-date` as a date with none of the
  // binding's code. The seed's own object while nothing changes it.
  const kinds = builder.controller.definitionKinds(seed.kinds);
  if (kinds) {
    definition.kinds = kinds;
  } else {
    delete definition.kinds;
  }
  const pdf = pdfAsLoaded ?? pdfMode?.pdfConfiguration ?? seed.pdf;
  // No layout, no block: a host prints such a form from the form itself.
  if (pdf && (pdf.layouts?.length ?? 0) > 0) {
    definition.pdf = pdf;
  } else {
    delete definition.pdf;
  }
  // The form's scenarios: the seed's own object while the builder holds the same
  // block, and nothing once they are all removed, as the localization goes with its last locale.
  const tests = builder.tests;
  if (tests) {
    definition.tests = seed.tests && sameData(tests, seed.tests) ? seed.tests : tests;
  } else {
    delete definition.tests;
  }
  // The Journeys side's block once it is on: the seed's own object until a journey is edited,
  // and nothing once the journeys are edited down to none — never the seed's again.
  const journey = journeyMode ? journeyMode.journeyConfiguration : seed.journey;
  if (journey !== undefined) {
    definition.journey = journey;
  } else {
    delete definition.journey;
  }
  return definition;
}

/** Whether two JSON values hold the same data, whatever order their objects' keys are in. */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameData(item, b[index]))
    );
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return false;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && sameData(left[key], right[key]))
  );
}

/** `definition` with its `journey` block replaced, in place when it had one; `undefined` drops the key. */
export function withJourney(definition: FormDefinition, journey: JourneyConfiguration | undefined): FormDefinition {
  if (journey !== undefined) {
    return { ...definition, journey };
  }
  const { journey: _dropped, ...rest } = definition;
  return rest;
}
