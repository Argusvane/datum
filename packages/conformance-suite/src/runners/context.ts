import { BASE_FORM_ID } from "../fixtures/base-form.js";
import { buildRoot, resolveGenerators } from "../fixtures/builders.js";
import type { Fixture, VectorInput } from "../vectors/schema.js";

/**
 * The validation context a `values` input stands for. The program runner sends it to the program, and
 * the parity runner gives the kernel and the program this one object, so any difference those two
 * show is the engines', never the inputs'.
 */
export function valuesContext(
  fixture: Fixture,
  input: Extract<VectorInput, { kind: "values" }>
): Record<string, unknown> {
  const context: Record<string, unknown> = {
    formId: BASE_FORM_ID,
    values: resolveGenerators(input.values),
    locale: "locale" in input ? input.locale : "en",
    form: input.formPatch !== undefined ? input.formPatch(buildRoot(fixture)) : buildRoot(fixture)
  };
  if (input.externalData !== undefined) {
    context["externalData"] = resolveGenerators(input.externalData);
  }
  if (input.translations !== undefined) {
    context["translations"] = input.translations;
  }
  if (input.catalog !== undefined) {
    context["catalog"] = input.catalog;
  }
  if (input.kinds !== undefined) {
    context["kinds"] = input.kinds;
  }
  if (input.today !== undefined) {
    context["today"] = input.today;
  }
  if (input.hostContext !== undefined) {
    context["hostContext"] = input.hostContext;
  }
  if (input.document !== undefined) {
    context["document"] = input.document;
  }
  if (input.journey !== undefined) {
    context["journey"] = input.journey;
  }
  if (input.logLevel !== undefined) {
    context["logLevel"] = input.logLevel;
  }
  if (input.rowsCap !== undefined) {
    context["rowsCap"] = input.rowsCap;
  }
  if (input.choiceOptions !== undefined) {
    context["choiceOptions"] = input.choiceOptions;
  }
  if (fixture.policy?.formulaErrors !== undefined) {
    context["formulaErrors"] = fixture.policy.formulaErrors;
  }
  if (fixture.policy?.riskyPatterns !== undefined) {
    context["riskyPatterns"] = fixture.policy.riskyPatterns;
  }
  if (fixture.policy?.unknownFields !== undefined) {
    context["unknownFields"] = fixture.policy.unknownFields;
  }
  if (fixture.snapshot !== undefined) {
    context["optionSnapshot"] = fixture.snapshot;
  }
  return context;
}
