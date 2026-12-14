/**
 * The activity strip's own panels as one table, and what derives from it: the strip's markup,
 * the panels a workspace opens on, the ones `persist-panels` puts back and the loaders of the
 * panels whose body is a chunk of its own. Data and pure functions, apart from the element.
 */
import type { BuilderWords, BuilderTextKey } from "../../logic/builder-texts.js";
import { escapeHtml } from "../../../render/core/escape-html.js";
import type { IconSet } from "../../../render/icons/icon-set.js";
import type { DatumIconName } from "../../../render/icons/icon-names.js";
import {
  CHROME_PANEL_TAG as DATUM_BUILDER_CHROME_PANEL_TAG,
  chromePanelLoaded,
  loadChromePanel
} from "../../chrome/chrome-panel-loader.js";
import {
  VARIABLES_PANEL_TAG as DATUM_BUILDER_VARIABLES_PANEL_TAG,
  loadVariablesPanel,
  variablesPanelLoaded
} from "../../variables/variables-panel-loader.js";
import {
  TESTS_PANEL_TAG as DATUM_BUILDER_TESTS_PANEL_TAG,
  loadTestsPanel,
  testsPanelLoaded
} from "../../form-tests/tests-panel-loader.js";
import type { RememberedPanel } from "../panel-memory.js";
import type { DatumBuilderPanel } from "./element-types.js";
import type { BuilderWorkspace } from "./workspace-ids.js";
import { glyphSlot } from "./glyphs-and-keys.js";

/**
 * One of the shell's own strip panels: its strip item and what the shell does with it. The one
 * table every panel list derives from — the strip's
 * markup, which panels a strip click may open, which ones `persist-panels` puts back and which
 * element each one shows — so a panel is added, moved to a workspace or dropped in one place.
 * A host's own panels are not here: they name themselves through their `data-panel`.
 */
export interface ShellPanel {
  id: RememberedPanel;
  /**
   * The item's words live in the builder text catalog: `shell.panel.<id>.label` (its accessible
   * name), `.title` (its tooltip) and, when the label is too long for a phone's bottom bar,
   * `.short` (the word under the item). This flag says the item has a `.short`.
   */
  short?: boolean;
  /**
   * The item's accessible name is `shell.panel.<id>.name`, not its label: for an item whose `.short`
   * is not a word of its label, so the name a screen reader says starts with the word on the item.
   */
  named?: boolean;
  glyph: DatumIconName;
  /** A data attribute the item carries for the code and tests that find it, without its value. */
  marker?: string;
  /** Put back by `persist-panels` (see savePanels). */
  remembered: boolean;
  /** The workspaces whose strip shows the item. */
  workspaces: readonly BuilderWorkspace[];
}

export const SHELL_PANELS: readonly ShellPanel[] = [
  // "Form settings", not "Form": the Form workspace's tab has that name.
  {
    id: "form",
    short: true,
    glyph: "form-panel",
    marker: "data-form-panel-item",
    remembered: true,
    workspaces: ["form", "journeys", "pdf"]
  },
  {
    id: "chrome",
    short: true,
    glyph: "chrome-panel",
    marker: "data-chrome-panel-item",
    remembered: true,
    workspaces: ["form"]
  },
  // Every workspace reaches the palette from Add above the strip: the item is never on the strip
  // (features.ts hides it), and stays only as the panel's entry, offered where a palette is.
  {
    id: "components",
    short: true,
    named: true,
    glyph: "components-panel",
    remembered: true,
    workspaces: ["journeys", "pdf"]
  },
  // The form's fields beside a journey's step: offered while the Step view is up (`fieldsOffered`).
  {
    id: "fields",
    short: true,
    glyph: "fields-panel",
    marker: "data-fields-panel-item",
    remembered: true,
    workspaces: ["journeys"]
  },
  { id: "outline", glyph: "outline-panel", remembered: true, workspaces: ["form", "logic", "journeys", "pdf"] },
  {
    id: "variables",
    glyph: "variables-panel",
    marker: "data-variables-panel-item",
    remembered: true,
    workspaces: ["logic", "data", "journeys", "pdf", "print"]
  },
  // The form's scenarios: the same on every workspace, because tests are the form's. Remembered by
  // `persist-panels`; the panel then skips its opening run (see `restored` in adoptLazyPanel).
  {
    id: "tests",
    glyph: "tests-panel",
    marker: "data-tests-panel-item",
    remembered: true,
    workspaces: ["form", "logic", "data", "journeys", "pdf", "print"]
  },
  { id: "view", glyph: "view-panel", remembered: true, workspaces: ["form"] },
  // The builder's own settings: what the author tries the form with, never the form itself.
  {
    id: "settings",
    glyph: "settings-panel",
    marker: "data-settings-panel-item",
    remembered: true,
    workspaces: ["form", "logic", "data", "languages", "journeys", "pdf", "print"]
  }
];

/** The panel open when the shell first draws. */
export const INITIAL_PANEL: ShellPanel["id"] = "components";

/** The panel a workspace opens on until the author picks another there. */
/** Logic opens with no drawer: its own surface has the rule kinds where the drawer would be. */
export const WORKSPACE_DEFAULT_PANEL: Readonly<Record<BuilderWorkspace, DatumBuilderPanel | undefined>> = {
  form: "components",
  logic: undefined,
  // Data opens on its schema table; its import is a dialog the surface owns.
  data: undefined,
  // Languages opens on its own cards: the form's languages and every text.
  languages: undefined,
  // A designer opened from its overview opens with no panel; these apply when one is entered otherwise.
  journeys: "components",
  pdf: "components",
  // Print opens on its own card and sheet.
  print: undefined
};

/** The shell's own panels, the only ones `persist-panels` puts back (see savePanels). */
export const REMEMBERED_PANELS: readonly RememberedPanel[] = SHELL_PANELS.flatMap((panel) =>
  panel.remembered ? [panel.id] : []
);

/** The ids a strip click may open besides a host's own panels. */
export const STRIP_PANEL_IDS: ReadonlySet<string> = new Set(SHELL_PANELS.map((panel) => panel.id));

/** The strip panels whose body is a chunk of its own. */
export type LazyPanelId = "chrome" | "variables" | "tests";

/** How a lazy strip panel's body is fetched: the module once loaded, and the call that loads it. */
export interface LazyPanelLoader {
  /** The element's tag, the same one the side column's markup draws. */
  tag: string;
  /** The module when a load has finished (once per page), else `undefined`. */
  loaded(): { define(): void } | undefined;
  /** Fetches the module; the element is defined by the shell, after its host is hidden for the upgrade. */
  load(): Promise<unknown>;
}

export const LAZY_PANEL_LOADERS: Readonly<Record<LazyPanelId, LazyPanelLoader>> = {
  chrome: {
    tag: DATUM_BUILDER_CHROME_PANEL_TAG,
    loaded: () => {
      const module = chromePanelLoaded();
      return module ? { define: module.defineBuilderChromePanel } : undefined;
    },
    load: loadChromePanel
  },
  variables: {
    tag: DATUM_BUILDER_VARIABLES_PANEL_TAG,
    loaded: () => {
      const module = variablesPanelLoaded();
      return module ? { define: module.defineBuilderVariablesPanel } : undefined;
    },
    load: loadVariablesPanel
  },
  tests: {
    tag: DATUM_BUILDER_TESTS_PANEL_TAG,
    loaded: () => {
      const module = testsPanelLoaded();
      return module ? { define: module.defineBuilderTestsPanel } : undefined;
    },
    load: loadTestsPanel
  }
};

/**
 * The seam for a features list: the loader behind a strip panel whose body is lazy,
 * `undefined` for a panel drawn with the shell. SHELL_PANELS stays the static list of ids,
 * labels and workspaces; a caller that has turned a panel off skips this load.
 */
export function panelLoader(panelId: DatumBuilderPanel | undefined): LazyPanelLoader | undefined {
  return isLazyPanel(panelId) ? LAZY_PANEL_LOADERS[panelId] : undefined;
}

export function isLazyPanel(panelId: DatumBuilderPanel | undefined): panelId is LazyPanelId {
  return panelId === "chrome" || panelId === "variables" || panelId === "tests";
}

/** A strip panel's accessible name, from the builder text catalog. */
export function panelLabel(panel: ShellPanel, words: BuilderWords): string {
  return words.text(`shell.panel.${panel.id}.label` as BuilderTextKey);
}

/** A strip panel's tooltip, from the catalog. */
export function panelTitle(panel: ShellPanel, words: BuilderWords): string {
  return words.text(`shell.panel.${panel.id}.title` as BuilderTextKey);
}

/** A strip item's accessible name: its `.name` when it has one, else its label. */
export function panelName(panel: ShellPanel, words: BuilderWords): string {
  return panel.named ? words.text(`shell.panel.${panel.id}.name` as BuilderTextKey) : panelLabel(panel, words);
}

/** The word under a strip item: its `.short`, else its label. */
export function panelShort(panel: ShellPanel, words: BuilderWords): string {
  return panel.short ? words.text(`shell.panel.${panel.id}.short` as BuilderTextKey) : panelLabel(panel, words);
}

/** The strip's own items, in order. */
export function stripItems(icons: IconSet, words: BuilderWords): string {
  return SHELL_PANELS.map(
    (
      panel
    ) => `<button type="button" class="strip-btn" role="tab" data-panel="${panel.id}" aria-selected="${panel.id === INITIAL_PANEL}"
              aria-controls="side" data-tip="${escapeHtml(panelTitle(panel, words))}" data-tip-side="end" aria-label="${escapeHtml(panelName(panel, words))}" data-workspaces="${panel.workspaces.join(" ")}"${panel.marker ? ` ${panel.marker}` : ""}>${glyphSlot(icons, panel.glyph)}<span class="strip-label" aria-hidden="true">${escapeHtml(panelShort(panel, words))}</span></button>`
  ).join("\n            ");
}
