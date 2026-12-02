/**
 * The workspaces' own surfaces, each a chunk of its own: Logic, Data, Languages, Print and the
 * designers' overview. How each is loaded, fed and shown, the card it shows while it loads or
 * when it fails, and where focus goes when one leaves the page. Functions over the builder
 * element, which keeps the surfaces it made.
 */
import type { FormDefinition } from "../../../core/schema/types.js";
import type { BuilderWords, BuilderTextKey, BuilderTextOptions } from "../../logic/builder-texts.js";
import type { FormulaFunctionsSource, DatumBuilderCanvasElement } from "../builder-panels.js";
import type { BuilderController, TranslatableText } from "../../controller/builder-controller.js";
import type { TranslationCatalog } from "../../../core/schema/contracts.js";
import { escapeHtml } from "../../../render/core/escape-html.js";
import { PRIMARY_BUILDER_MODE, type BuilderMode } from "../builder-modes.js";
import { loadLogicSurface } from "../../logic/logic-loader.js";
import { loadDataSurface } from "../../data/data-loader.js";
import { loadLanguagesSurface } from "../../languages/languages-loader.js";
import { loadPrintSurface } from "../../print/print-loader.js";
import { loadOverviewSurface } from "../../overview/overview-loader.js";
import { featureOn, type BuilderFeatureSet } from "../builder-features.js";
import type { DatumBuilderOverviewElement, OverviewSection } from "../../overview/overview-surface.js";
import type { DatumBuilderDataElement } from "../../data/data-surface.js";
import type { DatumBuilderLanguagesElement } from "../../languages/languages-surface.js";
import type { DatumBuilderPrintElement, PrintWorkspaceSources } from "../../print/print-surface.js";
import type { PrintTheme } from "../../../render/print/theme.js";
import type { DatumBuilderLogicElement } from "../../logic/logic-surface.js";
import type { DatumBuilderPanel, TranslationsCatalogSource } from "./element-types.js";
import { type BuilderWorkspace, DESIGNER_WORKSPACES, isDesignerWorkspace, workspaceForMode } from "./workspace-ids.js";

/** What the workspace surfaces read and drive on the builder element. */
export interface WorkspaceSurfacesHost extends HTMLElement {
  readonly rootNode: ShadowRoot;
  translationsSourceValue: (() => TranslationsCatalogSource) | undefined;
  canvasEl: DatumBuilderCanvasElement;
  domGeneration: number;
  wrapEl: HTMLDivElement;
  readonly modeMap: Map<string, BuilderMode>;
  activeMode: BuilderMode;
  showModeSwitchValue: boolean;
  activePanel: DatumBuilderPanel | undefined;
  workspaceValue: BuilderWorkspace;
  featuresValue: BuilderFeatureSet;
  logicEl: DatumBuilderLogicElement | undefined;
  formulaFunctionsValue: FormulaFunctionsSource | undefined;
  readonly words: BuilderWords;
  logicLoading: boolean;
  logicDefinitionSource: (() => FormDefinition | undefined) | undefined;
  overviewEl: DatumBuilderOverviewElement | undefined;
  overviewLoading: boolean;
  overviewShown: boolean;
  designerShown: boolean;
  returningToOverview: boolean;
  pendingOverviewFocus: { documentId: string | undefined } | undefined;
  dataEl: DatumBuilderDataElement | undefined;
  dataLoading: boolean;
  languagesEl: DatumBuilderLanguagesElement | undefined;
  languagesLoading: boolean;
  printEl: DatumBuilderPrintElement | undefined;
  printLoading: boolean;
  printThemeValue: PrintTheme | undefined;
  printSourcesValue: PrintWorkspaceSources | undefined;
  phone: boolean;
  reportFailure(message: string, cause: unknown): void;
  failedCard(key: BuilderTextKey, retryAttribute: string): string;
  deliverLanguagesFocus(): void;
  onOverview(): boolean;
  bringFormBack(toOverview: boolean): void;
  syncOverviewBack(): void;
  shownDeep(element: Element | undefined): boolean;
  shownFocus(): HTMLElement | undefined;
  opensAsJourney(): boolean;
  hostCatalogTick: { catalog: TranslationCatalog | undefined } | undefined;
  languagesFed: { element: DatumBuilderLanguagesElement; modes: string; visiting: boolean } | undefined;
  readonly languagesDefinition: () => FormDefinition | undefined;
  readonly languagesExtraTextsSource: (words: BuilderTextOptions) => TranslatableText[];
  readonly languagesPdfTextsSource: (words: BuilderTextOptions) => TranslatableText[];
  applyPanelTexts(): void;
  applyFormulaFunctions(): void;
  readonly activeController: BuilderController;
  readonly surfaceHistoryStep: (controller: BuilderController, direction: "undo" | "redo") => void;
  setPanel(requested: DatumBuilderPanel | undefined): void;
  flushPendingRuleOpen(): void;
  feedTestsPins(): void;
  deepActiveElement(): HTMLElement | undefined;
  activateMode(mode: BuilderMode, documentId?: string): Promise<void>;
  paintThemeVars(el: HTMLElement): void;
}

/** A card the surface's host shows while its chunk loads or when it fails (Retry). */
export function loadingCard(shell: WorkspaceSurfacesHost, key: BuilderTextKey): string {
  return `<div class="logic-state" role="status"><p>${escapeHtml(shell.words.text(key))}</p></div>`;
}

/**
 * A lazy surface that did not arrive (or could not be wired): its failure card with Retry in the
 * surface's place, and the host told as `datum-error` {message, cause} (absent-code
 * resilience), so a deleted or blocked chunk is neither a blank area nor silent.
 */
export function surfaceFailed(shell: WorkspaceSurfacesHost, host: HTMLElement, key: BuilderTextKey, retryAttribute: string, cause: unknown): void {
  host.innerHTML = shell.failedCard(key, retryAttribute);
  shell.reportFailure(shell.words.text(key), cause);
}

export function reportFailure(shell: WorkspaceSurfacesHost, message: string, cause: unknown): void {
  shell.dispatchEvent(new CustomEvent("datum-error", { bubbles: true, composed: true, detail: { code: "file.unavailable", message, cause } }));
}

export function failedCard(shell: WorkspaceSurfacesHost, key: BuilderTextKey, retryAttribute: string): string {
  return `<div class="logic-state" role="alert"><p><strong>${escapeHtml(shell.words.text(key))}</strong></p><p>${escapeHtml(shell.words.text("shell.load.check"))}</p><button type="button" class="btn" ${retryAttribute}>${escapeHtml(shell.words.text("shell.load.retry"))}</button></div>`;
}

/** Draws the workspace on the bar and the strip: the current tab, the menu, the items it owns. */
/**
 * Logic's surface: shown while Logic is on, its chunk loaded the first time, a
 * card with Retry when the load fails. It gets the form's controller and the
 * whole definition (for the journeys' and layouts' rules it lists read-only).
 */
export function syncLogic(shell: WorkspaceSurfacesHost): void {
  const host = shell.rootNode?.querySelector<HTMLElement>("[data-logic-host]");
  if (!host) {
    return;
  }
  const on = shell.workspaceValue === "logic";
  host.hidden = !on;
  if (!on) {
    return;
  }
  if (shell.logicEl) {
    shell.logicEl.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
    shell.feedTestsPins();
    shell.flushPendingRuleOpen();
    return;
  }
  if (shell.logicLoading) {
    return;
  }
  shell.logicLoading = true;
  host.innerHTML = loadingCard(shell, "shell.load.logic");
  const generation = shell.domGeneration;
  loadLogicSurface().then(
    (module) => {
      if (generation !== shell.domGeneration) {
        return;
      }
      shell.logicLoading = false;
      try {
        const element = document.createElement(module.DATUM_BUILDER_LOGIC_TAG) as DatumBuilderLogicElement;
        // It declares the token defaults on its own host: the theme goes on it too (themeTargets).
        shell.paintThemeVars(element);
        element.definition = () => shell.logicDefinitionSource?.();
        element.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
        element.openableDocuments = { pdf: featureOn(shell.featuresValue, "pdf"), journeys: featureOn(shell.featuresValue, "journeys") };
        host.replaceChildren(element);
        shell.logicEl = element;
        shell.applyFormulaFunctions();
        element.toggleAttribute("data-phone", shell.phone);
        shell.feedTestsPins();
        // The selection carries over: its rule opens, when it has one.
        const selected = element.controller?.selectedComponentId();
        if (selected !== undefined) {
          element.openRuleFor(selected);
        }
        // A rule the Tests panel asked for wins over the selection's.
        shell.flushPendingRuleOpen();
      } catch (cause) {
        shell.logicEl = undefined;
        surfaceFailed(shell, host, "shell.load.failed.logic", "data-logic-retry", cause);
      }
    },
    (cause: unknown) => {
      if (generation !== shell.domGeneration) {
        return;
      }
      shell.logicLoading = false;
      surfaceFailed(shell, host, "shell.load.failed.logic", "data-logic-retry", cause);
    }
  );
}

/** Whether a designer's workspace is showing its overview: the workspace on, no document's designer on the page. */
export function onOverview(shell: WorkspaceSurfacesHost): boolean {
  return isDesignerWorkspace(shell.workspaceValue) && shell.activeMode.id === PRIMARY_BUILDER_MODE;
}

/**
 * Puts the form back on the page from a designer. `toOverview`: the workspace stays a designer's,
 * on its overview ("‹ Layouts", the other designer's tab); otherwise reflectMode takes the form's
 * last workspace.
 */
export function bringFormBack(shell: WorkspaceSurfacesHost, toOverview: boolean): void {
  shell.returningToOverview = toOverview;
  void shell.activateMode(shell.modeMap.get(PRIMARY_BUILDER_MODE)!).finally(() => {
    shell.returningToOverview = false;
  });
}

/**
 * The bar's "‹ Journeys" / "‹ Layouts", leading the document's pill: shown while a journey's or a
 * PDF layout's designer is on the page, worded for the overview it leads back to.
 */
export function syncOverviewBack(shell: WorkspaceSurfacesHost): void {
  const button = shell.rootNode.querySelector<HTMLElement>("[data-overview-back]");
  if (!button) {
    return;
  }
  const workspace = shell.workspaceValue;
  const shown = isDesignerWorkspace(workspace) && !shell.onOverview();
  button.hidden = !shown;
  shell.rootNode.querySelector<HTMLElement>("[data-overview-back-sep]")?.toggleAttribute("hidden", !shown || !shell.showModeSwitchValue);
  if (shown) {
    const pdf = workspace === "pdf";
    button.textContent = shell.words.text(pdf ? "canvas.backPdfText" : "canvas.backJourneysText");
    button.setAttribute("aria-label", shell.words.text(pdf ? "canvas.backPdf" : "canvas.backJourneys"));
  }
}

/**
 * "‹ Journeys", "‹ Layouts", a phone's back title and the drawer's All journeys / All layouts:
 * the designer's overview, once its unsaved edits are dealt with (the prompt every other way
 * out of a designer asks), so no draft is left behind in a designer no longer on the page.
 */
export function backToOverview(shell: WorkspaceSurfacesHost): void {
  if (shell.activeMode.id === PRIMARY_BUILDER_MODE) {
    return;
  }
  shell.activeController.requestLeave(() => {
    if (shell.activeMode.id !== PRIMARY_BUILDER_MODE) {
      shell.bringFormBack(true);
    }
  });
}

/** Whether `element` is drawn as far as the markup says: connected, with no `hidden` on it or above it, through shadow roots. */
export function shownDeep(shell: WorkspaceSurfacesHost, element: Element | undefined): boolean {
  let node: Element | undefined = element;
  if (!node?.isConnected) {
    return false;
  }
  while (node) {
    if (node.hasAttribute("hidden")) {
      return false;
    }
    const parent: Element | null = node.parentElement;
    if (parent) {
      node = parent;
    } else {
      const root = node.getRootNode();
      node = root instanceof ShadowRoot ? root.host : undefined;
    }
  }
  return true;
}

/** The element with focus inside the builder, when it is one the author can see. */
export function shownFocus(shell: WorkspaceSurfacesHost): HTMLElement | undefined {
  const active = shell.deepActiveElement();
  return active && shell.shownDeep(active) ? active : undefined;
}

/**
 * After a switch between an overview and a designer, focus that went down with
 * what the author pressed (a card's Open, "‹ Journeys", the back title, the last document's
 * Delete) lands somewhere drawn: the overview's card for the document just left, else its New;
 * a designer's canvas; otherwise the workspace's own control. Focus elsewhere is left alone.
 */
export function rescueFocus(shell: WorkspaceSurfacesHost, left: { modeId: string; documentId: string | undefined } | undefined): void {
  if (!shell.wrapEl || shell.shownFocus()) {
    return;
  }
  if (shell.onOverview()) {
    const documentId = left && workspaceForMode(left.modeId) === shell.workspaceValue ? left.documentId : undefined;
    if (shell.overviewEl) {
      shell.overviewEl.focusCard(documentId);
    } else {
      shell.pendingOverviewFocus = { documentId };
    }
    return;
  }
  const page = shell.canvasEl?.shadowRoot?.querySelector<HTMLElement>(".canvas-page");
  if (shell.workspaceValue === "form" || shell.activeMode.id !== PRIMARY_BUILDER_MODE) {
    if (page && shell.shownDeep(page)) {
      page.focus({ preventScroll: true });
      return;
    }
  }
  const fallback = shell.phone
    ? shell.rootNode.querySelector<HTMLElement>("[data-menu-open]")
    : shell.rootNode.querySelector<HTMLElement>(`[data-workspace-tab="${shell.workspaceValue}"]`);
  fallback?.focus({ preventScroll: true });
}

/**
 * The Journeys and PDF overviews: shown while that workspace is on with no document
 * open, their chunk loaded the first time; a designer gets "‹ Journeys" or "‹ Layouts" back to
 * its overview on the canvas.
 */
export function syncOverview(shell: WorkspaceSurfacesHost): void {
  const host = shell.rootNode?.querySelector<HTMLElement>("[data-overview-host]");
  if (!host) {
    return;
  }
  const workspace = shell.workspaceValue;
  const overview = shell.onOverview();
  host.hidden = !overview;
  // From an overview into a designer, the designer opens bare: no panel is chosen for the author.
  const wasDesigner = shell.designerShown;
  shell.designerShown = isDesignerWorkspace(workspace) && !overview;
  shell.overviewShown = overview;
  // Back on the overview from a designer: its drawer is put away.
  if (overview && wasDesigner && shell.activePanel !== undefined) {
    shell.setPanel(undefined);
  }
  shell.wrapEl?.toggleAttribute("data-overview", overview);
  shell.syncOverviewBack();
  if (!overview || !isDesignerWorkspace(workspace)) {
    shell.pendingOverviewFocus = undefined;
    return;
  }
  const section: OverviewSection = workspace;
  const modes = [...shell.modeMap.keys()].filter((id) => id !== PRIMARY_BUILDER_MODE);
  if (shell.overviewEl) {
    shell.overviewEl.section = section;
    shell.overviewEl.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
    shell.overviewEl.modes = modes;
    shell.overviewEl.refresh();
    return;
  }
  if (shell.overviewLoading) {
    return;
  }
  shell.overviewLoading = true;
  const what = section === "pdf" ? "layouts" : "journeys";
  host.innerHTML = loadingCard(shell, `shell.load.${what}`);
  const generation = shell.domGeneration;
  loadOverviewSurface().then(
    (module) => {
      if (generation !== shell.domGeneration) {
        return;
      }
      shell.overviewLoading = false;
      try {
        const element = document.createElement(module.DATUM_BUILDER_OVERVIEW_TAG) as DatumBuilderOverviewElement;
        // It declares the token defaults on its own host: the theme goes on it too (themeTargets).
        shell.paintThemeVars(element);
        element.section = isDesignerWorkspace(shell.workspaceValue) ? shell.workspaceValue : section;
        element.definition = () => shell.logicDefinitionSource?.();
        element.modes = modes;
        element.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
        host.replaceChildren(element);
        shell.overviewEl = element;
        shell.applyPanelTexts();
        element.toggleAttribute("data-phone", shell.phone);
        // Focus that went down with a designer waits for the overview's cards.
        const pending = shell.pendingOverviewFocus;
        shell.pendingOverviewFocus = undefined;
        if (pending && shell.overviewShown && !shell.shownFocus()) {
          element.focusCard(pending.documentId);
        }
      } catch (cause) {
        shell.overviewEl = undefined;
        surfaceFailed(shell, host, `shell.load.failed.${what}`, "data-overview-retry", cause);
      }
    },
    (cause: unknown) => {
      if (generation !== shell.domGeneration) {
        return;
      }
      shell.overviewLoading = false;
      surfaceFailed(shell, host, `shell.load.failed.${what}`, "data-overview-retry", cause);
    }
  );
}

/**
 * Data's surface: shown while Data is on, its chunk loaded the first time, a card
 * with Retry when the load fails. It edits the form's controller through the selection's draft.
 */
export function syncData(shell: WorkspaceSurfacesHost): void {
  const host = shell.rootNode?.querySelector<HTMLElement>("[data-data-host]");
  if (!host) {
    return;
  }
  const on = shell.workspaceValue === "data";
  host.hidden = !on;
  if (!on) {
    return;
  }
  if (shell.dataEl) {
    shell.dataEl.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
    return;
  }
  if (shell.dataLoading) {
    return;
  }
  shell.dataLoading = true;
  host.innerHTML = loadingCard(shell, "shell.load.data");
  const generation = shell.domGeneration;
  loadDataSurface().then(
    (module) => {
      if (generation !== shell.domGeneration) {
        return;
      }
      shell.dataLoading = false;
      try {
        const element = document.createElement(module.DATUM_BUILDER_DATA_TAG) as DatumBuilderDataElement;
        // It declares the token defaults on its own host: the theme goes on it too (themeTargets).
        shell.paintThemeVars(element);
        element.definition = () => shell.logicDefinitionSource?.();
        element.importEnabled = featureOn(shell.featuresValue, "data-model");
        element.jsonEnabled = featureOn(shell.featuresValue, "json");
        element.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
        host.replaceChildren(element);
        shell.dataEl = element;
        shell.applyPanelTexts();
        element.toggleAttribute("data-phone", shell.phone);
      } catch (cause) {
        shell.dataEl = undefined;
        surfaceFailed(shell, host, "shell.load.failed.data", "data-data-retry", cause);
      }
    },
    (cause: unknown) => {
      if (generation !== shell.domGeneration) {
        return;
      }
      shell.dataLoading = false;
      surfaceFailed(shell, host, "shell.load.failed.data", "data-data-retry", cause);
    }
  );
}

/**
 * Languages' surface: shown while Languages is on, its chunk loaded the first time,
 * a card with Retry when the load fails. It edits the form's controller; the other modes' texts
 * (a journey's wording) are listed with it, read only, refreshed on every visit.
 */
export function syncLanguages(shell: WorkspaceSurfacesHost): void {
  const host = shell.rootNode?.querySelector<HTMLElement>("[data-languages-host]");
  if (!host) {
    return;
  }
  const on = shell.workspaceValue === "languages";
  host.hidden = !on;
  if (!on) {
    // A modal dialog the surface opened must not outlive its host's hiding (a workspace change
    // from code never goes through the inert UI): it would leave the page inert behind nothing.
    shell.languagesEl?.closeExchange();
    // Hidden, the surface draws nothing: an edit made elsewhere is drawn when Languages is back.
    if (shell.languagesEl) {
      shell.languagesEl.shown = false;
    }
    // The next visit refreshes the table (feedLanguages).
    if (shell.languagesFed) {
      shell.languagesFed.visiting = false;
    }
    return;
  }
  if (shell.languagesEl) {
    feedLanguages(shell, shell.languagesEl);
    shell.languagesEl.shown = true;
    return;
  }
  if (shell.languagesLoading) {
    return;
  }
  shell.languagesLoading = true;
  host.innerHTML = loadingCard(shell, "shell.load.languages");
  const generation = shell.domGeneration;
  loadLanguagesSurface().then(
    (module) => {
      if (generation !== shell.domGeneration) {
        return;
      }
      shell.languagesLoading = false;
      try {
        const element = document.createElement(module.DATUM_BUILDER_LANGUAGES_TAG) as DatumBuilderLanguagesElement;
        // It declares the token defaults on its own host: the theme goes on it too (themeTargets).
        shell.paintThemeVars(element);
        feedLanguages(shell, element);
        // The workspace may have moved on while the chunk came: a surface connected hidden draws
        // nothing until syncLanguages shows it, and the next visit hands the modes' texts again.
        const visiting = shell.workspaceValue === "languages";
        element.shown = visiting;
        if (!visiting && shell.languagesFed) {
          shell.languagesFed.visiting = false;
        }
        host.replaceChildren(element);
        shell.languagesEl = element;
        shell.applyPanelTexts();
        element.toggleAttribute("data-phone", shell.phone);
        shell.deliverLanguagesFocus();
      } catch (cause) {
        shell.languagesEl = undefined;
        surfaceFailed(shell, host, "shell.load.failed.languages", "data-languages-retry", cause);
      }
    },
    (cause: unknown) => {
      if (generation !== shell.domGeneration) {
        return;
      }
      shell.languagesLoading = false;
      surfaceFailed(shell, host, "shell.load.failed.languages", "data-languages-retry", cause);
    }
  );
}

/**
 * Print's surface: shown while Print is on, its chunk loaded the first time, a card with Retry
 * when the load fails. It edits the form's controller; its samples are its own, never the form's.
 */
export function syncPrint(shell: WorkspaceSurfacesHost): void {
  const host = shell.rootNode?.querySelector<HTMLElement>("[data-print-host]");
  if (!host) {
    return;
  }
  const on = shell.workspaceValue === "print";
  host.hidden = !on;
  if (!on) {
    // Hidden, the surface draws nothing: an edit made elsewhere is drawn when Print is back.
    if (shell.printEl) {
      shell.printEl.shown = false;
    }
    return;
  }
  if (shell.printEl) {
    feedPrint(shell, shell.printEl);
    shell.printEl.shown = true;
    return;
  }
  if (shell.printLoading) {
    return;
  }
  shell.printLoading = true;
  host.innerHTML = loadingCard(shell, "shell.load.print");
  const generation = shell.domGeneration;
  loadPrintSurface().then(
    (module) => {
      if (generation !== shell.domGeneration) {
        return;
      }
      shell.printLoading = false;
      try {
        const element = document.createElement(module.DATUM_BUILDER_PRINT_TAG) as DatumBuilderPrintElement;
        shell.paintThemeVars(element);
        feedPrint(shell, element);
        // The workspace may have moved on while the chunk came.
        element.shown = shell.workspaceValue === "print";
        host.replaceChildren(element);
        shell.printEl = element;
        shell.applyPanelTexts();
        element.toggleAttribute("data-phone", shell.phone);
      } catch (cause) {
        shell.printEl = undefined;
        surfaceFailed(shell, host, "shell.load.failed.print", "data-print-retry", cause);
      }
    },
    (cause: unknown) => {
      if (generation !== shell.domGeneration) {
        return;
      }
      shell.printLoading = false;
      surfaceFailed(shell, host, "shell.load.failed.print", "data-print-retry", cause);
    }
  );
}

/** What Print draws from: the form's controller, the whole definition, the canvas's answers and renderer set-up, a journey's runtime. */
export function feedPrint(shell: WorkspaceSurfacesHost, element: DatumBuilderPrintElement): void {
  element.definition = () => shell.logicDefinitionSource?.();
  element.formulaFunctions = shell.formulaFunctionsValue;
  element.testsEnabled = featureOn(shell.featuresValue, "tests");
  element.printTheme = shell.printThemeValue;
  element.historyStep = shell.surfaceHistoryStep;
  element.sources = shell.printSourcesValue ??= {
    tryAnswers: () => shell.canvasEl?.previewRuntime()?.state().values,
    hasJourney: () => Array.isArray(journeysBlock(shell)?.journeys) && (journeysBlock(shell)!.journeys as unknown[]).length > 0,
    // A print's own session, never Try it's: the journey Try it runs in Journeys is left as it is.
    journeySession: (answers) => (shell.opensAsJourney() ? shell.modeMap.get(DESIGNER_WORKSPACES.journeys)?.printSession?.(answers) : undefined),
    configureRenderer: (renderer) => shell.canvasEl?.configurePrintRenderer(renderer)
  };
  element.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
}

/** The definition's `journey` block as the modes hold it. */
export function journeysBlock(shell: WorkspaceSurfacesHost): { journeys?: unknown; opensAs?: unknown } | undefined {
  return [...shell.modeMap.values()]
    .flatMap((mode) => mode.localeDocument?.() ?? [])
    .find((document) => document.id === "journeys")
    ?.read() as { journeys?: unknown; opensAs?: unknown } | undefined;
}

/** Whether the form opens as a journey (it has one, and does not open as a form). */
export function opensAsJourney(shell: WorkspaceSurfacesHost): boolean {
  const block = journeysBlock(shell);
  return Array.isArray(block?.journeys) && block.journeys.length > 0 && block.opensAs !== "form";
}

/** The catalog the host's translations source answers now, if it has one and it answers. */
export function hostCatalogData(shell: WorkspaceSurfacesHost): TranslationCatalog | undefined {
  // Asked once per tick: the inspector's model is built several times a paint, the host's answer need not be.
  if (shell.hostCatalogTick) {
    return shell.hostCatalogTick.catalog;
  }
  let catalog: TranslationCatalog | undefined;
  try {
    catalog = shell.translationsSourceValue?.().catalog;
  } catch {
    catalog = undefined;
  }
  shell.hostCatalogTick = { catalog };
  queueMicrotask(() => {
    shell.hostCatalogTick = undefined;
  });
  return catalog;
}

/**
 * What Languages draws from: the form's controller, the bar's language, the other modes' texts. The
 * host's catalog is read live from the controller, never copied here, so a source the page swaps
 * takes effect at once.
 *
 * Every setter on the surface repaints its table, and this runs on each `applyWorkspace` while
 * Languages is open (a mode registering, a strip item slotting): handing all six over each time
 * rebuilt the table six times under an author's caret or IME composition. The sources are fixed
 * closures given once, and after that only what changed is set: the flag and the language when they
 * differ from the surface's own, the modes' texts (one repaint) on a visit or when the set of
 * registered modes changed. Edits to the texts themselves reach the surface through the controller.
 */
export function feedLanguages(shell: WorkspaceSurfacesHost, element: DatumBuilderLanguagesElement): void {
  const controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
  const modes = [...shell.modeMap.keys()].join("\u0000");
  const fed = shell.languagesFed?.element === element ? shell.languagesFed : undefined;
  shell.languagesFed = { element, modes, visiting: true };
  const hostCatalog = shell.translationsSourceValue !== undefined;
  element.historyStep = shell.surfaceHistoryStep;
  if (!fed) {
    element.definition = shell.languagesDefinition;
    element.hostCatalog = hostCatalog;
    element.extraTexts = shell.languagesExtraTextsSource;
    element.pdfTexts = shell.languagesPdfTextsSource;
    element.locale = controller.currentLocale();
    element.controller = controller;
    return;
  }
  if (element.hostCatalog !== hostCatalog) {
    element.hostCatalog = hostCatalog;
  }
  if (element.locale !== controller.currentLocale()) {
    element.locale = controller.currentLocale();
  }
  if (!fed.visiting || fed.modes !== modes) {
    element.extraTexts = shell.languagesExtraTextsSource;
  }
  element.controller = controller;
}

/** The other modes' texts Languages lists under Journeys (`BuilderMode.translatableTexts`). */
export function languagesExtraTexts(shell: WorkspaceSurfacesHost, words: BuilderTextOptions): TranslatableText[] {
  return [...shell.modeMap.values()].flatMap((mode) => (mode.id !== PRIMARY_BUILDER_MODE && mode.translatableTexts ? mode.translatableTexts?.(words) ?? [] : []));
}

/** The modes' texts Languages lists under PDF (`BuilderMode.languageTexts`). */
export function languagesPdfTexts(shell: WorkspaceSurfacesHost, words: BuilderTextOptions): TranslatableText[] {
  return [...shell.modeMap.values()].flatMap((mode) => mode.languageTexts?.(words) ?? []);
}
