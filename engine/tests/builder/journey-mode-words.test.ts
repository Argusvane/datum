// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  createJourneyBuilderMode,
  type JourneyBuilderMode
} from "../../form-engine/builder/journey-designer/journey-builder-mode.js";
import { JOURNEY_PAGE_TYPE } from "../../form-engine/builder/journey-designer/journey-mode-model.js";
import type { BuilderTextCatalog, BuilderTextOptions } from "../../form-engine/builder/logic/builder-texts.js";
import type { JourneyConfiguration } from "../../form-engine/core/schema/journey.js";

/**
 * The language of the Journeys mode: its own words (the outline's sentences, the palette, the bar,
 * the inspector's boxes, the add popover, the empty state, its controllers' messages) follow the
 * builder's words as the shell lends them (`textWords`), and the form's content (labels, journey and
 * step names) the language the form is previewed in. Neither moves the other.
 */

const CATALOG: BuilderTextCatalog = {
  fr: {
    "journey.designer.page.ref": "Étape {number} · {name}",
    "journey.designer.palette.page": "Étape",
    "journey.designer.ui.page-id": "Identifiant de l'étape",
    "journey.mode.view.map": "Carte",
    "journey.mode.settings.label": "Parcours",
    "journey.mode.settings.title": "Les parcours",
    "journey.mode.opensAs.label": "Le formulaire s'ouvre en",
    "journey.designer.new.label": "Nouveau parcours",
    "journey.designer.add.name": "Nom",
    "journey.designer.stakes": "Le serveur vérifie tout.",
    "journey.designer.empty.title": "Aucun parcours",
    "themeClasses.invalid.one": "« bad!class » n'est pas un nom de classe."
  }
};

const JOURNEY = {
  journeys: [
    {
      id: "a",
      name: "Intake",
      pages: [
        { id: "about", title: "About you", components: ["fullName"], routes: [{ to: "more" }] },
        { id: "more", title: "More", components: ["notes"] }
      ]
    }
  ]
} as JourneyConfiguration;

const modes: JourneyBuilderMode[] = [];
afterEach(() => {
  for (const mode of modes.splice(0)) {
    mode.dispose?.();
  }
  document.body.replaceChildren();
});

/** The mode over a form previewed in `preview`, worded as `words` says; its page and the surface the canvas shows. */
async function open(preview: string, words: () => BuilderTextOptions, journey: JourneyConfiguration | undefined) {
  const form = new BuilderController({
    locale: preview,
    localization: {
      defaultLocale: "en",
      supportedLocales: [
        { code: "en", label: "English" },
        { code: "fr", label: "Français" }
      ]
    },
    translations: {
      fr: {
        components: { fullName: { label: { text: "Nom complet", source: "h" } } },
        journeys: {
          a: { name: { text: "Accueil", source: "h" }, pages: { about: { title: { text: "Vous", source: "h" } } } }
        }
      }
    },
    initialRoot: {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          { id: "fullName", type: "text", configuration: { label: "Full name" } },
          { id: "notes", type: "text", configuration: { label: "Notes" } }
        ]
      }
    }
  });
  const mode = createJourneyBuilderMode({ form, journey, textCatalog: () => words().catalog, textWords: words });
  modes.push(mode);
  const host = document.createElement("div");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  let surface: HTMLElement | undefined;
  root.append(...(mode.overlays ?? []), ...(mode.barActions ?? []));
  await mode.activate!({
    host,
    root,
    showCanvasSurface: (shown) => (surface = shown),
    holdForInspector: (run: () => void) => (run(), true)
  });
  return { form, mode, root, surface: () => surface };
}

const steps = (mode: JourneyBuilderMode): string[] =>
  (mode.controller.treeView().slots[0]?.children ?? []).map((step) => step.label);
/** The node of the step at `index`, on the open journey's controller. */
const stepId = (mode: JourneyBuilderMode, index: number): string =>
  mode.controller.treeView().slots[0]!.children[index]!.id;
const pageType = (mode: JourneyBuilderMode): string | undefined =>
  mode.controller.componentTypes().find((entry) => entry.type === JOURNEY_PAGE_TYPE)?.label;
const pageIdBox = (mode: JourneyBuilderMode): string | undefined =>
  mode.controller
    .inspectorModel(stepId(mode, 0))
    ?.sections.flatMap((section) => section.fields)
    .find((field) => field.propertyPath === "pageId")?.label;

describe("the Journeys mode's own words", () => {
  it("follow a French builder while the form is previewed in English", async () => {
    const { mode, root } = await open("en", () => ({ locale: "fr", catalog: CATALOG }), JOURNEY);
    expect(steps(mode)).toEqual(["Étape 1 · About you", "Étape 2 · More"]);
    // A route names the step it goes to in the same words.
    const first = mode.controller.treeView().slots[0]!.children[0]!;
    expect(first.slots.flatMap((slot) => slot.children.map((child) => child.label))).toContain(
      "Route → Étape 2 · More"
    );
    expect(pageType(mode)).toBe("Étape");
    expect(root.querySelector('[data-journey-view="map"]')?.textContent).toBe("Carte");
    expect(mode.rootChoices!()[0]?.label).toBe("Le formulaire s'ouvre en");
    expect(mode.documents!.list().map((entry) => entry.label)).toEqual(["Intake"]);
    const { controller } = mode;
    controller.select(stepId(mode, 0));
    controller.setDraftProperty(stepId(mode, 0), "cssClass", "bad!class");
    expect(controller.cssClassError).toBe("« bad!class » n'est pas un nom de classe.");
  });

  it("stay English while the form is previewed in French, whose names and labels show", async () => {
    // No builder language: English, though the host's catalog holds the preview's.
    const { mode, root } = await open("fr", () => ({ catalog: CATALOG }), JOURNEY);
    expect(steps(mode)).toEqual(["Step 1 · Vous", "Step 2 · More"]);
    expect(pageType(mode)).toBe("Step");
    expect(root.querySelector('[data-journey-view="map"]')?.textContent).toBe("Map");
    expect(mode.rootChoices!()[0]?.label).not.toBe("Le formulaire s'ouvre en");
    expect(mode.documents!.list().map((entry) => entry.label)).toEqual(["Accueil"]);
    mode.view = "step";
    expect(mode.formFields!.rows().map((row) => row.label)).toContain("Nom complet");
    expect(mode.translatableTexts()[0]?.componentLabel).toContain("Accueil");
  });

  it("are worded again on an open journey when the builder's move: its palette, its inspector, its messages, its history kept", async () => {
    let words: BuilderTextOptions = { catalog: CATALOG };
    const { mode, root } = await open("en", () => words, JOURNEY);
    mode.controller.setProperty(stepId(mode, 1), "title", "The rest");
    expect(pageType(mode)).toBe("Step");
    words = { locale: "fr", catalog: CATALOG };
    mode.wordsChanged!();
    expect(steps(mode)).toEqual(["Étape 1 · About you", "Étape 2 · The rest"]);
    expect(pageType(mode)).toBe("Étape");
    expect(pageIdBox(mode)).toBe("Identifiant de l'étape");
    expect(root.querySelector('[data-journey-view="map"]')?.textContent).toBe("Carte");
    expect(mode.controller.canUndo()).toBe(true);
  });

  it("name its settings in the builder's language, and tell the Form panel when only their heading moved", async () => {
    let words: BuilderTextOptions = { catalog: CATALOG };
    const { mode } = await open("en", () => words, JOURNEY);
    expect(mode.inspector!.settingsLabel).toBe("Journey");
    expect(mode.formSettings!.title).toBe("Journeys");
    const told = vi.fn();
    mode.formSettings!.subscribe(told);
    const { "journey.mode.settings.label": label, "journey.mode.settings.title": title } = CATALOG.fr!;
    words = {
      locale: "fr",
      catalog: { fr: { "journey.mode.settings.label": label!, "journey.mode.settings.title": title! } }
    };
    mode.wordsChanged!();
    expect(mode.inspector!.settingsLabel).toBe("Parcours");
    expect(mode.formSettings!.title).toBe("Les parcours");
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("word the open map's own buttons again when the host adds keys to the catalog it set", async () => {
    const fr: BuilderTextCatalog[string] = { "journey.mode.view.map": "Carte" };
    const catalog: BuilderTextCatalog = { fr };
    const { mode, surface } = await open("en", () => ({ locale: "fr", catalog }), JOURNEY);
    mode.view = "map";
    await vi.waitFor(() => expect(surface()?.querySelector("[data-map-add]")).toBeTruthy());
    const map = surface()!;
    expect(map.querySelector("[data-map-add]")?.textContent).toBe("Add step");
    expect(map.querySelector('[data-map-zoom="in"]')?.getAttribute("aria-label")).toBe("Zoom in");
    fr["journey.map.add"] = "Ajouter une étape";
    fr["journey.map.zoom.in"] = "Agrandir";
    mode.wordsChanged!();
    await vi.waitFor(() => expect(map.querySelector("[data-map-add]")?.textContent).toBe("Ajouter une étape"));
    expect(map.querySelector('[data-map-zoom="in"]')?.getAttribute("aria-label")).toBe("Agrandir");
  });

  it("word the add popover and the empty state when the builder and the preview are both in French", async () => {
    const { mode, root, surface } = await open("fr", () => ({ locale: "fr", catalog: CATALOG }), undefined);
    expect(surface()?.querySelector("h2")?.textContent).toBe("Aucun parcours");
    await mode.openAdd();
    const popover = root.querySelector<HTMLElement>("[data-journey-add-popover]")!;
    expect(popover.getAttribute("aria-label")).toBe("Nouveau parcours");
    expect(popover.querySelector("[data-journey-add-stakes]")?.textContent).toBe("Le serveur vérifie tout.");
  });

  it("word the add popover, its name included, as they stand each time it opens, and the empty state", async () => {
    let words: BuilderTextOptions = { catalog: CATALOG };
    const { mode, root, surface } = await open("en", () => words, undefined);
    expect(surface()?.querySelector("h2")?.textContent).toBe("No journeys yet");
    await mode.openAdd();
    const popover = root.querySelector<HTMLElement>("[data-journey-add-popover]")!;
    expect(popover.getAttribute("aria-label")).toBe("New journey");

    words = { locale: "fr", catalog: CATALOG };
    mode.wordsChanged!();
    expect(surface()?.querySelector("h2")?.textContent).toBe("Aucun parcours");
    expect(surface()?.querySelector("[data-journey-empty-stakes]")?.textContent).toBe("Le serveur vérifie tout.");
    await mode.openAdd();
    expect(popover.getAttribute("aria-label")).toBe("Nouveau parcours");
    expect(popover.querySelector(".jd-add__name")?.textContent.trim()).toBe("Nom");
    expect(popover.querySelector("[data-journey-add-stakes]")?.textContent).toBe("Le serveur vérifie tout.");
  });
});
