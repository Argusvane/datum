import { describe, expect, it } from "vitest";

import { agentBuilder, contactRequestController, okOf, refusalOf, uiStub } from "../fixtures/agent-builder.js";
import { tryPage } from "../fixtures/agent-builder-try-fakes.js";

/**
 * The host's translation catalog is the site's data: the `languages` tool names the languages
 * it fills and never returns its wording. The builder's reads still worded component labels
 * through it in the builder's language: `get_form`'s rows and the Languages rows' `component`.
 * They now word labels through the form's own translations alone. So does `try_it`: its fields,
 * the labels its refusals and problems name, a choice's display and the Check's problems.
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
      expect((form.nodes as Array<{ id: string; label: string }>).find((node) => node.id === "email")?.label).toBe(
        "Email"
      );
    }
  });

  it("is not a Languages row's component, nor found by a search for it", async () => {
    const builder = catalogued();
    const texts = okOf(await builder.execute("languages", { action: "texts" }));
    expect(JSON.stringify(texts)).not.toContain(CATALOG_WORDING);
    const found = okOf<{ texts: unknown[] }>(
      await builder.execute("languages", { action: "texts", search: "catalogue du site" })
    );
    expect(found.texts).toEqual([]);
  });
});

const CATALOG_TOPIC = "Sujet (catalogue du site)";
const CATALOG_OPTION = "Soutien (catalogue du site)";
const CATALOG_REQUIRED = "Obligatoire (catalogue du site)";

/** Try it over a preview whose host catalog words the email and topic labels, an option and the required message. */
function triedWithCatalog(focusedPath?: string) {
  const page = tryPage({ tryIt: { trying: true, ...(focusedPath !== undefined ? { focusedPath } : {}) } });
  page.tryIt.runtime.setTranslationCatalog({
    en: {
      components: {
        email: { label: CATALOG_WORDING },
        topic: { label: CATALOG_TOPIC, options: { support: { label: CATALOG_OPTION } } }
      },
      texts: { messages: { required: CATALOG_REQUIRED } }
    }
  } as never);
  return page;
}

describe("the site's catalog wording in try_it", () => {
  it("is not a tried field's label or a choice's display", async () => {
    const page = triedWithCatalog();
    okOf(await page.builder.execute("try_it", { action: "fill", answers: { topic: "support" } }));
    const read = okOf<{ fields: Array<{ componentId: string; label: string; display?: string }> }>(
      await page.builder.execute("try_it", { action: "read" })
    );
    const text = JSON.stringify(read);
    for (const wording of [CATALOG_WORDING, CATALOG_TOPIC, CATALOG_OPTION]) {
      expect(text).not.toContain(wording);
    }
    expect(read.fields.find((field) => field.componentId === "email")?.label).toBe("Email");
    expect(read.fields.find((field) => field.componentId === "topic")).toMatchObject({
      label: "Topic",
      display: "Support"
    });
  });

  it("is not in what a fill writes, refuses or finds", async () => {
    const page = triedWithCatalog();
    const filled = okOf(
      await page.builder.execute("try_it", { action: "fill", answers: { topic: "Support", email: null } })
    );
    const text = JSON.stringify(filled);
    for (const wording of [CATALOG_WORDING, CATALOG_TOPIC, CATALOG_OPTION, CATALOG_REQUIRED]) {
      expect(text).not.toContain(wording);
    }
    expect(filled).toMatchObject({
      written: [{ path: "topic", value: "support", display: "Support", matched: "label" }, { path: "email" }]
    });
    expect(filled.problems).toEqual([
      { path: "email", componentId: "email", label: "Email", message: "Email is required." }
    ]);
    const typing = triedWithCatalog("email");
    const refused = refusalOf(
      await typing.builder.execute("try_it", { action: "fill", answers: { email: "ana@example.org" } })
    );
    expect(JSON.stringify(refused)).not.toContain(CATALOG_WORDING);
    expect(refused.details).toMatchObject({
      refused: [{ path: "email", code: "field-in-use", message: "The person is typing in Email." }]
    });
  });

  it("is not in the problems a Check reports, though the panel words them through it", async () => {
    const page = triedWithCatalog();
    page.tryIt.state.checkOutcome = {
      problems: [
        {
          componentId: "email",
          label: CATALOG_WORDING,
          message: CATALOG_REQUIRED,
          own: { label: "Email", message: "This field is required" }
        },
        { componentId: "full_name", label: "Full name", message: "This field is required" }
      ],
      server: "off"
    };
    const checked = okOf(await page.builder.execute("try_it", { action: "check" }));
    expect(JSON.stringify(checked)).not.toContain("catalogue du site");
    expect(checked.problems).toEqual([
      { path: "email", componentId: "email", label: "Email", message: "This field is required" },
      { path: "full_name", componentId: "full_name", label: "Full name", message: "This field is required" }
    ]);
  });
});
