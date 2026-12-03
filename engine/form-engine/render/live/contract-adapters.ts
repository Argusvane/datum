/**
 * The binding contract's adapters: which node an adapter draws, its capability answers and
 * behaviour flags, and each adapter kind with the state the renderer hands it (a field, a group,
 * tabs, a data grid, steps). Types only (`contract.ts` re-exports them).
 */
import type { DrawingCapabilityId, DrawingSupport } from "../../registry/capabilities/drawing-capabilities.js";
import type { LayoutSpec, RenderComponentModel } from "../core/component-model.js";
import type { StepStatus } from "../../core/schema/steps.js";
import type { FieldEvents, FieldState, Words } from "./contract-state.js";
import type { TemplateResult } from "./lit.js";

// ── Capabilities ───────────────────────────────────────────────────────────────────────────

/** Which node an adapter draws: a leaf (an input, a button, static content), or one of the containers. */
export type AdapterKind = "field" | "group" | "tabs" | "grid" | "steps";

/**
 * An adapter's answers per drawing capability; a capability left out is `none`.
 *
 * - `drawn`: the adapter draws what the state carries for it, as authored, and the renderer adds
 *   the behaviour it owns for it. A count the adapter draws (its limit sentence under
 *   `characterCount.limitId`, its status) is `drawn` whoever counts: with
 *   `behaviour.countsCharacters: "renderer"` (the default) the renderer's announcer reads it out,
 *   and it speaks only for a count answered `drawn`.
 * - `degraded`: drawn in a reduced form, which the renderer may complete: a tooltip or a pending
 *   word folded into the hint, a notice drawn as hint-styled text with its severity word, row
 *   numbers that cannot be turned off. A degraded count is drawn but not announced. A design
 *   system's scripted component left on its no-JavaScript baseline is `degraded` only when
 *   what it draws is reduced; one whose markup is drawn as its script leaves it, with the
 *   behaviour the renderer's (the count, the reveal), is `drawn`.
 * - `none`: not drawn. The renderer leaves the capability's id out of `describedBy` and records
 *   `<component id>: <capability>` in `unsupported()` when the form uses it.
 */
export type CapabilityAnswers = Readonly<Partial<Record<DrawingCapabilityId, DrawingSupport>>>;

/**
 * Who does what beside the drawing, where the renderer would otherwise do it. Datum's code-point
 * count and its over-limit error always apply whatever `countsCharacters` says, and no adapter
 * writes `maxlength`. Who draws an error message is not a flag: the renderer draws none, so
 * whatever an adapter draws (its own markup, a component's property) is the field's only one.
 */
export interface AdapterBehaviour {
  /** Who runs the keys of a composite (tabs, a listbox): the component, or the renderer. */
  keyboard?: "component" | "renderer";
  /** Who counts and announces a counted field: the component, or the renderer's announcer. */
  countsCharacters?: "component" | "renderer";
}

// ── Adapters ───────────────────────────────────────────────────────────────────────────────

/** What every adapter has. */
export interface AdapterBase<State = unknown> {
  kind: AdapterKind;
  /** A name for the inspector and the conformance report. */
  name?: string;
  /**
   * When several adapters are given for one type, the first whose `when` holds draws; one
   * without `when` is the default. A field whose answer changes adapter between draws gets
   * new nodes. A `when` that throws is reported (`datum-binding-error`, hook `when`) and counts
   * as not holding.
   */
  when?(state: State): boolean;
  capabilities?: CapabilityAnswers;
  behaviour?: AdapterBehaviour;
}

/** Draws a leaf: an input, a choice, a date, a file field, a button, static content. */
export interface FieldAdapter<State extends FieldState = FieldState> extends AdapterBase<State> {
  kind: "field";
  template(state: State, on: FieldEvents): TemplateResult;
  /**
   * After every draw of the field, before it is painted, given its wrapper: a small touch no
   * attribute reaches. Runs again once `ready` resolves, so it must be safe to repeat.
   */
  after?(field: HTMLElement, state: State): void;
  /** Resolves when the field's component has drawn itself: the renderer waits, budgeted. Left out, the binding's `ready`. */
  ready?(field: HTMLElement): Promise<void>;
  /** Once, after `ready`: what lives as long as the field (a listener outside the template, a design system's scoped init). Returns its cleanup. */
  connect?(field: HTMLElement, state: State): (() => void) | void;
  /** Where focus goes (a summary link, an error, a new row), given the wrapper. Left out, the binding's, else the renderer's. */
  focusTarget?(field: HTMLElement, state: State): HTMLElement | null | undefined;
  /** A guard for a custom control the renderer's read-only guards cannot reach (a listbox of buttons). Returns its cleanup. */
  guard?(field: HTMLElement): (() => void) | void;
  /**
   * Who writes the ids the state names (`describedBy`: the hint, the notices, the count's limit,
   * the error): the binding's markup (the default), or the design system's component itself,
   * which writes ids of its own inside its shadow root (`hint-<id>`) and is told the words by
   * property. For `binding`, the renderer checks after every draw that each id in `describedBy`
   * is carried by an element of the form, and reports one that is not (`datum-binding-error`,
   * hook `ids`, once per field and id): a description the control names and nothing carries.
   */
  idsWrittenBy?: "binding" | "component";
}

/** A container's own words; never its children's, which come drawn. */
export interface GroupState {
  /** The component id. */
  id: string;
  key: string;
  type: string;
  base: string;
  /** Absent when the author gave no name: a plain group with nothing to read out. */
  legend?: string;
  hint?: string;
  hintId?: string;
  hideLegend: boolean;
  legendMark?: "required" | "optional";
  /** 1 for a container directly in the form or page; for a heading size. */
  level: number;
  layout: LayoutSpec;
  /** A layout grid's authored column spans out of 12 tracks (`6,4,2`), one per column in slot order; absent for equal columns. */
  spans?: readonly number[];
  classNames: readonly string[];
  /**
   * The engine's model, for what no state member carries (a plugin container's own
   * configuration, a design-time face's settings), as `FieldState.model` is for a field.
   */
  model?: RenderComponentModel;
  /** Every slot, drawn and keyed by the renderer, in drawn order. */
  slots: ReadonlyArray<{ slotId: string; content: TemplateResult }>;
  /** Every child on its own, drawn and keyed, across the slots in drawn order: a list draws one item per child (a button group as a `<ul>`). */
  items: readonly GroupItem[];
  /** Draws the items keyed by the renderer: use it rather than mapping `items`. */
  eachItem(draw: (item: GroupItem) => TemplateResult): TemplateResult;
  locale: string;
  dir: "ltr" | "rtl";
  words: Words;
  /** One of the container's own configuration texts worded for the locale, as `FieldState.text` words a field's. */
  text(property: string): string | undefined;
}

/** One child of a container, drawn: a field in its wrapper, or a container in its own. */
export interface GroupItem {
  /** The node's key; stable across draws. */
  key: string;
  content: TemplateResult;
}

/** Draws a container around its children, which the renderer drew; the adapter only says where they go. */
export interface GroupAdapter extends AdapterBase<GroupState> {
  kind: "group";
  template(state: GroupState, children: TemplateResult): TemplateResult;
  /**
   * For an adapter drawing the form root as no group: the renderer then names the `<form>`
   * element itself (`aria-label`) by the root's label, one name for the whole form instead of a
   * legend said again with each field. Left out, the adapter draws the root's name (a legend).
   */
  formLabelled?: true;
}

/** One tab as the renderer resolved it. */
export interface TabState {
  slotId: string;
  label: string;
  selected: boolean;
  /** The id the tab element must carry: the renderer runs the keys by it. */
  tabId: string;
  /** The id the panel must carry. */
  panelId: string;
  /**
   * Blocking errors inside the panel. Worded by the `tabHasErrors` form text, counted
   * (`words.plural("tabHasErrors", errorCount, { count: errorCount })`: "2 errors"), for a tab
   * that says it holds errors.
   */
  errorCount: number;
  /** Shows this tab. */
  select(): void;
  /** The panel's content, drawn and keyed. Every panel is drawn; all but the selected one hidden. */
  content: TemplateResult;
}

export interface TabsState extends Omit<
  GroupState,
  "slots" | "items" | "eachItem" | "layout" | "spans" | "legendMark"
> {
  tabs: readonly TabState[];
  /** Below the width the tabs fit (`LiveBinding.tabsNarrowBelow`): the renderer's narrow view, a contents list over the stacked panels. */
  narrow: boolean;
  /**
   * Every tab is drawn headed by its label, in order, with no strip: a review (`readonly` mode)
   * or a print. Every `TabState.selected` is true and `select` does nothing.
   */
  flat: boolean;
}

/** Draws a tabs container. Which tab shows, the arrow keys and opening a tab for an error are the renderer's. */
export interface TabsAdapter extends AdapterBase<TabsState> {
  kind: "tabs";
  template(state: TabsState): TemplateResult;
}

/** One column of a data grid. */
export interface GridColumn {
  id: string;
  label: string;
  required: boolean;
  /** A width hint (a CSS length or fraction) from the column's configuration. */
  width?: string;
}

/** One cell: a column's components in this row, drawn. */
export interface GridCell {
  columnId: string;
  content: TemplateResult;
  /** The cell holds a container, not fields directly: its fields keep their labels, which name them inside it. */
  group?: boolean;
}

/** One row of a data grid. */
export interface GridRow {
  /** 0-based. */
  index: number;
  /** The row's identity, for keying. */
  key: string;
  label: string;
  cells: readonly GridCell[];
  /** Present when the row can be removed now. */
  remove?: () => void;
  moveUp?: () => void;
  moveDown?: () => void;
}

export interface GridState extends Omit<GroupState, "slots" | "items" | "eachItem" | "layout" | "spans"> {
  /**
   * The layout to draw: `table` for an author's `table` or `auto`, `stacked` for `stacked` and a
   * repeating section, and `stacked` whatever the author chose for an adapter that draws no table
   * (`GridAdapter.layouts`). In `table` the cells' fields come with their labels hidden (the
   * column headings name them); in `stacked` they keep them.
   */
  layout: GridLayout;
  /**
   * The author left the layout to the form (`auto`): a table while the grid is wide, stacked
   * when it is not. `layout` is then `table`; a binding that cannot change with the width draws
   * that, one that can (Datum's, by container query) draws the setting itself. Never true for an
   * adapter that draws no table.
   */
  responsive: boolean;
  columns: readonly GridColumn[];
  showHeader: boolean;
  showRowNumbers: boolean;
  rows: readonly GridRow[];
  /** Draws the rows keyed by the renderer: use it rather than mapping `rows`. */
  eachRow(draw: (row: GridRow) => TemplateResult): TemplateResult;
  /**
   * The row buttons the grid offers at all (a live form only). A button it offers but cannot
   * press now (`add`, `remove`, `moveUp`, `moveDown` absent: a bound, a locked grid) is drawn
   * disabled; one it does not offer is not drawn.
   */
  offers: { add: boolean; remove: boolean; reorder: boolean };
  /** Present when a row can be added now. */
  add?: () => void;
  /** The id the Add button must carry: focus goes to it when the last row is removed. */
  addId: string;
  captions: { add: string; remove: string; moveUp: string; moveDown: string; empty: string; actions: string };
  /** The grid's own blocking errors, then each cell error no drawn row owns, worded. */
  errors: readonly string[];
  errorId?: string;
}

/** How a data grid lays out its rows: a table under column headings, or one block per row. */
export type GridLayout = "table" | "stacked";

/**
 * Draws a data grid or a repeating section. Rows, bounds and focus after a row button are the
 * renderer's. The adapter is chosen before the rows are drawn (its `layouts` decide whether the
 * cells' labels are hidden), so its `when` sees the grid's state with every cell's `content`
 * still empty.
 */
export interface GridAdapter extends AdapterBase<GridState> {
  kind: "grid";
  /**
   * The layouts it draws; left out, both. One that draws no table (a design system with no table
   * of inputs: rows as stacked fieldsets) is handed `layout: "stacked"` whatever the author chose,
   * with the cells' labels kept, since no column heading would name them.
   */
  layouts?: readonly GridLayout[];
  template(state: GridState): TemplateResult;
}

/** One step of a steps container. */
export interface StepState {
  id: string;
  label: string;
  status: StepStatus;
  statusText: string;
  /** "Step 2 of 3". */
  tag: string;
  shown: boolean;
  hideLabel: boolean;
  classNames: readonly string[];
  /** The id the step's heading must carry (`tabindex="-1"`): focus goes to it when the step opens. */
  headingId: string;
  /** The step's components, drawn in a wrapper that holds the DOM contract (`data-container-id` is the step's id). */
  content: TemplateResult;
  /** Present when the step can be opened from the indicator: a step already reached (or any, on the builder canvas). */
  select?: () => void;
}

export interface StepsState extends Omit<
  GroupState,
  "slots" | "items" | "eachItem" | "layout" | "spans" | "legend" | "hint" | "hintId" | "hideLegend" | "legendMark"
> {
  /** Every step, drawn: all but the shown one hidden by the adapter (`hidden`). Keyed by `eachStep`. */
  steps: readonly StepState[];
  /** Draws the steps keyed by the renderer: use it rather than mapping `steps`. */
  eachStep(draw: (step: StepState) => TemplateResult): TemplateResult;
  /**
   * Every step is drawn headed, in order, and the container draws no indicator, progress line or
   * buttons: a review (`readonly` mode) or a print. `back`, `next` and every `select` are absent.
   */
  flat: boolean;
  activeStepId: string | undefined;
  progress: string;
  /** What the container holds beside its steps, drawn. */
  others: TemplateResult;
  back?: { label: string; go(): void };
  next?: { label: string; go(): void };
  busy: boolean;
}

/** Draws a steps container: the indicator, the shown step and Back/Continue. Navigation and focus are the renderer's. */
export interface StepsAdapter extends AdapterBase<StepsState> {
  kind: "steps";
  template(state: StepsState): TemplateResult;
}

/**
 * Any adapter a binding's `components` holds. A field adapter typed for a narrower state
 * (`FieldAdapter<DateFieldState>`) is one of these: its hooks are methods, read bivariantly.
 */
export type Adapter = FieldAdapter | GroupAdapter | TabsAdapter | GridAdapter | StepsAdapter;

/** One type's entry in `components`: an adapter, or several told apart by `when`. */
export type AdapterEntry = Adapter | readonly Adapter[];
