/**
 * The workspaces' own surfaces, each a chunk of its own: Logic, Data, Languages, Print and the
 * designers' overview. How each is loaded, fed and shown, the card it shows while it loads or
 * when it fails, and where focus goes when one leaves the page. Functions over the builder
 * element, which keeps the surfaces it made.
 */
import type { BuilderTextKey, BuilderTextOptions } from "../../logic/builder-texts.js";
import type { BuilderController, TranslatableText } from "../../controller/builder-controller.js";
import type { TranslationCatalog } from "../../../core/schema/contracts.js";
import { escapeHtml } from "../../../render/core/escape-html.js";
import { PRIMARY_BUILDER_MODE } from "./builder-modes.js";
import { loadLogicSurface, type LogicSurfaceModule } from "../../logic/logic-loader.js";
import { loadDataSurface, type DataSurfaceModule } from "../../data/data-loader.js";
import { loadLanguagesSurface, type LanguagesSurfaceModule } from "../../languages/languages-loader.js";
import { loadPrintSurface, type PrintSurfaceModule } from "../../print/print-loader.js";
import { loadOverviewSurface, type OverviewSurfaceModule } from "../../overview/overview-loader.js";
import { featureOn } from "./builder-features.js";
import type { DatumBuilderOverviewElement, OverviewSection } from "../../overview/overview-surface.js";
import type { DatumBuilderDataElement } from "../../data/data-surface.js";
import type { DatumBuilderLanguagesElement } from "../../languages/languages-surface.js";
import type { DatumBuilderPrintElement } from "../../print/print-surface.js";
import type { DatumBuilderLogicElement } from "../../logic/logic-surface.js";
import { DESIGNER_WORKSPACES, isDesignerWorkspace, isSurfaceWorkspace, workspaceForMode } from "./workspace-ids.js";
import type { ShellInternals } from "./shell-internals.js";
import { drawnParts } from "./shell-dom.js";
import { feedTestsPins, flushPendingRuleOpen } from "./tests-wiring.js";
import { applyFormulaFunctions, applyPanelTexts } from "./words-and-glyphs.js";
import { reportLoadFailure } from "../shared/load-failure.js";
import { activateMode } from "./modes-and-documents.js";
import { deepActiveElement } from "./phone-tier.js";
import { rescueFallenFocus } from "./fallen-focus.js";
import { setPanel } from "./strip-panel-state.js";
import { deliverLanguagesFocus } from "./workspaces.js";
import { hold, holds, shellDom, whileHeld } from "./held-facts.js";

/** A card the surface's host shows while its chunk loads or when it fails (Retry). */
export function loadingCard(shell: ShellInternals, key: BuilderTextKey): string {
  return `<div class="logic-state" role="status"><p>${escapeHtml(shell.words.text(key))}</p></div>`;
}

/**
 * A lazy surface that did not arrive (or could not be wired): its failure card with Retry in the
 * surface's place, and the host told as `datum-error` {message, cause} (absent-code
 * resilience), so a deleted or blocked chunk is neither a blank area nor silent.
 */
export function surfaceFailed(
  shell: ShellInternals,
  host: HTMLElement,
  key: BuilderTextKey,
  retryAttribute: string,
  cause: unknown
): void {
  host.innerHTML = failedCard(shell, key, retryAttribute);
  reportLoadFailure(shell, shell.words.text(key), cause);
}

export function failedCard(shell: ShellInternals, key: BuilderTextKey, retryAttribute: string): string {
  return `<div class="logic-state" role="alert"><p><strong>${escapeHtml(shell.words.text(key))}</strong></p><p>${escapeHtml(shell.words.text("shell.load.check"))}</p><button type="button" class="btn" ${retryAttribute}>${escapeHtml(shell.words.text("shell.load.retry"))}</button></div>`;
}

/** The names of the shell's fields that hold exactly a `V`. */
type ShellField<V> = {
  [K in keyof ShellInternals]-?: [ShellInternals[K]] extends [V]
    ? [V] extends [ShellInternals[K]]
      ? K
      : never
    : never;
}[keyof ShellInternals];

/**
 * One workspace surface the shell loads the first time it is shown, from its own chunk, and
 * keeps afterwards. `syncSurface` runs the steps every surface shares; this says what is each
 * surface's own.
 */
interface LazySurface<M, E extends HTMLElement> {
  /** `logic`, `data`, …: the host is `[data-<name>-host]`, the failure card's Retry carries `data-<name>-retry`. */
  name: string;
  /** The chunk, through the surface's own loader, so a missing chunk fails that surface alone. */
  load(): Promise<M>;
  /** The element's tag, from the loaded module. */
  tag(module: M): string;
  /** Whether the surface is on the page now. */
  on(shell: ShellInternals): boolean;
  /** What else follows the host being shown or hidden, before anything is fed or loaded (the overview's bar and drawer). */
  toggled?(shell: ShellInternals, on: boolean): void;
  /** What the shell does when the surface is not on (close its dialogs, mark it hidden). */
  hidden?(shell: ShellInternals): void;
  /** The shell's field that holds the surface once it is made (other modules read it there). */
  element: ShellField<E | undefined>;
  /** The shell's field that says a load is under way (the shell clears it when it rebuilds its markup). */
  loading: ShellField<boolean>;
  /** The words of the card shown while the chunk loads, and of the card shown when it fails. */
  loadingKey: BuilderTextKey;
  failedKey: BuilderTextKey;
  /** What a mounted surface is handed on every sync. */
  feed(shell: ShellInternals, element: E): void;
  /** What a new surface is handed before it is connected. */
  configure(shell: ShellInternals, element: E): void;
  /** How it gets the builder's words once connected and held: `applyPanelTexts` unless said otherwise. */
  words?(shell: ShellInternals): void;
  /** What follows the words and `data-phone` (focus, a pending open). */
  afterMount?(shell: ShellInternals, element: E): void;
}

/**
 * Shows or hides a surface's host and, while it is on, feeds the surface the shell holds or loads
 * it: a loading card meanwhile, then the element made, configured, connected and held; a failure
 * card with Retry when the chunk does not arrive or the element cannot be wired. The load holds
 * a ticket on the shell's markup, so a chunk that arrives after the markup was rebuilt lands
 * nowhere.
 */
function syncSurface<M, E extends HTMLElement>(shell: ShellInternals, surface: LazySurface<M, E>): void {
  const host = shell.rootNode.querySelector<HTMLElement>(`[data-${surface.name}-host]`);
  if (!host) {
    return;
  }
  const fields = shell as unknown as Record<string, unknown>;
  const on = surface.on(shell);
  host.hidden = !on;
  surface.toggled?.(shell, on);
  if (!on) {
    surface.hidden?.(shell);
    return;
  }
  const mounted = fields[surface.element] as E | undefined;
  if (mounted) {
    surface.feed(shell, mounted);
    return;
  }
  if (fields[surface.loading]) {
    return;
  }
  fields[surface.loading] = true;
  host.innerHTML = loadingCard(shell, surface.loadingKey);
  const failed = (cause: unknown): void =>
    surfaceFailed(shell, host, surface.failedKey, `data-${surface.name}-retry`, cause);
  const ticket = hold(shellDom(shell));
  surface.load().then(
    whileHeld(ticket, (module) => {
      fields[surface.loading] = false;
      try {
        const element = document.createElement(surface.tag(module)) as E;
        // It declares the token defaults on its own host: the theme goes on it too (themeTargets).
        shell.paintThemeVars(element);
        surface.configure(shell, element);
        host.replaceChildren(element);
        fields[surface.element] = element;
        (surface.words ?? applyPanelTexts)(shell);
        element.toggleAttribute("data-phone", shell.phone);
        surface.afterMount?.(shell, element);
      } catch (cause) {
        fields[surface.element] = undefined;
        failed(cause);
      }
    }),
    whileHeld(ticket, (cause: unknown) => {
      fields[surface.loading] = false;
      failed(cause);
    })
  );
}

/** The form's own controller, the one every workspace surface edits. */
function formController(shell: ShellInternals): BuilderController {
  return shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
}

const logicSurface: LazySurface<LogicSurfaceModule, DatumBuilderLogicElement> = {
  name: "logic",
  load: () => loadLogicSurface(),
  tag: (module) => module.DATUM_BUILDER_LOGIC_TAG,
  on: (shell) => shell.workspaceValue === "logic",
  element: "logicEl",
  loading: "logicLoading",
  loadingKey: "shell.load.logic",
  failedKey: "shell.load.failed.logic",
  feed: (shell, element) => {
    element.controller = formController(shell);
    feedTestsPins(shell);
    flushPendingRuleOpen(shell);
  },
  configure: (shell, element) => {
    element.definition = () => shell.logicDefinitionSource?.();
    element.controller = formController(shell);
    element.openableDocuments = {
      pdf: featureOn(shell.featuresValue, "pdf"),
      journeys: featureOn(shell.featuresValue, "journeys")
    };
  },
  // Logic lists the wired functions, so it is given them with its words.
  words: (shell) => {
    applyPanelTexts(shell);
    applyFormulaFunctions(shell);
  },
  afterMount: (shell, element) => {
    feedTestsPins(shell);
    // The selection carries over: its rule opens, when it has one.
    const selected = element.controller?.selectedComponentId();
    if (selected !== undefined) {
      element.openRuleFor(selected);
    }
    // A rule the Tests panel asked for wins over the selection's.
    flushPendingRuleOpen(shell);
  }
};

/**
 * Logic's surface: shown while Logic is on, its chunk loaded the first time, a
 * card with Retry when the load fails. It gets the form's controller and the
 * whole definition (for the journeys' and layouts' rules it lists read-only).
 */
function syncLogic(shell: ShellInternals): void {
  syncSurface(shell, logicSurface);
}

/** Whether a designer's workspace is showing its overview: the workspace on, no document's designer on the page. */
export function onOverview(shell: ShellInternals): boolean {
  return isDesignerWorkspace(shell.workspaceValue) && shell.activeMode.id === PRIMARY_BUILDER_MODE;
}

/** Whether the workspace on the page puts the canvas and the inspector away (the styles' `display: none` for these). */
export function canvasPutAway(shell: ShellInternals): boolean {
  return isSurfaceWorkspace(shell.workspaceValue) || onOverview(shell);
}

/**
 * Tells the canvas and the inspector whether the workspace on the page puts them away
 * (`BuilderPanelElement.covered`): put away they draw nothing, and brought back they draw what they
 * missed before this returns. The canvas first, since the inspector reads how it draws the
 * selection. A shell under the wide layout never covers them: there the panels are sheets and
 * drawers that come and go over one another, and each stays drawn.
 *
 * Put away at any width, their dialogs close first, as Data's and Languages' do when those are left
 * (the Form panel's close as it is hidden): a modal dialog must not outlive what it is drawn in,
 * and a covered panel would not draw it closed.
 */
export function syncCovered(shell: ShellInternals): void {
  const { canvasEl, propertiesEl, formSettingsEl } = drawnParts(shell);
  const away = canvasPutAway(shell);
  if (
    away &&
    [canvasEl, propertiesEl, formSettingsEl].some((panel) => panel?.shadowRoot?.activeElement?.closest("dialog"))
  ) {
    // Only code can switch under a modal dialog. The keyboard was in it, and goes to the workspace's tab.
    rescueFallenFocus(shell);
  }
  const covered = away && !shell.phone && !shell.narrow && !shell.medium;
  for (const panel of [canvasEl, propertiesEl]) {
    if (panel) {
      if (away) {
        panel.closeDialogs();
      }
      panel.covered = covered;
    }
  }
}

/**
 * Puts the form back on the page from a designer. `toOverview`: the workspace stays a designer's,
 * on its overview ("‹ Layouts", the other designer's tab); otherwise reflectMode takes the form's
 * last workspace.
 */
export function bringFormBack(shell: ShellInternals, toOverview: boolean): void {
  shell.returningToOverview = toOverview;
  void activateMode(shell, shell.modeMap.get(PRIMARY_BUILDER_MODE)!).finally(() => {
    shell.returningToOverview = false;
  });
}

/**
 * The bar's "‹ Journeys" / "‹ Layouts", leading the document's pill: shown while a journey's or a
 * PDF layout's designer is on the page, worded for the overview it leads back to.
 */
export function syncOverviewBack(shell: ShellInternals): void {
  const button = shell.rootNode.querySelector<HTMLElement>("[data-overview-back]");
  if (!button) {
    return;
  }
  const workspace = shell.workspaceValue;
  const shown = isDesignerWorkspace(workspace) && !onOverview(shell);
  button.hidden = !shown;
  shell.rootNode
    .querySelector<HTMLElement>("[data-overview-back-sep]")
    ?.toggleAttribute("hidden", !shown || !shell.showModeSwitchValue);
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
export function backToOverview(shell: ShellInternals): void {
  if (shell.activeMode.id === PRIMARY_BUILDER_MODE) {
    return;
  }
  shell.activeController.requestLeave(
    whileHeld(hold(holds(() => shell.activeMode.id !== PRIMARY_BUILDER_MODE)), () => bringFormBack(shell, true))
  );
}

/** Whether `element` is drawn as far as the markup says: connected, with no `hidden` on it or above it, through shadow roots. */
export function shownDeep(element: Element | undefined): boolean {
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
export function shownFocus(shell: ShellInternals): HTMLElement | undefined {
  const active = deepActiveElement(shell);
  return active && shownDeep(active) ? active : undefined;
}

/**
 * After a switch between an overview and a designer, focus that went down with
 * what the author pressed (a card's Open, "‹ Journeys", the back title, the last document's
 * Delete) lands somewhere drawn: the overview's card for the document just left, else its New;
 * a designer's canvas; otherwise the workspace's own control. Focus elsewhere is left alone.
 */
export function rescueFocus(
  shell: ShellInternals,
  left: { modeId: string; documentId: string | undefined } | undefined
): void {
  if (!drawnParts(shell).wrapEl || shownFocus(shell)) {
    return;
  }
  if (onOverview(shell)) {
    const documentId = left && workspaceForMode(left.modeId) === shell.workspaceValue ? left.documentId : undefined;
    if (shell.overviewEl) {
      shell.overviewEl.focusCard(documentId);
    } else {
      shell.pendingOverviewFocus = { documentId };
    }
    return;
  }
  const page = shell.canvasEl.shadowRoot?.querySelector<HTMLElement>(".canvas-page");
  if (shell.workspaceValue === "form" || shell.activeMode.id !== PRIMARY_BUILDER_MODE) {
    if (page && shownDeep(page)) {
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
function syncOverview(shell: ShellInternals): void {
  // Read when the overview is on, where the workspace is a designer's.
  const section = shell.workspaceValue as OverviewSection;
  const what = section === "pdf" ? "layouts" : "journeys";
  const modes = [...shell.modeMap.keys()].filter((id) => id !== PRIMARY_BUILDER_MODE);
  syncSurface<OverviewSurfaceModule, DatumBuilderOverviewElement>(shell, {
    name: "overview",
    load: () => loadOverviewSurface(),
    tag: (module) => module.DATUM_BUILDER_OVERVIEW_TAG,
    on: onOverview,
    toggled: (shell, overview) => {
      // From an overview into a designer, the designer opens bare: no panel is chosen for the author.
      const wasDesigner = shell.designerShown;
      shell.designerShown = isDesignerWorkspace(shell.workspaceValue) && !overview;
      shell.overviewShown = overview;
      // Back on the overview from a designer: its drawer is put away.
      if (overview && wasDesigner && shell.activePanel !== undefined) {
        setPanel(shell, undefined);
      }
      shell.wrapEl.toggleAttribute("data-overview", overview);
      syncOverviewBack(shell);
    },
    hidden: (shell) => {
      shell.pendingOverviewFocus = undefined;
    },
    element: "overviewEl",
    loading: "overviewLoading",
    loadingKey: `shell.load.${what}`,
    failedKey: `shell.load.failed.${what}`,
    feed: (shell, element) => {
      element.section = section;
      element.controller = formController(shell);
      element.modes = modes;
      element.refresh();
    },
    configure: (shell, element) => {
      // The workspace may have moved on while the chunk came.
      element.section = isDesignerWorkspace(shell.workspaceValue) ? shell.workspaceValue : section;
      element.definition = () => shell.logicDefinitionSource?.();
      element.modes = modes;
      element.controller = formController(shell);
    },
    afterMount: (shell, element) => {
      // Focus that went down with a designer waits for the overview's cards.
      const pending = shell.pendingOverviewFocus;
      shell.pendingOverviewFocus = undefined;
      if (pending && shell.overviewShown && !shownFocus(shell)) {
        element.focusCard(pending.documentId);
      }
    }
  });
}

const dataSurface: LazySurface<DataSurfaceModule, DatumBuilderDataElement> = {
  name: "data",
  load: () => loadDataSurface(),
  tag: (module) => module.DATUM_BUILDER_DATA_TAG,
  on: (shell) => shell.workspaceValue === "data",
  hidden: (shell) => {
    // A modal dialog must not outlive its host's hiding, as Languages' do not.
    shell.dataEl?.closeDialogs();
  },
  element: "dataEl",
  loading: "dataLoading",
  loadingKey: "shell.load.data",
  failedKey: "shell.load.failed.data",
  feed: (shell, element) => {
    element.controller = formController(shell);
  },
  configure: (shell, element) => {
    element.definition = () => shell.logicDefinitionSource?.();
    element.importEnabled = featureOn(shell.featuresValue, "data-model");
    element.jsonEnabled = featureOn(shell.featuresValue, "json");
    element.controller = formController(shell);
  }
};

/**
 * Data's surface: shown while Data is on, its chunk loaded the first time, a card
 * with Retry when the load fails. It edits the form's controller through the selection's draft.
 */
function syncData(shell: ShellInternals): void {
  syncSurface(shell, dataSurface);
}

const languagesSurface: LazySurface<LanguagesSurfaceModule, DatumBuilderLanguagesElement> = {
  name: "languages",
  load: () => loadLanguagesSurface(),
  tag: (module) => module.DATUM_BUILDER_LANGUAGES_TAG,
  on: (shell) => shell.workspaceValue === "languages",
  hidden: (shell) => {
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
  },
  element: "languagesEl",
  loading: "languagesLoading",
  loadingKey: "shell.load.languages",
  failedKey: "shell.load.failed.languages",
  feed: (shell, element) => {
    feedLanguages(shell, element);
    element.shown = true;
  },
  configure: (shell, element) => {
    feedLanguages(shell, element);
    // The workspace may have moved on while the chunk came: a surface connected hidden draws
    // nothing until syncLanguages shows it, and the next visit hands the modes' texts again.
    const visiting = shell.workspaceValue === "languages";
    element.shown = visiting;
    if (!visiting && shell.languagesFed) {
      shell.languagesFed.visiting = false;
    }
  },
  afterMount: (shell) => deliverLanguagesFocus(shell)
};

/**
 * Languages' surface: shown while Languages is on, its chunk loaded the first time,
 * a card with Retry when the load fails. It edits the form's controller; the other modes' texts
 * (a journey's wording) are listed with it, read only, refreshed on every visit.
 */
function syncLanguages(shell: ShellInternals): void {
  syncSurface(shell, languagesSurface);
}

const printSurface: LazySurface<PrintSurfaceModule, DatumBuilderPrintElement> = {
  name: "print",
  load: () => loadPrintSurface(),
  tag: (module) => module.DATUM_BUILDER_PRINT_TAG,
  on: (shell) => shell.workspaceValue === "print",
  hidden: (shell) => {
    // Hidden, the surface draws nothing: an edit made elsewhere is drawn when Print is back.
    if (shell.printEl) {
      shell.printEl.shown = false;
    }
  },
  element: "printEl",
  loading: "printLoading",
  loadingKey: "shell.load.print",
  failedKey: "shell.load.failed.print",
  feed: (shell, element) => {
    feedPrint(shell, element);
    element.shown = true;
  },
  configure: (shell, element) => {
    feedPrint(shell, element);
    // The workspace may have moved on while the chunk came.
    element.shown = shell.workspaceValue === "print";
  }
};

/**
 * Print's surface: shown while Print is on, its chunk loaded the first time, a card with Retry
 * when the load fails. It edits the form's controller; its samples are its own, never the form's.
 */
function syncPrint(shell: ShellInternals): void {
  syncSurface(shell, printSurface);
}

/** What Print draws from: the form's controller, the whole definition, the canvas's answers and renderer set-up, a journey's runtime. */
export function feedPrint(shell: ShellInternals, element: DatumBuilderPrintElement): void {
  element.definition = () => shell.logicDefinitionSource?.();
  element.formulaFunctions = shell.formulaFunctionsValue;
  element.testsEnabled = featureOn(shell.featuresValue, "tests");
  element.printTheme = shell.printThemeValue;
  element.historyStep = shell.surfaceHistoryStep;
  element.sources = shell.printSourcesValue ??= {
    tryAnswers: () => shell.canvasEl.previewRuntime()?.state().values,
    hasJourney: () =>
      Array.isArray(journeysBlock(shell)?.journeys) && (journeysBlock(shell)!.journeys as unknown[]).length > 0,
    // A print's own session, never Try it's: the journey Try it runs in Journeys is left as it is.
    journeySession: (answers) =>
      opensAsJourney(shell) ? shell.modeMap.get(DESIGNER_WORKSPACES.journeys)?.printSession?.(answers) : undefined,
    configureRenderer: (renderer) => shell.canvasEl.configurePrintRenderer(renderer)
  };
  element.controller = formController(shell);
}

/** The definition's `journey` block as the modes hold it. */
export function journeysBlock(shell: ShellInternals): { journeys?: unknown; opensAs?: unknown } | undefined {
  return [...shell.modeMap.values()]
    .flatMap((mode) => mode.localeDocument?.() ?? [])
    .find((document) => document.id === "journeys")
    ?.read() as { journeys?: unknown; opensAs?: unknown } | undefined;
}

/** Whether the form opens as a journey (it has one, and does not open as a form). */
export function opensAsJourney(shell: ShellInternals): boolean {
  const block = journeysBlock(shell);
  return Array.isArray(block?.journeys) && block.journeys.length > 0 && block.opensAs !== "form";
}

/** The catalog the host's translations source answers now, if it has one and it answers. */
export function hostCatalogData(shell: ShellInternals): TranslationCatalog | undefined {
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
export function feedLanguages(shell: ShellInternals, element: DatumBuilderLanguagesElement): void {
  const controller = formController(shell);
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
export function languagesExtraTexts(shell: ShellInternals, words: BuilderTextOptions): TranslatableText[] {
  return [...shell.modeMap.values()].flatMap((mode) =>
    mode.id !== PRIMARY_BUILDER_MODE && mode.translatableTexts ? (mode.translatableTexts(words) ?? []) : []
  );
}

/** The modes' texts Languages lists under PDF (`BuilderMode.languageTexts`). */
export function languagesPdfTexts(shell: ShellInternals, words: BuilderTextOptions): TranslatableText[] {
  return [...shell.modeMap.values()].flatMap((mode) => mode.languageTexts?.(words) ?? []);
}

/** Every surface by its {@link LazySurface.name}: a workspace change syncs them in this order. */
const SURFACE_SYNCS: Readonly<Record<string, (shell: ShellInternals) => void>> = {
  logic: syncLogic,
  data: syncData,
  languages: syncLanguages,
  print: syncPrint,
  overview: syncOverview
};

/** Shows the surface of the workspace on the page and hides the others. */
export function syncSurfaces(shell: ShellInternals): void {
  for (const sync of Object.values(SURFACE_SYNCS)) {
    sync(shell);
  }
}

/** Retry on a surface's failure card: that surface is loaded again. */
export function retrySurface(shell: ShellInternals, target: Partial<Element> | null): void {
  for (const [name, sync] of Object.entries(SURFACE_SYNCS)) {
    if (target?.closest?.(`[data-${name}-retry]`)) {
      sync(shell);
    }
  }
}
