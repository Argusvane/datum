// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { languageCodeIssue, languageCodeProblem } from "../../form-engine/builder/controller/language-edits.js";
import {
  DATUM_BUILDER_TAG_NAME,
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { LocalizationConfiguration } from "../../form-engine/core/schema/types.js";
import { kernelStructureLimits } from "../../form-engine/core/expressions/definition-structure.js";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the builder's definition budget", () => {
  it("holds the controller's paste and duplicate to the budget the host gives the element", () => {
    defineDatumBuilderElement();
    const element = document.createElement(DATUM_BUILDER_TAG_NAME) as DatumBuilderElement;
    document.body.append(element);
    const budget = (extra: number) => ({ size: 10 + extra, limit: 100 });
    element.embedBudget = budget;
    expect(element.controller.definitionBudget).toBe(budget);
    element.embedBudget = undefined;
    expect(element.controller.definitionBudget).toBeUndefined();
  });
});

describe("the most languages a form may have", () => {
  const withLocales = (count: number): LocalizationConfiguration => ({
    defaultLocale: "l0",
    supportedLocales: Array.from({ length: count }, (_, index) => ({ code: `l${index}`, label: `L${index}` }))
  });

  it("refuses one more language past the kernel's cap, in the panel's terms and the agent's", () => {
    const max = kernelStructureLimits().locales;
    expect(languageCodeIssue("fr", withLocales(max))).toEqual({ code: "tooMany", max });
    expect(languageCodeProblem("fr", withLocales(max))).toMatch(String(max));
    expect(languageCodeIssue("fr", withLocales(max - 1))).toBeUndefined();
  });
});
