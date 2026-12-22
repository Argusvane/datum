// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  defineBuilderOverview,
  DATUM_BUILDER_OVERVIEW_TAG,
  type DatumBuilderOverviewElement
} from "../../form-engine/builder/overview/overview-surface.js";
import type { FormTranslations } from "../../form-engine/core/localization/translations.js";
import type { PdfConfiguration } from "../../form-engine/core/schema/pdf-layout.js";
import type { FormDefinition } from "../../form-engine/core/schema/types.js";

/*
 * The PDF overview's language: its sentences are the builder's, and the names inside them (a field in a
 * layout's condition, a layout in a finding) read in the language the form is previewed in, as the
 * card's title does.
 */

defineBuilderOverview();

afterEach(() => {
  document.body.innerHTML = "";
});

const TRANSLATIONS: FormTranslations = {
  fr: {
    components: { country: { label: { text: "Pays", source: "h" } } },
    pdf: { canada: { name: { text: "Copie du Canada", source: "h" } } }
  }
};

const root = {
  type: "pdf-document",
  id: "document",
  configuration: {},
  children: { body: [], header: [], footer: [] }
};
const pdf = {
  layouts: [
    { id: "canada", kind: "generated", name: "Canada copy", when: 'country = "CA"', root },
    { id: "other", kind: "generated", name: "Other", when: 'gone = "x"', root }
  ],
  defaultLayoutId: "canada"
} as unknown as PdfConfiguration;

describe("the PDF overview's words", () => {
  it("name fields and layouts in the previewed language inside the builder's sentences", () => {
    const form = new BuilderController({
      locale: "fr",
      localization: {
        defaultLocale: "en",
        supportedLocales: [
          { code: "en", label: "English" },
          { code: "fr", label: "Français" }
        ]
      },
      translations: TRANSLATIONS,
      initialRoot: {
        id: "root",
        type: "form",
        configuration: {},
        children: { content: [{ id: "country", type: "text", configuration: { label: "Country" } }] }
      }
    });
    const element = document.createElement(DATUM_BUILDER_OVERVIEW_TAG) as DatumBuilderOverviewElement;
    document.body.append(element);
    element.definition = () => ({ id: "claim", version: "1", root: form.snapshot(), pdf }) as unknown as FormDefinition;
    element.controller = form;
    element.section = "pdf";
    const card = element.shadowRoot!.querySelector(".out-card")!;
    expect(card.querySelector("strong")!.textContent).toBe("Copie du Canada");
    expect(card.querySelector(".muted")!.textContent).toBe("Generated · default · when Pays is CA");
    expect(card.querySelector("[data-overview-problem]")!.textContent).toContain("Copie du Canada");
  });
});
