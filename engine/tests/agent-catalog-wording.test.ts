import { describe, expect, it } from "vitest";

import { agentBuilder, contactRequestController, okOf, uiStub } from "./fixtures/agent-builder.js";

/**
 * The host's translation catalog is the site's data: the `languages` tool names the languages
 * it fills and never returns its wording. The builder's reads still worded component labels
 * through it in the builder's language: `get_form`'s rows and the Languages rows' `component`.
 * They now word labels through the form's own translations alone.
 */

const CATALOG_WORDING = "Courriel (catalogue du site)";

function catalogued() {
  const controller = contactRequestController();
  controller.setOptions({ locale: "fr-CA" });
  controller.setTranslationCatalog({ "fr-CA": { components: { email: { label: CATALOG_WORDING } } } } as never);
  return agentBuilder({ controller, ui: uiStub() });
}

describe("the site's catalog wording in the builder's reads", () => {
  it("is not get_form's label for a component, in either detail", async () => {
    const builder = catalogued();
    // The canvas does word the label through the catalog: the label it hides is really there.
    expect(JSON.stringify(builder.controller.translatableTexts())).toContain(CATALOG_WORDING);
    for (const detail of ["outline", "full"]) {
      const form = okOf(await builder.execute("get_form", { detail }));
      expect(JSON.stringify(form), detail).not.toContain(CATALOG_WORDING);
      expect((form.nodes as Array<{ id: string; label: string }>).find((node) => node.id === "email")?.label).toBe("Email");
    }
  });

  it("is not a Languages row's component, nor found by a search for it", async () => {
    const builder = catalogued();
    const texts = okOf(await builder.execute("languages", { action: "texts" }));
    expect(JSON.stringify(texts)).not.toContain(CATALOG_WORDING);
    const found = okOf<{ texts: unknown[] }>(await builder.execute("languages", { action: "texts", search: "catalogue du site" }));
    expect(found.texts).toEqual([]);
  });
});
