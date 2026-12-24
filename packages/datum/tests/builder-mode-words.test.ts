import { afterEach, describe, expect, it } from "vitest";

import { sourceHash, type FormDefinition } from "@argusvane/datum-engine";
import type { BuilderTextCatalog } from "../../../engine/form-engine/builder/logic/builder-texts.js";
import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { modesReady, sampleDefinition, until } from "./helpers.js";

/**
 * The builder's language in its two designers, their controllers, their overviews and the
 * inspector: `textLocale` (absent: English) and `textCatalog` word them, and the language the form
 * is previewed in words the form's content alone, whichever way the two differ.
 */

const CATALOG: BuilderTextCatalog = {
  fr: {
    "shell.workspace.logic": "Logique",
    "journey.mode.view.map": "Carte",
    "journey.designer.palette.page": "Étape",
    "journey.designer.page.ref": "Étape {number} · {name}",
    "journey.mode.settings.label": "Réglages du parcours",
    "journey.mode.settings.title": "Les parcours",
    "journey.preview.title": "Parcours",
    "journey.preview.note.server": "Aucune étape n'interroge le serveur.",
    "pdf.bar.preview": "Aperçu PDF",
    "pdf.add.custom": "Mise en page personnalisée",
    "pdfComponent.palette.text": "Texte",
    "pdf.finding.defaultConditional": "Le défaut a une condition.",
    "pdf.unusable.one": "{count} mise en page inutilisable. {list}",
    "inspector.print.paperOnlyBlocked": "Pas offert ici.",
    "formula.err.expectedValue": "Il manque une valeur.",
    "themeClasses.invalid.one": "Classe refusée."
  }
};

const QUEBEC = {
  kind: "binary",
  operator: "eq",
  left: { kind: "path", path: "country" },
  right: { kind: "literal", value: "CA" }
};

function definition(): FormDefinition {
  const source = sampleDefinition();
  // The default has a condition of its own, which the PDF overview says under its card.
  const layout = (id: string, name: string, when?: unknown): unknown => ({
    id,
    kind: "generated",
    name,
    ...(when !== undefined ? { when } : {}),
    root: { id: "document", type: "pdf-document", configuration: {}, children: { body: [], header: [], footer: [] } }
  });
  return {
    ...source,
    translations: {
      "fr-CA": {
        ...source.translations!["fr-CA"],
        journeys: { intake: { name: { text: "Accueil", source: sourceHash("Intake") } } }
      }
    },
    journey: { journeys: [{ id: "intake", name: "Intake", pages: [{ id: "about", components: ["fullName"] }] }] },
    pdf: {
      layouts: [layout("standard", "Standard"), layout("quebec", "Quebec copy", QUEBEC)],
      defaultLayoutId: "quebec"
    }
  } as FormDefinition;
}

afterEach(() => {
  document.body.innerHTML = "";
});

/** A builder with the catalog, its own language `textLocale` and the form previewed in `preview`. */
async function mount(textLocale: string | undefined, preview: string): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = definition();
  element.textCatalog = CATALOG;
  element.textLocale = textLocale;
  element.locale = preview;
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  await modesReady(element);
  await until(() => element.journeyMode !== undefined && element.pdfMode !== undefined);
  return element;
}

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const canvas = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-canvas")!.shadowRoot!;
const paletteLabel = (
  mode: { controller: { componentTypes(): Array<{ type: string; label: string }> } },
  type: string
) => mode.controller.componentTypes().find((entry) => entry.type === type)?.label;
/** What a controller says of a class name no binding takes: its own message, in the words it was lent. */
const classProblem = (
  controller: NonNullable<DatumFormBuilderElement["controller"]>,
  id: string
): string | undefined => {
  controller.select(id);
  controller.setDraftProperty(id, "cssClass", "bad!class");
  const problem = controller.cssClassError;
  controller.setDraftProperty(id, "cssClass", undefined);
  return problem;
};

async function openJourneys(element: DatumFormBuilderElement): Promise<void> {
  element.mode = "journeys";
  await until(() => element.builder!.mode === "journeys" && element.journeyMode!.ready);
}

async function openPdf(element: DatumFormBuilderElement): Promise<void> {
  element.mode = "pdf";
  await until(() => element.builder!.mode === "pdf" && element.pdfMode!.ready);
}

describe("the designers' words and the form's preview language", () => {
  it("are the builder's own in French over a form previewed in English, in Journeys and its Try it card", async () => {
    const element = await mount("fr", "en");
    await openJourneys(element);
    expect(shell(element).querySelector('[data-journey-view="map"]')?.textContent).toBe("Carte");
    expect(paletteLabel(element.journeyMode!, "journey-page")).toBe("Étape");
    const journey = element.journeyMode!.controller;
    const step = journey.treeView().slots[0]!.children[0]!;
    expect(step.label).toBe("Étape 1 · Full name");
    expect(classProblem(journey, step.id)).toBe("Classe refusée.");

    // Try it runs from a step, not from the map.
    element.journeyMode!.view = "step";
    await until(() => shell(element).querySelector("[data-try-it]"));
    shell(element).querySelector<HTMLElement>("[data-try-it]")!.click();
    await until(() => canvas(element).querySelector("#try-journey-title"));
    const card = canvas(element).querySelector("[data-try-journey]")!;
    expect(card.querySelector("#try-journey-title")?.textContent).toBe("Parcours");
    expect(card.textContent).toContain("Aucune étape n'interroge le serveur.");
  });

  it("are the builder's own in French over an English form, in the PDF designer too", async () => {
    const element = await mount("fr", "en");
    await openPdf(element);
    expect(shell(element).querySelector("[data-preview-pdf]")?.textContent).toBe("Aperçu PDF");
    expect(paletteLabel(element.pdfMode!, "pdf-text")).toBe("Texte");
    element.pdfMode!.openAdd();
    await until(() => shell(element).querySelector("[data-add-popover] h3"));
    expect(shell(element).querySelector("[data-add-popover] h3")?.textContent).toBe("Mise en page personnalisée");
  });

  it("stay English in a builder with no language of its own, over a form previewed in French", async () => {
    const element = await mount(undefined, "fr-CA");
    await openJourneys(element);
    expect(shell(element).querySelector('[data-journey-view="map"]')?.textContent).toBe("Map");
    expect(paletteLabel(element.journeyMode!, "journey-page")).toBe("Step");
    // The form's content reads in the preview's language.
    expect(element.journeyMode!.documents!.list()[0]?.label).toBe("Accueil");
    const journey = element.journeyMode!.controller;
    const step = journey.treeView().slots[0]!.children[0]!;
    expect(step.label).toBe("Step 1 · Nom complet");
    expect(classProblem(journey, step.id)).toMatch(/not a valid class name/);
    expect(classProblem(element.controller!, "fullName")).toMatch(/not a valid class name/);

    await openPdf(element);
    expect(shell(element).querySelector("[data-preview-pdf]")?.textContent).toBe("Preview PDF");
    expect(paletteLabel(element.pdfMode!, "pdf-text")).toBe("Text");
  });

  it("follow textLocale set while a layout is on the page", async () => {
    const element = await mount(undefined, "en");
    await openPdf(element);
    expect(shell(element).querySelector("[data-preview-pdf]")?.textContent).toBe("Preview PDF");
    element.textLocale = "fr";
    expect(shell(element).querySelector("[data-preview-pdf]")?.textContent).toBe("Aperçu PDF");
    await until(() => paletteLabel(element.pdfMode!, "pdf-text") === "Texte");
  });

  it("follow textLocale taken away while a journey is on the page", async () => {
    const element = await mount("fr", "en");
    await openJourneys(element);
    expect(paletteLabel(element.journeyMode!, "journey-page")).toBe("Étape");
    element.textLocale = undefined;
    expect(shell(element).querySelector('[data-journey-view="map"]')?.textContent).toBe("Map");
    expect(paletteLabel(element.journeyMode!, "journey-page")).toBe("Step");
  });

  it("name what the Form panel edits, when textLocale or textCatalog is set while a journey is on the page", async () => {
    const element = await mount(undefined, "en");
    await openJourneys(element);
    shell(element).querySelector<HTMLElement>('[data-strip] [data-panel="form"]')!.click();
    const heading = (): string | null | undefined =>
      shell(element).querySelector(".form-settings")!.shadowRoot!.querySelector(".panel-title strong")?.textContent;
    await until(() => heading() === "Journey");
    element.textLocale = "fr";
    expect(heading()).toBe("Réglages du parcours");
    element.textCatalog = { fr: { ...CATALOG.fr, "journey.mode.settings.label": "Parcours choisi" } };
    expect(heading()).toBe("Parcours choisi");
    element.textLocale = undefined;
    expect(heading()).toBe("Journey");
  });

  it("word what the PDF overview finds, and the layouts a loaded form left out", async () => {
    const errors: string[] = [];
    const element = document.createElement("datum-form-builder");
    element.addEventListener("datum-error", (event) => errors.push((event as CustomEvent).detail.message as string));
    const form = definition();
    (form.pdf!.layouts as unknown[]).push({ id: "bad", kind: "template" });
    element.definition = form;
    element.textCatalog = CATALOG;
    element.textLocale = "fr";
    document.body.append(element);
    await until(() => element.pdfMode !== undefined);
    expect(errors.some((message) => message.startsWith("1 mise en page inutilisable."))).toBe(true);
    element.builder!.workspace = "pdf";
    const overview = (): string =>
      shell(element).querySelector("datum-builder-overview")?.shadowRoot?.textContent ?? "";
    await until(() => overview().includes("Quebec copy"));
    expect(overview()).toContain("Le défaut a une condition.");
  });
});

describe("the inspector's words", () => {
  it("say why On paper only is not offered, and what is wrong with a formula, in the builder's language", async () => {
    const element = await mount("fr", "en");
    const controller = element.controller!;
    const shown = controller
      .inspectorModel("fullName")
      ?.sections.flatMap((section) => section.fields)
      .find((field) => field.propertyPath === "print.on");
    expect(shown?.description).toContain("Pas offert ici.");

    controller.select("email");
    const inspector = (): ShadowRoot => shell(element).querySelector("datum-builder-properties")!.shadowRoot!;
    await until(() => inspector().querySelector('[data-inspector-tab="rules"]'));
    inspector().querySelector<HTMLElement>('[data-inspector-tab="rules"]')!.click();
    const ON = '[data-rule="requiredWhen"][data-rule-mode="formula"]';
    await until(() => inspector().querySelector(ON));
    inspector().querySelector<HTMLElement>(ON)!.click();
    const BOX = 'textarea[data-rule="requiredWhen"][data-rule-formula]';
    await until(() => inspector().querySelector(BOX));
    const box = inspector().querySelector<HTMLTextAreaElement>(BOX)!;
    box.value = "country =";
    box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await until(() =>
      inspector().querySelector('[data-rule-feedback="requiredWhen"]')?.textContent.includes("Il manque une valeur.")
    );
  });
});
