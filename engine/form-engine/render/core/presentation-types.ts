// The presentation tree's types: the nodes the fold (presentation-tree.ts) makes of a render
// output, the tree it returns, and what it reads and takes. presentation-tree.ts re-exports every
// exported one.
import type { FormTextCatalog, FormTextResolver } from "../../core/localization/form-texts.js";
import type { FormTranslations, LanguagePack } from "../../core/localization/translations.js";
import type { TranslationCatalog } from "../../core/schema/contracts.js";
import type { StepStatus, StepsNavigationState } from "../../core/schema/steps.js";
import type { DataGridLayout } from "../../core/schema/data-grid.js";
import type { LayoutSpec, RenderComponentModel } from "./component-model.js";
import type { RenderMode } from "./render-contracts.js";
import type { RenderJourneyMeta } from "./journey-render.js";
import type { JourneyRenderKit } from "./journey-render-kit.js";

/** A tab or step a node sits behind: which one must be open for the node to be seen, outermost first. */
export type PresentationReveal =
  { kind: "tab"; tabsId: string; slotId: string } | { kind: "step"; stepsId: string; stepId: string };

interface NodeBase {
  /** The component id (for a page: the page id). */
  id: string;
  /**
   * The instance: the component id, or for a component drawn in a row of a collection its
   * row-scoped field id (every row's copy shares the component id).
   */
  key: string;
  /** The model the node folds; absent on a page, which is no component. */
  model?: RenderComponentModel;
  /**
   * Whether the model is visible (`false` only when the fold keeps hidden components): a rule
   * hides it, or a screen fold kept a component drawn on paper only ({@link paperOnly}).
   */
  visible: boolean;
  /** A screen fold that keeps hidden components kept this one, which is drawn on paper only (`print.on: "paper"`). */
  paperOnly?: true;
  /** The tabs and steps that must be open for this node to be seen, outermost first. */
  reveal: PresentationReveal[];
}

/** A component the binding draws as one piece: an input, a button, static content, an image. */
export interface PresentationField extends NodeBase {
  kind: "field";
  model: RenderComponentModel;
  /** The type written on the component. */
  type: string;
  /** The engine type it is read as (itself for an engine type; its base in the definition's `kinds` map otherwise). */
  base: string;
  /** In a row of a collection: the row's label ("Row 2", "Child 2"), for a summary line or a hidden header. */
  rowLabel?: string;
}

/** One slot of a container, with the nodes folded into it. */
export interface PresentationSlot {
  slotId: string;
  children: PresentationNode[];
}

/** A container drawn as a group around its children: a fieldset, panel, section, layout grid, row, button group, a lone step. */
export interface PresentationGroup extends NodeBase {
  kind: "group";
  model: RenderComponentModel;
  type: string;
  base: string;
  /** The author's label; absent when the author gave none (the group is then unnamed). */
  legend?: string;
  /** The description, under the legend; absent without a legend, which it rides with. */
  hint?: string;
  /** The legend is visually hidden (it still names the group). */
  hideLegend: boolean;
  /** `configuration.legendMark`: the required or optional mark after the legend. */
  legendMark?: "required" | "optional";
  /** Nesting depth, counted from the form's heading level (`headingLevel`, 1 by default) for a container directly in the form or page: it heads itself a level under this. */
  level: number;
  layout: LayoutSpec;
  classNames: string[];
  /** The slots in drawn order; `children` is every slot's children in that order. */
  slots: PresentationSlot[];
  children: PresentationNode[];
  /** No adapter the caller knows and no engine container of that base: reported, drawn as a plain group. */
  unknown?: true;
}

export interface PresentationTab {
  slotId: string;
  /** The tab's label in the form's language, else "Tab n" by its place. */
  label: string;
  /** Blocking errors on the components inside the tab. */
  errorCount: number;
  children: PresentationNode[];
}

export interface PresentationTabs extends NodeBase {
  kind: "tabs";
  model: RenderComponentModel;
  type: string;
  /** The engine type it is drawn as: `tabs`, for the engine's own and for a type the definition's `kinds` map gives that base. */
  base: string;
  legend?: string;
  hint?: string;
  hideLegend: boolean;
  level: number;
  classNames: string[];
  /** Every slot the tabs declare or a child occupies, in that order. */
  tabs: PresentationTab[];
}

export interface PresentationStep {
  id: string;
  model: RenderComponentModel;
  /** The step's label, else "Step n" by its place. */
  label: string;
  status: StepStatus;
  /** What a screen reader hears after the label: "completed", "not completed", or nothing for the active step. */
  statusText: string;
  /** "Step 2 of 3": the words a step heading opens with. */
  tag: string;
  /**
   * A rule hides it (or, on a screen, it is drawn on paper only): listed (the indicator counts
   * it) but holding nothing unless the fold keeps hidden components.
   */
  visible: boolean;
  /** Kept by a screen fold that keeps hidden components, though drawn on paper only. */
  paperOnly?: true;
  /** Drawn now: the active step on a live form, every step in a review. */
  shown: boolean;
  hideLabel: boolean;
  classNames: string[];
  slots: PresentationSlot[];
  children: PresentationNode[];
}

export interface PresentationSteps extends NodeBase {
  kind: "steps";
  model: RenderComponentModel;
  type: string;
  level: number;
  classNames: string[];
  activeStepId: string | undefined;
  /** "Step n of N" for the active step; empty when the container holds no step. */
  progress: string;
  steps: PresentationStep[];
  /** What else the container holds beside its steps (not drawn by the engine's markup either). */
  others: PresentationNode[];
  /** The step Back goes to, with its words; absent on the first step and in a review. */
  back?: { stepId: string; label: string };
  /** The step Continue goes to, with its words; absent on the last step and in a review. */
  next?: { stepId: string; label: string };
}

export interface PresentationGridColumn {
  id: string;
  /** The column's heading: its component's label, empty when the author gave none. */
  label: string;
  required: boolean;
  model: RenderComponentModel;
}

export interface PresentationGridCell {
  columnId: string;
  /** The row's copy of the column's component, folded (a container column holds several). Empty when the row draws none. */
  children: PresentationNode[];
}

export interface PresentationGridRow {
  index: number;
  /**
   * The row's identity: the grid's key and the entry's stable key (`row.rowKey`), which a
   * removal or a move leaves with the row; positional (`collectionPath[index]`) only when the
   * output carries no entry keys.
   */
  key: string;
  /** The entry's own stable key in its collection (`runtime.entryKeys`), when the output carries one. */
  rowKey?: string;
  label: string;
  cells: PresentationGridCell[];
  /** The row buttons that can be pressed now (the grid offers them, the bounds allow, nothing is locked). */
  canRemove: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
}

/** A collection-bound container: a data grid, or a repeating section drawn the same way stacked. */
export interface PresentationGrid extends NodeBase {
  kind: "grid";
  model: RenderComponentModel;
  type: string;
  base: string;
  legend?: string;
  hint?: string;
  hideLegend: boolean;
  legendMark?: "required" | "optional";
  level: number;
  classNames: string[];
  collectionPath: string;
  /** The grid's layout setting; a repeating section is `stacked`. */
  layout: DataGridLayout;
  showHeader: boolean;
  showRowNumbers: boolean;
  columns: PresentationGridColumn[];
  rows: PresentationGridRow[];
  /** The buttons the grid offers (live form only); each may still be disabled, see the row's and {@link canAdd}. */
  actions: { add: boolean; remove: boolean; reorder: boolean };
  canAdd: boolean;
  minRows: number;
  maxRows: number | undefined;
  /** Disabled or read-only: no button can be pressed. */
  locked: boolean;
  captions: { add: string; remove: string; moveUp: string; moveDown: string; empty: string; actions: string };
  /** The grid's own blocking errors, then each cell error no drawn row owns, worded. */
  errorMessages: string[];
}

/** A journey page, or one page of a printed journey's path. */
export interface PresentationPage extends NodeBase {
  kind: "page";
  /** The page's heading in the form's language; empty for an untitled page, which draws none. */
  title: string;
  description?: string;
  /** "Page n of N" when the journey counts its question pages. */
  progress?: string;
  heading: "shown" | "hidden";
  back?: { pageId: string; label: string };
  /** Continue on an inner question page, Submit on the last unless the page has its own; none on an exit page. */
  action?: { kind: "continue" | "submit"; label: string };
  /** A server check is out: the words of the checking line. */
  checking?: string;
  /** The page meta the node was folded from; absent for a page of {@link PresentationFoldOptions.pages}. */
  journey?: RenderJourneyMeta;
  children: PresentationNode[];
}

export type PresentationNode =
  PresentationField | PresentationGroup | PresentationTabs | PresentationSteps | PresentationGrid | PresentationPage;

export interface PresentationTree {
  mode: RenderMode;
  locale: string;
  /** The form's top nodes; on a journey page, the page alone. */
  nodes: PresentationNode[];
  /** The journey page, when one is drawn (the same object as `nodes[0]`). */
  page?: PresentationPage;
  /** Every field in drawn order, rows included. */
  fields: PresentationField[];
  /** Containers folded as plain groups because nothing knows their type, once per component. */
  unknownContainers: Array<{ componentId: string; type: string }>;
  /** The form texts the tree was worded with, for what the renderer words itself (the summary heading, a notice). */
  text: FormTextResolver;
}

/** What the fold reads from a render output. */
export interface PresentationFoldInput {
  mode: RenderMode;
  components: readonly RenderComponentModel[];
  meta: {
    navigation: StepsNavigationState;
    journey?: RenderJourneyMeta | undefined;
  };
}

export interface PresentationFoldOptions {
  /** The language the output was built in (the state's locale). */
  locale: string;
  /** The host's form texts (`ErrorWordingSources.texts`); a journey's and its page's sit over them. */
  texts?: FormTextCatalog | undefined;
  /** The binding's language pack, under the host's texts and over the engine's English. */
  bindingTexts?: FormTextCatalog | undefined;
  /** The binding's language pack by locale (`LiveBinding.texts`), under the form's `texts` translations and over the engine's English. */
  bindingPack?: LanguagePack | undefined;
  /** The definition's own translations. */
  translations?: FormTranslations | undefined;
  /** The host's translations; an entry there wins over the definition's. */
  translationCatalog?: TranslationCatalog | undefined;
  /** The definition's `kinds` map (type -> engine type). */
  kinds?: Readonly<Record<string, string>> | undefined;
  /** What picks a journey page's components; the default kit when absent (the Noop draws the form whole). */
  journeyKit?: JourneyRenderKit | undefined;
  /** Keep hidden components (`visible: false` on their nodes), as the builder canvas and a print plan want. */
  includeHidden?: boolean | undefined;
  /**
   * What the tree is drawn on. `"screen"` (the live renderer) leaves out a component drawn on
   * paper only (`print.on: "paper"` where `paperOnlyApplies`), as it leaves out a hidden one;
   * `"paper"` (print) and absent fold every component.
   */
  surface?: "screen" | "paper" | undefined;
  /**
   * Keep an engine container with nothing in it (a group, tabs or steps whose slots are all
   * empty) rather than leaving it out: the builder canvas, where an empty container is a place
   * to drop the first component into.
   */
  keepEmpty?: boolean | undefined;
  /**
   * How a collection-bound container folds its rows: one per entry (`"entries"`, the default), or
   * the template's children at their own ids as its one row, with no row button (`"template"`,
   * what the builder canvas draws while editing).
   */
  dataGridRows?: "entries" | "template" | undefined;
  /** A container type the caller can draw although it is no engine container (a plugin's): not reported. */
  isKnownContainer?: ((type: string, model: RenderComponentModel) => boolean) | undefined;
  /**
   * Each data grid's row bounds as the runtime last worked them out (`FormRuntime.dataGridRowBounds`):
   * its formulas' where they came to a whole number. A grid not named keeps its configuration's.
   */
  dataGridRowBounds?: Readonly<Record<string, { minRows: number; maxRows: number | undefined }>> | undefined;
  /**
   * The most rows a collection may hold (`FormRuntime.rowsCap`, the host's cap): a grid or a
   * repeating section holding that many offers no Add. Absent, 500.
   */
  rowsCap?: number | undefined;
  /**
   * A printed journey's path: the whole form folded into one page per entry, in order, each holding
   * the components it lists (with their subtrees), each component once: on the earliest page that
   * lists it or a container holding it. Wins over `meta.journey`.
   */
  pages?:
    | ReadonlyArray<{ pageId: string; title: string; description?: string | undefined; members: readonly string[] }>
    | undefined;
  /**
   * The form's own heading level, its place in the page's outline (the host's `headingLevel`); 1
   * when left out. A container directly in the form (or a journey page) is at this level and
   * heads itself a level under it; a printed journey's pages head at it, their containers one
   * level further down.
   */
  headingLevel?: number | undefined;
}
