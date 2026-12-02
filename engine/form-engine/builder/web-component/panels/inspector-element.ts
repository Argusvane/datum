/**
 * The inspector: the properties panel (`<datum-builder-properties>`) with its Field, Style and
 * Logic tabs, the JSON view, the options and messages editors and the unsaved-changes prompt,
 * and the module-level helpers only it reads. The Form panel extends it in a file of its own.
 */
import { BuilderController, type BuilderChangeEvent, type BuilderChangeReason } from "../../controller/builder-controller.js";
import { BuilderWords, builderText, type BuilderTextCatalog, type BuilderTextKey, type BuilderTextOptions } from "../../logic/builder-texts.js";
import { kernelRegexRisky } from "../../../core/expressions/compile.js";
import { supportedLocaleCodes } from "../../../core/localization/supported-locales.js";
import { INLINE_OPTIONS_PROPERTY } from "../../../core/schema/inline-options.js";
import { base64ToBytes, matchesAccept, readAcceptTokens, type Base64FileAttachment } from "../../../core/schema/file-upload.js";
import { readIccColorSpace } from "../../../core/schema/pdf-layout.js";
import { embeddedBytesProblem, type DefinitionBudget } from "../../definition-budget.js";
import { encodeBase64 } from "../../../render/core/file-storage.js";
import { rootStyleMarkup } from "../../../render/web-component/root-styles.js";
import type { NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import { parseExpressionJson, type RuleEditorMode } from "../../property-editor/rules-model.js";
import type { RunScope } from "../../../core/expressions/expression.js";
import type { BuilderFormSettingReadOnlyRow, BuilderFormSettingRow, BuilderInspectorAction, BuilderModeChoice, BuilderModeFinding, BuilderModeRules, BuilderOpenModeDetail } from "../builder-modes.js";
import {
  applyBlockers,
  inspectorHints,
  inspectorWarnings,
  PATTERN_PRESET_PATH,
  patternPresetWrites,
  rewordPatternPreset,
  suggestedPatternPreset,
  valueMapWith,
  valueMapWithout,
  drawnInspectorModel,
  type InspectorModel,
  type InspectorNotice
} from "../../property-editor/inspector-model.js";
import { cssClassTokens } from "../../property-editor/css-classes.js";
import { renderIcon } from "../../../render/icons/icon-set.js";
import {
  FILE_CHOICE_NONE,
  FILE_CHOICE_UPLOAD,
  builderTokens,
  deleteConfirmHtml,
  hasStyleSections,
  STYLE_SECTION_IDS,
  unsavedChangesPromptHtml,
  optionsEditorHtml,
  applyTreeIndents,
  OPTIONS_EDITOR_STYLES,
  type TranslationCoverageEntry,
  translationCoverageOf,
  inspectorFooterHtml,
  problemCountText,
  problemText,
  propertiesPanelHtml,
  esc,
  type InspectorTab,
  composingKey,
  type JsonEditView,
  PROPERTIES_STYLES,
  INSPECTOR_STUB_STYLES
} from "../builder-shared.js";
import type { JsonViewer, JsonViewerOptions } from "../json-viewer.js";
import { mountJsonViewerAfter } from "../json-viewer-loader.js";
import {
  type ComponentJsonProblem,
  componentJsonChanges,
  componentJsonText,
  hasComponentJsonChanges,
  readComponentJson
} from "../../property-editor/component-json.js";
import { DATA_KEY_PROPERTY } from "../../../core/tree/data-scope.js";
import { DEFAULT_FORMULA_ERRORS, formulaErrorsHint, formulaErrorsOf } from "../formula-settings.js";
import { assistantsChoiceOf, assistantsDraftValue, assistantsHint } from "../assistants-settings.js";
import { showBuilderModal } from "../modal-place.js";
import {
  findTreeNode,
  describeDelete,
  removesReferences,
  describeUnsavedChanges,
  type BuilderOpenPanelDetail,
  type FormulaFunctionsSource
} from "./panel-shared.js";
import { BuilderPanelElement, PANEL_TITLE_STYLES } from "./panel-element.js";
import { InspectorOptionsDialog, type InspectorOptionsDialogHost } from "./inspector-options-dialog.js";
import { InspectorRules, FIELD_FORMULA_PREFIX, type InspectorRulesHost } from "./inspector-rules.js";

/** The sections the properties panel draws for `model`: without the boxes the canvas's binding does not draw. */
function drawnModel(model: InspectorModel | undefined): InspectorModel | undefined {
  return model === undefined ? undefined : drawnInspectorModel(model);
}

/**
 * What a number box drafts: nothing when it is empty or not a finite number. A browser reports ""
 * for a cleared box and for half-typed text ("-", "1e", "1."), and Number("") is 0, which would
 * save a limit of 0 where the author meant none. The live box keeps its text (keepLiveControl).
 */
function numberBoxValue(text: string): number | undefined {
  if (text.trim() === "") {
    return undefined;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Addresses the focused control across a panel repaint (see `captureFocus`). Every property
 * and rule edit repaints the whole panel, which would otherwise drop focus after a single
 * character and make a text box impossible to type into.
 */
export interface FocusedControl {
  key: string;
  start: number | null;
  end: number | null;
  /**
   * The live control itself, kept when it cannot report its caret — a `type="number"` box has
   * no selection API — so the repaint can put it back in place of its fresh copy instead of
   * focusing that copy with the caret at the start. Its `value` is also the text as typed:
   * a `1.` or a cleared box, which the number in the draft would have redrawn as `1` or `0`.
   */
  live?: HTMLInputElement;
}

/**
 * The dataset attributes that together address one control. Matching walks the rendered
 * elements and compares these rather than building an attribute selector: property paths and
 * locale codes would need escaping, and `CSS.escape` is not available in every DOM
 * implementation the panels run under (jsdom, notably).
 */
const FOCUS_KEY_ATTRIBUTES = [
  "prop",
  "rule",
  // A mode's root choice: it commits and the panel repaints under it.
  "modeChoice",
  // The Logic tab's controls: the formula box (while it is the plain textarea), the Off /
  // Formula pills, the Runs options, the "Try one" chips and the editor's Retry.
  "ruleFormula",
  "ruleMode",
  "ruleRun",
  "ruleTry",
  "ruleEditorRetry",
  "propertyFilter",
  // The Values section's row selects and its Match by order button.
  "valueMapRow",
  "valueMapOrder",
  "valueMapStale",
  // The options editor's cells and add-row inputs.
  "optionRow",
  "optionPart",
  "optionsNew",
  "optionsMove",
  "optionsRemove",
  // The form-level Identity section's boxes (form id, version, schema version).
  "identityField",
  // The Formulas section's policy select.
  "formulaErrors",
  // The Browser assistants section's select.
  "agentTools",
  // Another mode's row on the Form panel ("Opens as"), whose choice can repaint the panel at once.
  "rootSetting",
  // The Style tab's choices: a look's radio keeps focus when a change repaints the tab, so the arrow keys carry on.
  "styleOption",
  "styleGroupClear",
  // The footer's problem count and the list it opens, so a repaint keeps focus on them.
  "inspectorProblems",
  "problemGo",
  "inspectorSave",
  // The JSON view's box while it is the plain textarea (before the editor loads, or if it never does).
  "jsonEdit"
] as const;

function focusKeyFor(element: HTMLElement): string | undefined {
  // `name=value` pairs for the attributes that are present, rather than a fixed-width row with
  // a filler for the absent ones: an absent attribute and an empty one then stay distinct
  // without needing a sentinel value no attribute may hold.
  const parts = FOCUS_KEY_ATTRIBUTES.filter((name) => element.dataset[name] !== undefined).map(
    (name) => `${name}=${element.dataset[name]}`
  );
  return parts.length > 0 ? parts.join("|") : undefined;
}

/**
 * The panel's own tabs: Field — what the component is, says and stores; Style — how
 * it looks; Logic — its rules. The ids are the ones hosts and tests already use. The JSON is
 * not a tab: it sits behind the tabs' ⋯, since it is about the component rather than a setting
 * of it. The component tree is not here either: it is form-wide, the outline's.
 */
const MORE_GLYPH =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.8"></circle><circle cx="12" cy="12" r="1.8"></circle><circle cx="19" cy="12" r="1.8"></circle></svg>';

const INSPECTOR_TABS: Array<{ id: InspectorTab; label: BuilderTextKey }> = [
  { id: "properties", label: "inspector.tab.properties" },
  { id: "style", label: "inspector.tab.style" },
  { id: "rules", label: "inspector.tab.rules" }
];

/** What a {@link DatumBuilderPropertiesElement} edits; see its `subject`. */
export type InspectorSubject = "selection" | "root";

const EMPTY_TREE_VIEW: NestedTreeNodeView = {
  node: { id: "root", type: "form", configuration: {} },
  id: "root",
  type: "form",
  label: "Form",
  depth: 0,
  slots: []
};

/**
 * Panel-local working state for `expression` property controls, kept per selected component.
 *
 * The parsed expression lives in the controller's draft; JSON mid-keystroke does not parse and
 * so has nowhere to go but here. `texts` is what the box shows while the author types, `errors`
 * why the last keystroke did not reach the draft. Both are dropped when the selection moves
 * on, like the Rules tab's working state below, and with the draft on Discard or Escape, and
 * when an Undo or a Redo changes the component: the box then shows the value as it stands.
 */
interface ExpressionWorkingState {
  nodeId: string;
  texts: Map<string, string>;
  errors: Map<string, string>;
}

function emptyExpressionState(nodeId: string): ExpressionWorkingState {
  return { nodeId, texts: new Map(), errors: new Map() };
}

/**
 * Panel-local working state for the Logic tab, kept for one component. The draft holds every
 * rule's text as typed, parseable or not (the draft equals the box, and the
 * controller's `problemsOf` says when it does not parse); what the draft cannot hold stays here
 * (the author's Formula choice over a rule not yet written, a run scope chosen before there is a
 * formula to carry it) and is dropped when the selection moves on.
 */
export interface RulesWorkingState {
  nodeId: string;
  /** Keyed by rule: a `RuleKey`, or a builder mode's own descriptor key. */
  modes: Map<string, RuleEditorMode>;
  /** A run scope chosen while the box is empty, carried into the formula once there is one. */
  runs: Map<string, RunScope>;
  open: Set<string>;
}


/**
 * Panel-local working state for the JSON view, kept for one component. The draft
 * holds the last text that applied; `text` is what the box holds — the same JSON as the author
 * wrote it, or text that does not apply yet, with `problem` saying why. `drafted` is the JSON
 * the draft gave the last time the box and the draft agreed: a draft that no longer gives it
 * was changed somewhere else (the canvas, Undo, another tab, Discard), and the box shows it.
 */
interface JsonWorkingState {
  nodeId: string;
  text: string;
  drafted: string;
  problem: ComponentJsonProblem | undefined;
}

/** The JSON view's editor lifted out of the markup a paint is about to replace (see `liftJsonViewer`). */
interface LiftedJsonViewer {
  viewer: JsonViewer;
  nodeId: string | undefined;
  host: HTMLElement;
  scrollTop: number;
  hadFocus: boolean;
}

/** One mode's rows on the Form panel, as the shell hands them over. */
export interface FormPanelModeSettings {
  mode: string;
  title: string;
  rows: readonly BuilderFormSettingRow[];
  /** Rows that only say something, after the choices: nothing drafted, nothing saved. */
  readOnlyRows?: readonly BuilderFormSettingReadOnlyRow[] | undefined;
}

function emptyRulesState(nodeId: string): RulesWorkingState {
  return {
    nodeId,
    modes: new Map(),
    runs: new Map(),
    open: new Set()
  };
}

/**
 * The row of a mode's buttons at the end of the inspector's about card: only in the
 * stylesheet while there are some, so an inspector with none draws what it always drew.
 */
const INSPECTOR_MODE_ACTION_STYLES = `
  .inspector-mode-actions { display: flex; flex-wrap: wrap; gap: var(--db-space-2); margin-top: var(--db-space-2); }
`;

/**
 * The mode's findings card: what a document needs put right, at the top
 * of the root panel, errors then warnings, a fix's button under the finding it mends.
 */
const MODE_CHOICE_STYLES = `
  .mode-choice { display: grid; gap: var(--db-space-1); margin: 0 0 var(--db-space-3); }
  .mode-choice-label { font-size: var(--db-text-md); font-weight: 500; color: var(--db-ink); }
  .mode-choice select { width: 100%; }
  .mode-choice-help { margin: 0; font-size: var(--db-text-sm); color: var(--db-ink-muted); }
`;

const MODE_FINDINGS_STYLES = `
  .mode-findings { margin: 0 0 var(--db-space-3); padding: 0; list-style: none; }
  .mode-finding { padding: var(--db-space-3) 0; border-block-start: var(--db-border-w) solid var(--db-line-divider); }
  .mode-finding:first-child { border-block-start: 0; padding-block-start: 0; }
  .mode-finding-text { display: block; margin: 0; padding: 0; border: 0; background: transparent; font: inherit; font-size: var(--db-text-md); line-height: 1.4; text-align: start; color: var(--db-ink); }
  button.mode-finding-text { cursor: pointer; }
  button.mode-finding-text:hover { text-decoration: underline; }
  .mode-finding[data-severity="error"] .mode-finding-text { color: var(--db-danger); }
  .mode-finding[data-severity="warning"] .mode-finding-text { color: var(--db-warn); }
  .mode-finding[data-severity="warning"] .mode-finding-text::before { content: "▲ "; }
  .mode-finding-fixes { display: flex; flex-wrap: wrap; gap: var(--db-space-2); margin-top: var(--db-space-2); }
`;

/** How long a findings-card fix's focus is followed through the paints after it (see `findingFixFocus`). */
const FINDING_FOCUS_LIFE_MS = 3000;

export class DatumBuilderPropertiesElement extends BuilderPanelElement {
  private bound = false;
  private tab: InspectorTab = "properties";

  /**
   * The inspector's tab: Properties, Rules, and the rest the inspector offers (the Logic
   * workspace opens Rules). A tab the inspector does not offer for the current
   * subject is ignored.
   */
  public get inspectorTab(): InspectorTab {
    return this.tab;
  }

  public set inspectorTab(value: InspectorTab) {
    if (!this.tabShown(value)) {
      return;
    }
    // Asked for this subject (the Logic workspace's Rules on each selection): kept for it.
    this.noteTabSubject();
    if (this.tab === value) {
      return;
    }
    this.tab = value;
    this.paint();
  }

  /**
   * The subject the open tab was chosen for: another component opens on the Field
   * tab, so a tab picked for one (the JSON view, Style) is not where the next one opens. The
   * same component, re-selected or repainted, keeps its tab.
   */
  private tabSubject: { controller: BuilderController | undefined; id: string | undefined } | undefined;

  private noteTabSubject(): void {
    this.tabSubject = { controller: this.ctrl, id: this.subjectId() };
  }
  /** Focus the first control of the open tab (Enter on the canvas). Whether one took it. */
  public focusFirstField(): boolean {
    // The JSON view's editor stands in for the textarea it hides.
    if (this.tab === "json" && this.jsonViewer) {
      this.jsonViewer.viewer.focus();
      return true;
    }
    const target = this.root
      .querySelector(".inspector-body")
      ?.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex="0"]'
      );
    target?.focus();
    return target !== undefined && target !== null;
  }

  /**
   * Opens the options editor for `path` on `componentId` when that is what this panel inspects
   * (the canvas's "No options yet"), as the row's Edit options button does. Whether it opened.
   */
  public editOptions(componentId: string, path: string = INLINE_OPTIONS_PROPERTY): boolean {
    if (this.subjectId() !== componentId || this.optionsDialog.optionsEditor) {
      return false;
    }
    const offered = this.ctrl?.inspectorModel(componentId)?.sections.some((section) => section.fields.some((field) => field.propertyPath === path && field.control === "options"));
    if (!offered) {
      return false;
    }
    this.optionsDialog.startOptionsEditor(path);
    return this.optionsDialog.optionsEditor !== undefined;
  }

  /**
   * Focus the control after the Label box: the next box, select or button in the
   * body as drawn now, past the "?" toggles and the section headings, and past what a folded
   * section or the filter hides. Nothing after it: focus stays on the box.
   */
  private focusAfterLabel(): void {
    const body = this.root.querySelector<HTMLElement>(".inspector-body");
    const label = body?.querySelector<HTMLElement>('[data-prop="label"]');
    if (!body || !label) {
      return;
    }
    const controls = [...body.querySelectorAll<HTMLElement>('input:not([type="hidden"]), select, textarea, button')];
    const next = controls.slice(controls.indexOf(label) + 1).find((control) => {
      if ((control as HTMLInputElement).disabled || control.classList.contains("property-help-toggle") || control.closest("[hidden]")) {
        return false;
      }
      const section = control.closest("details");
      return !section || section.open;
    });
    (next ?? label).focus();
  }

  /** Whether the Rules tab is offered; see {@link showRulesTab}. */
  private showRulesTabValue = true;
  /** What the panel edits; see {@link subject}. */
  protected subjectValue: InspectorSubject = "selection";
  /** What the root panel's heading says it is editing; see {@link settingsLabel}. */
  private settingsLabelValue: string | undefined;
  /** The subject's own state as of the last paint; see {@link onControllerChange}. */
  private subjectKey: string | undefined;
  /** Whose properties, on which tab, the last paint drew: a repaint of the same keeps the body's scroll. */
  private paintedView: string | undefined;
  /** Component awaiting delete confirmation, from the footer or a Tree-tab row. */
  private pendingDeleteId: string | undefined;
  /** Whether the tabs' ⋯ menu is open. */
  private inspectorMenuOpen = false;
  private promptsElsewhereValue = false;

  /**
   * Whether another surface draws the unsaved-edits prompt for this panel's subject: the shell
   * sets it while the inspector steps aside for Logic or Data, whose own
   * surfaces answer it. A modal opened inside a hidden panel would leave the page inert.
   */
  public get promptsElsewhere(): boolean {
    return this.promptsElsewhereValue;
  }

  public set promptsElsewhere(value: boolean) {
    if (value === this.promptsElsewhereValue) {
      return;
    }
    this.promptsElsewhereValue = value;
    this.paint();
  }

  /** The mode's buttons for what this panel edits; see {@link modeActions}. */
  private modeActionsValue: readonly BuilderInspectorAction[] = [];

  /**
   * A mode's buttons for what is selected on its canvas (`BuilderMode.inspectorActions`):
   * drawn at the end of the about card (the ID and "Saves to"), or as the card when it shows
   * neither, on the Field tab. The shell sets them, each `run` already behind the guard of the
   * component this panel edits. One with a `deleteLabel` stands in for Delete, so the footer
   * offers no Delete beside it. Assigning the same buttons (ids and words) again paints nothing.
   * Empty on a panel used on its own.
   */
  public get modeActions(): readonly BuilderInspectorAction[] {
    return this.modeActionsValue;
  }

  public set modeActions(value: readonly BuilderInspectorAction[]) {
    const next = [...(value ?? [])];
    const key = (actions: readonly BuilderInspectorAction[]): string => JSON.stringify(actions.map((action) => [action.id, action.label, action.deleteLabel ?? null]));
    const same = key(next) === key(this.modeActionsValue);
    // The runs are taken whatever the words: they close over the selection they were made for.
    this.modeActionsValue = next;
    if (!same) {
      this.paint();
    }
  }

  /** What the mode says needs putting right; see {@link modeFindings}. */
  private modeFindingsValue: readonly BuilderModeFinding[] = [];

  /**
   * A findings-card fix just pressed (WCAG 2.4.3): the card repaints without the finding it
   * fixed, the pressed button goes with the old markup, and focus would fall to the page. Once it
   * has, it goes to the same finding's button while that finding stands (a fix that is still
   * running), else to the finding now in its place, else to the panel's tab. Dropped once placed,
   * once the author moves focus elsewhere, or after {@link FINDING_FOCUS_LIFE_MS}.
   */
  private findingFixFocus: { id: string; fixId: string; index: number; until: number } | undefined;

  /**
   * The mode's findings card (`BuilderMode.findings`): drawn at the top of
   * a root panel's Properties tab, errors then warnings. Selecting one runs its `select`, a fix
   * its `run`. Assigning the same findings (ids, words, fixes) again paints nothing, so a draft
   * keystroke elsewhere never repaints the panel. Empty on a panel used on its own.
   */
  public get modeFindings(): readonly BuilderModeFinding[] {
    return this.modeFindingsValue;
  }

  public set modeFindings(value: readonly BuilderModeFinding[]) {
    const next = [...(value ?? [])];
    const key = (list: readonly BuilderModeFinding[]): string =>
      JSON.stringify(list.map((found) => [found.id, found.severity, found.message, found.select !== undefined, found.fixes.map((fix) => [fix.id, fix.label])]));
    const same = key(next) === key(this.modeFindingsValue);
    // The runs are taken whatever the words: they close over the journey they were made for.
    this.modeFindingsValue = next;
    if (!same && this.subjectValue === "root") {
      this.paint();
    }
  }

  /** What the mode lets the root panel choose at once; see {@link modeChoices}. */
  private modeChoicesValue: readonly BuilderModeChoice[] = [];

  /**
   * The mode's root choices (`BuilderMode.rootChoices`): drawn under the
   * findings card on a root panel's Properties tab, each a select that commits on change, not on
   * Apply. Assigning the same choices (ids, words, values) again paints nothing.
   */
  public get modeChoices(): readonly BuilderModeChoice[] {
    return this.modeChoicesValue;
  }

  public set modeChoices(value: readonly BuilderModeChoice[]) {
    const next = [...(value ?? [])];
    const key = (list: readonly BuilderModeChoice[]): string =>
      JSON.stringify(list.map((choice) => [choice.id, choice.label, choice.description ?? null, choice.choices, choice.value()]));
    const same = key(next) === key(this.modeChoicesValue);
    this.modeChoicesValue = next;
    if (!same && this.subjectValue === "root") {
      this.paint();
    }
  }

  /** The root choices' markup, or nothing: only on the root panel's Properties tab. */
  private choicesHtml(): string {
    if (this.subjectValue !== "root" || this.tab !== "properties" || this.modeChoicesValue.length === 0) {
      return "";
    }
    return this.modeChoicesValue
      .map((choice) => {
        const id = `mode-choice-${choice.id.replace(/[^A-Za-z0-9_-]/g, "-")}`;
        const value = choice.value();
        const options = choice.choices.map((entry) => `<option value="${esc(entry.value)}"${entry.value === value ? " selected" : ""}>${esc(entry.label)}</option>`).join("");
        const help = choice.description ? `<p class="mode-choice-help" id="${id}-help">${esc(choice.description)}</p>` : "";
        return `<div class="mode-choice"><label class="mode-choice-label" for="${id}">${esc(choice.label)}</label><select id="${id}" data-mode-choice="${esc(choice.id)}"${
          choice.description ? ` aria-describedby="${id}-help"` : ""
        }>${options}</select>${help}</div>`;
      })
      .join("");
  }

  /** Focus after a findings-card fix, once it has fallen to the page; see {@link findingFixFocus}. */
  private placeFindingFocus(): void {
    const pending = this.findingFixFocus;
    if (!pending) {
      return;
    }
    if (Date.now() > pending.until) {
      this.findingFixFocus = undefined;
      return;
    }
    const inPanel = this.root.activeElement;
    if (inPanel) {
      // Still on a button of the card (the fix has not repainted it yet), or moved on by the author.
      if (!inPanel.closest("[data-mode-findings]")) {
        this.findingFixFocus = undefined;
      }
      return;
    }
    if (typeof document !== "undefined") {
      let active: Element | null = document.activeElement;
      while (active?.shadowRoot?.activeElement) {
        active = active.shadowRoot.activeElement;
      }
      // Focus is somewhere else on the page (a canvas the fix selected on, a box it opened): left there.
      if (active && active !== document.body && active.isConnected) {
        this.findingFixFocus = undefined;
        return;
      }
    }
    const card = this.root.querySelector<HTMLElement>("[data-mode-findings]");
    const items = [...(card?.querySelectorAll<HTMLElement>("[data-finding]") ?? [])];
    const same = items.find((item) => item.dataset.finding === pending.id);
    const button = (item: HTMLElement | undefined): HTMLElement | null | undefined =>
      item?.querySelector<HTMLElement>("[data-finding-select]") ?? item?.querySelector<HTMLElement>("[data-finding-fix]");
    const target =
      (same
        ? ([...same.querySelectorAll<HTMLElement>("[data-finding-fix]")].find((entry) => entry.dataset.fixId === pending.fixId) ?? button(same))
        : button(items[Math.min(Math.max(pending.index, 0), items.length - 1)])) ??
      this.root.querySelector<HTMLElement>(".inspector-tab.active") ??
      this.root.querySelector<HTMLElement>("button, [href], input, select, textarea");
    if (!target) {
      return;
    }
    // The fix still running keeps its pending focus: the next repaint (without the finding) moves it on.
    if (!same) {
      this.findingFixFocus = undefined;
    }
    target.focus();
  }

  /** The findings card's markup, or nothing: only on the root panel's Properties tab, while the mode has findings. */
  private findingsCardHtml(): string {
    if (this.subjectValue !== "root" || this.tab !== "properties" || this.modeFindingsValue.length === 0) {
      return "";
    }
    const items = this.modeFindingsValue
      .map((found) => {
        const text = found.select
          ? `<button type="button" class="mode-finding-text" data-finding-select="${esc(found.id)}">${esc(found.message)}</button>`
          : `<p class="mode-finding-text">${esc(found.message)}</p>`;
        const fixes =
          found.fixes.length > 0
            ? `<div class="mode-finding-fixes">${found.fixes.map((fix) => `<button type="button" class="btn sm" data-finding-fix="${esc(found.id)}" data-fix-id="${esc(fix.id)}">${esc(fix.label)}</button>`).join("")}</div>`
            : "";
        return `<li class="mode-finding" data-finding="${esc(found.id)}" data-severity="${found.severity}">${text}${fixes}</li>`;
      })
      .join("");
    return `<ul class="mode-findings" data-mode-findings aria-label="${esc(this.words.text("inspector.findings.label"))}">${items}</ul>`;
  }

  /** The about card with the mode's buttons at its end (see {@link modeActions}); `body` as it is without any. */
  private withModeActions(body: string): string {
    if (this.modeActionsValue.length === 0 || this.tab !== "properties") {
      return body;
    }
    const buttons = `<div class="inspector-mode-actions" data-inspector-mode-actions>${this.modeActionsValue
      .map((action) => `<button type="button" class="btn" data-inspector-mode-action="${esc(action.id)}">${esc(action.label)}</button>`)
      .join("")}</div>`;
    const open = '<div class="inspector-about" data-inspector-about>';
    const at = body.indexOf(open);
    if (at < 0) {
      return `<div class="inspector-about" data-inspector-about>${buttons}</div>${body}`;
    }
    // The card's own closing tag: the first `</div>` that brings the depth back to the card's.
    const tags = /<div\b|<\/div>/g;
    tags.lastIndex = at + open.length;
    let depth = 1;
    for (let match = tags.exec(body); match; match = tags.exec(body)) {
      depth += match[0] === "</div>" ? -1 : 1;
      if (depth === 0) {
        return `${body.slice(0, match.index)}${buttons}${body.slice(match.index)}`;
      }
    }
    return body;
  }

  /** Whether one of the mode's buttons stands in for Delete (its `deleteLabel`): the footer then has none. */
  private modeActionReplacesDelete(): boolean {
    return this.modeActionsValue.some((action) => action.deleteLabel !== undefined);
  }

  /** Whether the shell offers the Languages workspace: the pointer line under a component's texts then offers Open in Languages. */
  public get languagesWorkspace(): boolean {
    return this.languagesWorkspaceValue;
  }

  public set languagesWorkspace(value: boolean) {
    if (value === this.languagesWorkspaceValue) {
      return;
    }
    this.languagesWorkspaceValue = value;
    this.paint();
  }

  private languagesWorkspaceValue = false;

  /** Which optional parts of the inspector exist (the builder's `features`); all of them unless the shell says otherwise. */
  private inspectorFeaturesValue = { json: true, translations: true, advancedFields: true, headerFooter: true, pdf: true, print: true, logic: true };

  /**
   * The optional parts of the inspector that exist (the builder's `features`): the JSON
   * view and editor (so its editor chunk is never fetched), the pointer line under each
   * component's texts, and the component id with the data key and Saved as lines. All of them unless
   * the shell says otherwise. Leaving the JSON view out moves a panel left on it to Properties.
   * `pdf`, `print` and `logic` gate the parts those workspaces own (see
   * {@link inspectorParts}): the component's On paper group, the Form panel's Formulas
   * section and the Button's Download as PDF action. The Languages workspace owns no inspector part (its pointer
   * line is the `translations` feature's), so it has no key here.
   */
  public get inspectorFeatures(): {
    readonly json: boolean;
    readonly translations: boolean;
    readonly advancedFields: boolean;
    readonly headerFooter: boolean;
    readonly pdf: boolean;
    readonly print: boolean;
    readonly logic: boolean;
  } {
    return this.inspectorFeaturesValue;
  }

  public set inspectorFeatures(value: {
    json?: boolean | undefined;
    translations?: boolean | undefined;
    advancedFields?: boolean | undefined;
    headerFooter?: boolean | undefined;
    pdf?: boolean | undefined;
    print?: boolean | undefined;
    logic?: boolean | undefined;
  }) {
    const next = {
      json: value.json !== false,
      translations: value.translations !== false,
      advancedFields: value.advancedFields !== false,
      headerFooter: value.headerFooter !== false,
      pdf: value.pdf !== false,
      print: value.print !== false,
      logic: value.logic !== false
    };
    const now = this.inspectorFeaturesValue;
    if ((Object.keys(next) as Array<keyof typeof next>).every((key) => next[key] === now[key])) {
      return;
    }
    this.inspectorFeaturesValue = next;
    if (!next.json && this.tab === "json") {
      this.tab = "properties";
    }
    if (!next.json) {
      this.inspectorMenuOpen = false;
    }
    this.paint();
  }

  /** Property paths the host manages (`managed-settings`): drawn as a "managed by the site" note, not a box. */
  private managedSettingsValue: readonly string[] = [];

  public get managedSettings(): readonly string[] {
    return this.managedSettingsValue;
  }

  public set managedSettings(value: readonly string[]) {
    const next = [...(value ?? [])];
    if (next.length === this.managedSettingsValue.length && next.every((path, i) => path === this.managedSettingsValue[i])) {
      return;
    }
    this.managedSettingsValue = next;
    this.paint();
  }

  /**
   * The inspector parts the builder's features own (`PropertiesPanelOptions.parts`): the
   * Button's Download as PDF goes with `pdf`, the On paper group with `print`, Formulas with `logic`. The passkey
   * signature choice is no builder feature's and stays. Every part on draws what
   * the panel drew before it was gated.
   */
  private inspectorParts(): { print: boolean; formulas: boolean; pdfAction: boolean } {
    const { pdf, print, logic } = this.inspectorFeaturesValue;
    return { print, formulas: logic, pdfAction: pdf };
  }

  /** Properties whose "?" description the author expanded, by property path. */
  private openHelp = new Set<string>();
  /** Property sections the author collapsed, by section id; new sections default open. */
  private collapsedSections = new Set<string>();
  /** Sections that start folded (a journey's Wording) which the author opened, by section id. */
  private openedSections = new Set<string>();
  /** Live text of the panel's filter box; rows not matching it are hidden, not removed. */
  private propertyFilter = "";
  /** Whether the footer's list of problems is open (the count opens it when there are several). */
  private problemListOpen = false;
  private rulesState: RulesWorkingState = emptyRulesState("");
  /** Where the Rules tab's rules come from; see {@link ruleSource}. */
  private ruleSourceValue: BuilderModeRules | undefined;
  /** The formula editor's chunk: fetched on the first box drawn, kept once it lands, retried on request. */
  private formulaEditorLoad: "idle" | "loading" | "ready" | "failed" = "idle";
  /** The plugin functions a host wired, for the editor's lists and the parser; see {@link formulaFunctions}. */
  private formulaFunctionsValue: FormulaFunctionsSource | undefined;
  /** The subject whose plain box is being typed in: its keystrokes are live writes (see applyPropertyEdit). */
  private liveBoxWrite: { nodeId: string } | undefined;
  /** Set while a live keystroke is waiting for its plain change on focusout. */
  private liveBoxPending: { nodeId: string; path: string } | undefined;
  /** {@link subjectKey} without the dirty parts: a live write may move only those. */
  private subjectKeyClean: string | undefined;
  /**
   * A press anywhere on the page not yet released, and what waits for its end (see
   * {@link afterPress}). `dragging` once it became a drag, which ends on the drop instead.
   */
  private press: { dragging: boolean; queued: Array<() => void> } | undefined;
  /** The box the author last left in this panel, and whose it was: Keep editing goes back to it. */
  private leftBox: { nodeId: string; focus: FocusedControl } | undefined;
  /** Rows other modes add to the Form panel; see {@link modeSettings}. */
  private modeSettingsValue: readonly FormPanelModeSettings[] = [];
  private expressionState: ExpressionWorkingState = emptyExpressionState("");
  /** Why a `file` control refused the last pick, by property path, for the node it belongs to. */
  private fileState: { nodeId: string; errors: Map<string, string> } = { nodeId: "", errors: new Map() };
  /**
   * The controller the working copies above were made against. A node id alone does not tell
   * one tree from the next: every PDF layout's root is `document`, every populated form's
   * `template`, so a panel pointed at another layout would carry the last one's
   * half-written rule over — shown as this layout's, written into it on the next keystroke,
   * and a JSON box that did not parse holding its Save back.
   */
  private workingController: BuilderController | undefined;
  /** The options and messages dialog (inspector-options-dialog.ts). */
  private readonly optionsDialog = new InspectorOptionsDialog(this.optionsDialogHost());
  /** The Logic tab's rules and the formula boxes, with their editors (inspector-rules.ts). */
  private readonly rulesTab = new InspectorRules(this.rulesTabHost());
  /**
   * The JSON view's editor while one is on screen, with the node it shows. Every paint
   * replaces the panel's markup, so the editor is lifted out before a paint and put back in
   * the new markup after it (see {@link mountJsonViewer}) — the same editor, so the caret, the
   * undo and the scroll offset stay while the same node stays in view.
   */
  private jsonViewer: { viewer: JsonViewer; nodeId: string | undefined; host: HTMLElement } | undefined;
  /** What the JSON view's box holds; see {@link JsonWorkingState}. */
  private jsonState: JsonWorkingState | undefined;

  /** The builder's words (the text catalog) for this panel's own chrome. */
  private readonly words = new BuilderWords();

  /**
   * What the whole definition would weigh with `extraBytes` more in it, against the most a load
   * accepts (see `DefinitionBudget`). A file picked into a `file` control is embedded in the
   * definition as base64, so one that would tip the form past the limit is refused with the
   * numbers, and the draft is left alone. Absent: nothing is asked.
   */
  public embedBudget: ((extraBytes: number) => DefinitionBudget | undefined) | undefined;

  /**
   * Where the formula editors' "Formula reference" link goes (the host's `formulaReferenceHref`).
   * Unset, the editors draw no link: the builder has no documentation page of its own to point at.
   */
  public formulaReferenceHref: string | undefined;

  /** The builder's own language for its words (the text catalog's locale), not the form's. */
  public set textLocale(value: string | undefined) {
    if (this.words.locale !== value) {
      this.words.locale = value;
      this.paint();
    }
  }

  /** A host's translations of the builder's words, by key; absent keys fall back to English. */
  public set textCatalog(value: BuilderTextCatalog | undefined) {
    if (this.words.catalog !== value) {
      this.words.catalog = value;
      this.paint();
    }
  }

  /** The words options: the builder's own locale and catalog when the host set them, else the form's locale. */
  private wordsFor(fallbackLocale: string | undefined): BuilderTextOptions {
    const locale = this.words.locale ?? fallbackLocale;
    return {
      ...(locale !== undefined ? { locale } : {}),
      ...(this.words.catalog ? { catalog: this.words.catalog } : {})
    };
  }

  /**
   * The plugin functions the host wired (`FormulaFunctionRegistry`, or anything with its
   * `table()` and `signatures()`): listed with the built-ins in the editor's Function menu and
   * suggestions, and known to the parser so a call to one is no problem. Absent: built-ins only.
   */
  public get formulaFunctions(): FormulaFunctionsSource | undefined {
    return this.formulaFunctionsValue;
  }


  public set formulaFunctions(value: FormulaFunctionsSource | undefined) {
    if (this.formulaFunctionsValue === value) {
      return;
    }
    this.formulaFunctionsValue = value;
    this.rulesTab.formulaContextMemo = undefined;
    this.paint();
  }

  /**
   * Whether the Rules tab is offered. The shell clears it for a mode whose tree carries no
   * rules anything reads (a PDF layout); a panel left on that tab falls back to
   * Properties. A panel used on its own offers it.
   */
  public set showRulesTab(value: boolean) {
    if (this.showRulesTabValue === value) {
      return;
    }
    this.showRulesTabValue = value;
    if (!value && this.tab === "rules") {
      this.tab = "properties";
    }
    this.paint();
  }

  public get showRulesTab(): boolean {
    return this.showRulesTabValue;
  }

  /**
   * Where the Rules tab's rules come from (`BuilderMode.inspector.rules`): which
   * rules each node type offers, where each is stored, what a condition's field box suggests
   * and the tab's opening line. Unset: the rules the engine evaluates, in `rules`, as for the
   * form. A node offered none has no Rules tab, and a panel on it moves to Properties.
   */
  public set ruleSource(value: BuilderModeRules | undefined) {
    if (this.ruleSourceValue === value) {
      return;
    }
    this.ruleSourceValue = value;
    // Working copies were made against the other source's rules.
    this.rulesState = emptyRulesState("");
    this.paint();
  }

  public get ruleSource(): BuilderModeRules | undefined {
    return this.ruleSourceValue;
  }

  /**
   * Rows other builder modes add to the form's settings (`BuilderMode.formSettings`),
   * drawn by a `"root"` panel on the form's own tree, a section per mode after the form's own.
   * Their values are drafted on the root, so Save, Cancel and "Unsaved" cover them.
   */
  public set modeSettings(value: readonly FormPanelModeSettings[]) {
    this.modeSettingsValue = value;
    if (this.subjectValue === "root") {
      this.paint();
    }
  }

  public get modeSettings(): readonly FormPanelModeSettings[] {
    return this.modeSettingsValue;
  }

  /** Whether this panel's subject has any rule to offer: the Rules tab is left out otherwise. */
  private subjectHasRules(): boolean {
    if (!this.showRulesTabValue) {
      return false;
    }
    const subjectId = this.subjectId();
    const type = this.ctrl?.editedNode(subjectId)?.type;
    return type === undefined || this.rulesTab.ruleDescriptorsFor(type, subjectId).length > 0 || this.rulesTab.waysOf(subjectId) !== undefined;
  }

  /**
   * The inspector's model less the fields a left-out feature owns: without
   * `advanced-fields` the data key's box is not drawn, and without `header-footer` the root's
   * Header and Footer rows (their button opens a panel that is not there) are not. The model
   * itself, untouched, otherwise.
   */
  private shownModel(model: InspectorModel | undefined): InspectorModel | undefined {
    const { advancedFields, headerFooter } = this.inspectorFeaturesValue;
    if (!model) {
      return model;
    }
    // The model is built without the builder's words (the controller hands it none), so the Format
    // box is drawn afresh in them; a model that has no such box passes through as it was.
    const subject = this.ctrl?.editedNode(this.subjectId());
    const hasFormat = subject !== undefined && model.sections.some((section) => section.fields.some((field) => field.propertyPath === PATTERN_PRESET_PATH));
    if (hasFormat) {
      model = rewordPatternPreset(model, subject, this.wordsFor(undefined));
    }
    if (advancedFields && headerFooter) {
      return model;
    }
    return {
      ...model,
      sections: model.sections.map((section) => ({
        ...section,
        fields: section.fields.filter(
          (field) => (advancedFields || field.propertyPath !== DATA_KEY_PROPERTY) && (headerFooter || field.control !== "chrome")
        )
      }))
    };
  }

  /**
   * The suggestion "Suggest: validate as email" is a hint line like the others, drawn
   * by the shared markup as text; here its words become a button that applies the preset to the
   * draft, so the one click is also reachable from the keyboard. The line is found by its message,
   * which the markup escapes the way `esc` does; a panel with no such line returns the html as it was.
   */
  private presetSuggestionButton(node: ComponentNode | undefined, html: string): string {
    const preset = node ? suggestedPatternPreset(node) : undefined;
    if (!preset) {
      return html;
    }
    const message = esc(this.words.text(preset.suggestKey));
    const line = `data-inspector-hint>${message}</p>`;
    const at = html.indexOf(line);
    if (at < 0) {
      return html;
    }
    return `${html.slice(0, at)}data-inspector-hint><button type="button" class="btn" data-preset-apply="${esc(preset.id)}">${message}</button></p>${html.slice(at + line.length)}`;
  }

  /** The rows of every mode that adds to the form's settings, for a root panel on the form. */
  private shownModeSettings(): readonly FormPanelModeSettings[] {
    return this.subjectValue === "root" && this.primaryValue
      ? this.modeSettingsValue.filter((group) => group.rows.length > 0 || (group.readOnlyRows?.length ?? 0) > 0)
      : [];
  }

  /**
   * What the panel edits. `"selection"` — the default, and the shell's right-hand
   * inspector — edits the selected component and draws nothing at all while there is none,
   * so the shell can take the column away. `"root"` — the shell's Form panel, opened from the
   * activity strip — edits the controller's root: the form's own settings, or, on another
   * mode's tab, that document's. It offers the same three tabs, since the root carries rules
   * that gate every field under it and its JSON is the whole tree's; what it does not carry
   * is a collapse chevron (the strip item is the toggle) or Delete (the root cannot be
   * removed). A head names what it edits, which the inspector leaves to its tabs.
   */
  public set subject(value: InspectorSubject) {
    if (this.subjectValue === value) {
      return;
    }
    this.subjectValue = value;
    this.paint();
  }

  public get subject(): InspectorSubject {
    return this.subjectValue;
  }

  /**
   * What a `"root"` panel's heading calls what it edits — "Form" on the builder's own tree,
   * the document's word ("Layout") on another mode's. Ignored by a `"selection"` panel.
   */
  public set settingsLabel(value: string) {
    if (this.settingsLabelValue === value) {
      return;
    }
    this.settingsLabelValue = value;
    if (this.subjectValue === "root") {
      this.paint();
    }
  }

  public get settingsLabel(): string {
    return this.settingsLabelValue ?? this.words.text("shell.panel.form.short");
  }

  /**
   * The component this panel is editing: the controller's root, or the selection — which is
   * `undefined` while nothing is selected, and the panel then has nothing to draw.
   */
  private subjectId(): string | undefined {
    const controller = this.ctrl;
    if (!controller) {
      return undefined;
    }
    if (this.subjectValue === "root") {
      return controller.rootId();
    }
    // The root is never the inspector's: selecting it outright (the outline's first row, a
    // host) outlines it on the canvas and opens the Form panel, which is where it is edited.
    const selected = controller.selectedComponentId();
    return selected === controller.rootId() ? undefined : selected;
  }

  /** The tabs on the strip: every one, or all but Rules — for a mode that keeps none, or a subject offered none. */
  private inspectorTabs(): ReadonlyArray<{ id: InspectorTab; label: string }> {
    const subjectId = this.subjectId();
    const controller = this.ctrl;
    // Style only for a component with style sections; the root's settings stay on one tab.
    const style =
      !!controller && subjectId !== undefined && subjectId !== controller.rootId() && hasStyleSections(drawnModel(controller.inspectorModel(subjectId)));
    const rules = this.subjectHasRules();
    // The form root's settings are not a field's: its first tab says Settings. A type may name
    // what it is instead of a field (a journey's step: Step).
    const isRoot = !!controller && subjectId !== undefined && subjectId === controller.rootId();
    const type = !isRoot && controller && subjectId !== undefined ? controller.editedNode(subjectId)?.type : undefined;
    const kind = type !== undefined ? controller?.componentTypes().find((entry) => entry.type === type)?.inspectorTab : undefined;
    const first: BuilderTextKey = isRoot ? "inspector.tab.settings" : kind === "step" ? "inspector.tab.step" : "inspector.tab.properties";
    return INSPECTOR_TABS.filter((tab) => (tab.id !== "rules" || rules) && (tab.id !== "style" || style)).map((tab) => ({
      id: tab.id,
      label: this.words.text(tab.id === "properties" ? first : tab.label)
    }));
  }

  /** A tab the panel may show: one of its tabs, or the JSON behind the ⋯. */
  private tabShown(tab: InspectorTab): boolean {
    return tab === "json" ? this.inspectorFeaturesValue.json : this.inspectorTabs().some((entry) => entry.id === tab);
  }

  /** The component's name as the outline shows it, for the head over the tabs. */
  private nodeLabel(node: ComponentNode): string {
    return findTreeNode(this.ctrl?.treeView() ?? EMPTY_TREE_VIEW, node.id)?.label || node.id;
  }

  /** The type's palette name ("Short text"), else the type itself. */
  private typeLabel(type: string): string {
    return this.ctrl?.componentTypes().find((entry) => entry.type === type)?.label ?? type;
  }

  private toggleInspectorMenu(): void {
    this.inspectorMenuOpen = !this.inspectorMenuOpen;
    this.syncInspectorMenu();
    if (this.inspectorMenuOpen) {
      this.root.querySelector<HTMLElement>("[data-inspector-menu] [role=menuitem]")?.focus();
    }
  }

  private syncInspectorMenu(): void {
    this.root.querySelector<HTMLElement>("[data-inspector-menu]")?.toggleAttribute("hidden", !this.inspectorMenuOpen);
    this.root.querySelector<HTMLElement>("[data-inspector-more]")?.setAttribute("aria-expanded", String(this.inspectorMenuOpen));
  }

  /** How many rules the component carries, for the Logic tab's count. */
  private ruleCount(node: ComponentNode | undefined): number {
    const rules = (node as { rules?: Record<string, unknown> } | undefined)?.rules;
    return rules ? Object.values(rules).filter((value) => value !== undefined && value !== null).length : 0;
  }

  private captureFocus(): FocusedControl | undefined {
    const active = this.root.activeElement as
      | HTMLInputElement
      | HTMLSelectElement
      | HTMLTextAreaElement
      | null;
    if (!active) {
      return undefined;
    }
    const key = focusKeyFor(active);
    if (key === undefined) {
      return undefined;
    }
    const hasSelection =
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement && (active.type === "text" || active.type === ""));
    return {
      key,
      start: hasSelection ? active.selectionStart : null,
      end: hasSelection ? active.selectionEnd : null,
      ...(active instanceof HTMLInputElement && active.type === "number" ? { live: active } : {})
    };
  }

  /** Where `element` is, to be found again after a repaint: its key and caret, never the element itself. */
  private focusOf(element: HTMLElement): FocusedControl | undefined {
    const key = focusKeyFor(element);
    if (key === undefined) {
      return undefined;
    }
    const hasSelection =
      element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && (element.type === "text" || element.type === ""));
    return {
      key,
      start: hasSelection ? (element as HTMLInputElement | HTMLTextAreaElement).selectionStart : null,
      end: hasSelection ? (element as HTMLInputElement | HTMLTextAreaElement).selectionEnd : null
    };
  }

  /**
   * Puts the live number box back where the repaint drew its copy, so the caret stays where
   * the author left it (see {@link FocusedControl.live}). Only while the draft still says what
   * the box says: after Escape reverts the draft, the fresh copy's value is the one to show.
   * The copy's attributes come across — bounds, help ids, anything the repaint recomputed.
   */
  private keepLiveControl(live: HTMLInputElement, fresh: HTMLElement): HTMLElement {
    if (!(fresh instanceof HTMLInputElement) || fresh.type !== live.type) {
      return fresh;
    }
    // Text the draft cannot hold (a cleared box, "0.", "1e": numberBoxValue drafts nothing) is the
    // author mid-typing, so the live box stays; otherwise it stays only while the draft agrees.
    if (numberBoxValue(live.value) !== undefined && Number(fresh.value) !== Number(live.value)) {
      return fresh;
    }
    for (const { name } of [...live.attributes]) {
      if (!fresh.hasAttribute(name)) {
        live.removeAttribute(name);
      }
    }
    for (const { name, value } of [...fresh.attributes]) {
      live.setAttribute(name, value);
    }
    fresh.replaceWith(live);
    return live;
  }

  /**
   * After a discard, writes the painted value into any kept live text or number box that still
   * shows typed text. A keystroke paints nothing (liveBoxWrite), so the revert repaints markup
   * equal to the current markup, writeMarkup skips the DOM, and the box would keep lying. The
   * node is never replaced; the markup's value attribute is the painted value.
   */
  private syncBoxesToPainted(): void {
    for (const box of this.root.querySelectorAll<HTMLInputElement>("input[data-prop]")) {
      if (box.type !== "number" && box.type !== "text" && box.type !== "") {
        continue;
      }
      const painted = box.getAttribute("value") ?? "";
      if (box.value !== painted) {
        box.value = painted;
      }
    }
  }

  private restoreFocus(snapshot: FocusedControl | undefined): void {
    if (!snapshot) {
      return;
    }
    let next: HTMLElement | undefined;
    for (const candidate of this.root.querySelectorAll<HTMLElement>(
      "input, select, textarea, button"
    )) {
      if (focusKeyFor(candidate) === snapshot.key) {
        next = candidate;
        break;
      }
    }
    // "Remove stale entries" is drawn only while there are stale entries: pressed, it is gone, and
    // focus goes to the Values section's next control rather than to nothing.
    if (!next && snapshot.key.startsWith("valueMapStale=")) {
      const path = snapshot.key.slice("valueMapStale=".length);
      const section = [...this.root.querySelectorAll<HTMLElement>("[data-value-map]")].find((element) => element.dataset.valueMap === path);
      next = section?.querySelector<HTMLElement>("[data-value-map-order], [data-value-map-row]") ?? undefined;
    }
    if (!next) {
      return;
    }
    if (snapshot.live) {
      next = this.keepLiveControl(snapshot.live, next);
    }
    next.focus();
    if (
      snapshot.start !== null &&
      (next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement)
    ) {
      try {
        next.setSelectionRange(snapshot.start, snapshot.end ?? snapshot.start);
      } catch {
        // Not every input type supports a selection range.
      }
    }
  }

  /** What {@link rulesTab} reads and writes of this inspector, read when it is needed. */
  private rulesTabHost(): InspectorRulesHost {
    const inspector = this;
    return {
      inspector,
      get root() {
        return inspector.root;
      },
      get ctrl() {
        return inspector.ctrl;
      },
      get words() {
        return inspector.words;
      },
      get primaryValue() {
        return inspector.primaryValue;
      },
      get ruleSourceValue() {
        return inspector.ruleSourceValue;
      },
      get formulaFunctionsValue() {
        return inspector.formulaFunctionsValue;
      },
      get formulaEditorLoad() {
        return inspector.formulaEditorLoad;
      },
      set formulaEditorLoad(value) {
        inspector.formulaEditorLoad = value;
      },
      wordsFor: (fallbackLocale) => inspector.wordsFor(fallbackLocale),
      subjectId: () => inspector.subjectId(),
      rules: (nodeId) => inspector.rules(nodeId),
      paint: () => inspector.paint(),
      afterPress: (run) => inspector.afterPress(run),
      refreshFooterLive: (nodeId) => inspector.refreshFooterLive(nodeId)
    };
  }

  /** What {@link optionsDialog} reads of this inspector, read when it is needed. */
  private optionsDialogHost(): InspectorOptionsDialogHost {
    const inspector = this;
    return {
      get root() {
        return inspector.root;
      },
      get ctrl() {
        return inspector.ctrl;
      },
      get words() {
        return inspector.words;
      },
      wordsFor: (fallbackLocale) => inspector.wordsFor(fallbackLocale),
      subjectId: () => inspector.subjectId(),
      paint: () => inspector.paint(),
      captureFocus: () => inspector.captureFocus(),
      restoreFocus: (snapshot) => inspector.restoreFocus(snapshot)
    };
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    if (typeof window !== "undefined") {
      for (const [type, listener] of this.pressListeners) {
        window.addEventListener(type, listener, true);
      }
    }
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unmountJsonViewer();
    this.rulesTab.unmountFormulaEditors();
    if (typeof window !== "undefined") {
      for (const [type, listener] of this.pressListeners) {
        window.removeEventListener(type, listener, true);
      }
    }
  }

  // --- a press elsewhere on the page ---------------------------------------------

  /*
   * Leaving a box typed in live sends its plain change (see commitBoxEdit), and that change
   * repaints the canvas and the outline. Left by a press on one of them, the box blurs on the
   * press, and the repaint replaced the very component or row being pressed before the button
   * came up: the browser then sends no click, and selecting another component did nothing at
   * all, with the unapplied draft sitting there unexplained. So a box left by a press sends its
   * change once the press is over, after the click it ends in has run: the selection is asked
   * for first, and the prompt about the draft comes up.
   */
  private readonly pressListeners: Array<[string, (event: Event) => void]> = [
    ["pointerdown", () => {
      this.press = { dragging: false, queued: this.press?.queued ?? [] };
    }],
    ["dragstart", () => {
      if (this.press) {
        this.press.dragging = true;
      }
    }],
    ["pointerup", () => this.endPress()],
    // A drag cancels its pointer: it ends where it drops.
    ["pointercancel", () => {
      if (!this.press?.dragging) {
        this.endPress();
      }
    }],
    ["drop", () => this.endPress()],
    ["dragend", () => this.endPress()],
    // The window losing focus mid-press (another app) may never send the release. An element's
    // blur passes the window's capture too, and is no end of anything.
    ["blur", (event) => {
      if (event.target === window) {
        this.endPress();
      }
    }]
  ];

  private endPress(): void {
    const press = this.press;
    this.press = undefined;
    if (!press || press.queued.length === 0) {
      return;
    }
    // The click a release ends in is dispatched with it: a task later it has run.
    setTimeout(() => {
      for (const run of press.queued) {
        run();
      }
    }, 0);
  }

  /** Runs `run` now, or once the press under way anywhere on the page is over. */
  private afterPress(run: () => void): void {
    if (this.press) {
      this.press.queued.push(run);
    } else {
      run();
    }
  }

  /**
   * Keep editing on the prompt about this panel's draft: the selection stays, and the
   * author goes back to what holds the Apply back, else to the box they left.
   */
  private keepEditing(): void {
    const controller = this.ctrl;
    const nodeId = this.subjectId();
    if (!controller || nodeId === undefined) {
      return;
    }
    if (this.panelProblems(controller, nodeId, controller.inspectorModel(nodeId)).length > 0) {
      this.showProblem();
      return;
    }
    const left = this.leftBox;
    if (left && left.nodeId === nodeId) {
      this.restoreFocus(left.focus);
    }
  }

  /** Takes down the JSON view's editor: the panel draws no body, or has left the page. */
  private unmountJsonViewer(): void {
    const current = this.jsonViewer;
    this.jsonViewer = undefined;
    current?.viewer.destroy();
  }

  /**
   * Lifts the JSON view's editor out ahead of a repaint, without taking it down, with where it
   * was scrolled to, whether it had focus and the node it showed — so the paint can put the
   * same editor back (see {@link mountJsonViewer}). While the editor's chunk loads, or if it
   * never does, the box is the plain textarea: its scroll offset is handed back the same way.
   */
  private liftJsonViewer(): LiftedJsonViewer | { nodeId: string | undefined; scrollTop: number } | undefined {
    const current = this.jsonViewer;
    if (!current) {
      const box = this.root.querySelector<HTMLTextAreaElement>("textarea[data-json-edit]:not([hidden])");
      return box ? { nodeId: this.jsonState?.nodeId, scrollTop: box.scrollTop } : undefined;
    }
    this.jsonViewer = undefined;
    const active = this.root.activeElement;
    return {
      viewer: current.viewer,
      nodeId: current.nodeId,
      host: current.host,
      scrollTop: current.viewer.scrollTop,
      hadFocus: current.viewer.hasFocus || (active !== null && current.host.contains(active))
    };
  }

  /**
   * Puts the JSON view's editor over the `<pre>` (read-only) or `<textarea>` (editable) the markup carries, when the paint produced one. The source stays in the DOM,
   * hidden, so the JSON is still there for anything that reads it from the markup; the
   * editor takes its place on screen. `previous` is the editor the paint lifted out: on the
   * same node it goes back in — its text set to what the box should hold, which is a no-op
   * when the author's typing is what repainted the panel — with its scroll offset and focus.
   * Otherwise it is taken down, and a fresh editor mounts once the chunk is loaded.
   */
  private mountJsonViewer(
    nodeId: string | undefined,
    previous: LiftedJsonViewer | { nodeId: string | undefined; scrollTop: number } | undefined
  ): void {
    const source = this.root.querySelector<HTMLElement>("[data-json-view]");
    const editable = source?.dataset.jsonEdit !== undefined;
    const lifted = previous && "viewer" in previous ? previous : undefined;
    if (lifted && source && lifted.nodeId === nodeId && lifted.viewer.editable === editable) {
      source.insertAdjacentElement("afterend", lifted.host);
      source.hidden = true;
      lifted.viewer.setText(editable ? (source as HTMLTextAreaElement).value : (source.textContent ?? ""));
      lifted.viewer.scrollTop = lifted.scrollTop;
      this.describeJsonViewer(source, lifted.viewer);
      this.jsonViewer = { viewer: lifted.viewer, nodeId, host: lifted.host };
      if (lifted.hadFocus) {
        lifted.viewer.focus();
      }
      return;
    }
    lifted?.viewer.destroy();
    if (!source) {
      return;
    }
    if (editable && previous && !lifted && previous.nodeId === nodeId) {
      source.scrollTop = previous.scrollTop;
    }
    const options: JsonViewerOptions = editable
      ? {
          label: source.getAttribute("aria-label") ?? this.words.text("inspector.jsonOf"),
          editable: true,
          onChange: (text) => {
            if (nodeId !== undefined) {
              this.applyJsonEdit(nodeId, text);
            }
          }
        }
      : { label: this.words.text("inspector.jsonReadOnly") };
    mountJsonViewerAfter(source, options, (viewer) => {
      if (previous && previous.nodeId === nodeId) {
        viewer.scrollTop = previous.scrollTop;
      }
      const host = viewer.dom.parentElement ?? viewer.dom;
      this.jsonViewer = { viewer, nodeId, host };
      this.describeJsonViewer(source, viewer);
    });
  }

  /** The editor says what its textarea says: whether the text applies, and the message that says why not. */
  private describeJsonViewer(source: HTMLElement, viewer: JsonViewer): void {
    for (const name of ["aria-invalid", "aria-describedby"]) {
      const value = source.getAttribute(name);
      if (value === null) {
        viewer.contentDom.removeAttribute(name);
      } else {
        viewer.contentDom.setAttribute(name, value);
      }
    }
  }

  /**
   * The JSON view's working state for `nodeId`, whose drafted node is `node`: kept while the
   * draft still gives what the box last agreed with, else started again from the draft — the
   * first look, another component, or a draft changed somewhere else.
   */
  private jsonWorking(nodeId: string, node: ComponentNode): JsonWorkingState {
    this.followController();
    const shown = componentJsonText(node);
    const state = this.jsonState;
    if (state && state.nodeId === nodeId && state.drafted === shown) {
      return state;
    }
    this.jsonState = { nodeId, text: shown, drafted: shown, problem: undefined };
    return this.jsonState;
  }

  /** Why the JSON view's text does not apply to `nodeId`, if the box holds text for it that does not. */
  private jsonProblem(nodeId: string): ComponentJsonProblem | undefined {
    const state = this.jsonState;
    const node = state && state.nodeId === nodeId && this.workingController === this.ctrl ? this.ctrl?.editedNode(nodeId) : undefined;
    return state && node && state.drafted === componentJsonText(node) ? state.problem : undefined;
  }

  /** Whether the JSON view may change `nodeId`'s id: as the Field tab's ID row may. */
  private jsonIdEditable(controller: BuilderController, nodeId: string): boolean {
    return nodeId !== controller.rootId() && (controller.idRow(nodeId)?.mode ?? "edit") === "edit";
  }

  /**
   * An edit in the JSON view: the text is kept as typed, and what it changes goes to
   * the draft — configuration keys set and removed one by one, then the rules, then the id —
   * so Apply, Discard and "Unsaved" cover it like any other edit. Text that does not parse, or
   * is not this component's JSON, writes nothing: the draft keeps the last text that applied,
   * and the problem is said under the box. The other tabs' working copies for the component
   * were made against the old values, so they go.
   */
  private applyJsonEdit(nodeId: string, text: string): void {
    const controller = this.ctrl;
    const node = controller && this.subjectId() === nodeId ? controller.editedNode(nodeId) : undefined;
    if (!controller || !node) {
      return;
    }
    const state = this.jsonWorking(nodeId, node);
    state.text = text;
    const read = readComponentJson(text, node, {
      idEditable: this.jsonIdEditable(controller, nodeId),
      // A setting the site manages is a note in the inspector, never a box: nor is it the text's to change.
      managed: this.managedSettingsValue
    });
    if (!read.ok) {
      state.problem = read.problem;
      this.paint();
      return;
    }
    state.problem = undefined;
    const changes = componentJsonChanges(node, read.value);
    if (!hasComponentJsonChanges(changes)) {
      this.paint();
      return;
    }
    // One paint for the lot, once the box's state says the draft is its own.
    this.suspendPaints();
    try {
      for (const { key, value } of changes.set) {
        controller.setDraftProperty(nodeId, key, value);
      }
      for (const key of changes.remove) {
        controller.setDraftProperty(nodeId, key, undefined);
      }
      if (changes.rules) {
        controller.setDraftRules(nodeId, changes.rules.value);
      }
      if (changes.id !== undefined) {
        controller.setDraftId(nodeId, changes.id);
      }
      // The other tabs' working copies of what changed were made against the old values.
      if (changes.rules) {
        this.rulesState = emptyRulesState("");
      }
      if (changes.set.length > 0 || changes.remove.length > 0) {
        this.expressionState = emptyExpressionState("");
      }
      const drafted = controller.editedNode(nodeId);
      state.drafted = drafted ? componentJsonText(drafted) : state.drafted;
    } finally {
      this.resumePaints();
    }
  }

  /** What the JSON view draws for `nodeId`: the box's text, its name, and why the text does not apply. */
  private jsonEditView(nodeId: string, node: ComponentNode, isRoot: boolean): JsonEditView {
    const state = this.jsonWorking(nodeId, node);
    return {
      text: state.text,
      label: isRoot ? this.words.text("inspector.jsonOfRoot", { name: this.settingsLabel.toLowerCase() }) : this.words.text("inspector.jsonOf"),
      problem: state.problem,
      hasChildren: Object.values(node.children ?? {}).some((slot) => slot.length > 0)
    };
  }

  /** Drops every working copy once the panel edits another controller's tree (see {@link workingController}). */
  private followController(): void {
    if (this.workingController === this.ctrl) {
      return;
    }
    this.workingController = this.ctrl;
    this.rulesState = emptyRulesState("");
    this.expressionState = emptyExpressionState("");
    this.jsonState = undefined;
    this.fileState = { nodeId: "", errors: new Map() };
  }

  /** The rules working state for the current selection, reset when the selection or the controller moves. */
  private rules(nodeId: string): RulesWorkingState {
    this.followController();
    if (this.rulesState.nodeId !== nodeId) {
      this.rulesState = emptyRulesState(nodeId);
    }
    return this.rulesState;
  }

  /** The expression-control working state for the current selection, reset when it or the controller moves (and see ExpressionWorkingState). */
  private expressions(nodeId: string): ExpressionWorkingState {
    this.followController();
    if (this.expressionState.nodeId !== nodeId) {
      this.expressionState = emptyExpressionState(nodeId);
    }
    return this.expressionState;
  }

  private fileErrors(nodeId: string): Map<string, string> {
    this.followController();
    if (this.fileState.nodeId !== nodeId) {
      this.fileState = { nodeId, errors: new Map() };
    }
    return this.fileState.errors;
  }

  /**
   * A `file` control's pick: the file becomes the attachment envelope embedded files use
   * (`{ storage: "base64", name, type, size, data }`) and lands on the draft, unless it is not
   * what the field accepts — then the row says so and the draft is left alone. An ICC profile
   * field checks the bytes themselves (the `acsp` signature), since a `.icc` extension proves
   * nothing. The input is reset so the same file can be picked again after a fix.
   */
  private async applyFileEdit(nodeId: string, path: string, input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = "";
    if (!file) {
      return;
    }
    const errors = this.fileErrors(nodeId);
    const accept = readAcceptTokens(input.getAttribute("accept"));
    const refuse = (message: string): void => {
      errors.set(path, message);
      this.paint();
    };
    if (accept.length > 0 && !matchesAccept(file, accept)) {
      refuse(`"${file.name}" is not a file this property takes (${accept.join(", ")}).`);
      return;
    }
    let data: string;
    try {
      data = await encodeBase64(file);
    } catch (error) {
      refuse(`"${file.name}" could not be read: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (accept.some((token) => /icc/i.test(token)) && readIccColorSpace(base64ToBytes(data)) === undefined) {
      refuse(`"${file.name}" is not an ICC profile (no profile signature, or a colour space other than Gray, RGB or CMYK).`);
      return;
    }
    const envelope: Base64FileAttachment = { storage: "base64", name: file.name, type: file.type, size: file.size, data };
    // The file is embedded in the definition as base64: the one it replaces is counted out, and a
    // form that would pass the load limit with this one in is left as it is (it would never reopen).
    const bytesOf = (value: unknown): number => (value === undefined ? 0 : new TextEncoder().encode(JSON.stringify(value)).length);
    const replaced = this.ctrl?.draftProperty(nodeId, path) as { storage?: unknown } | undefined;
    const heavy = embeddedBytesProblem(
      "file.embed.heavy",
      file.name,
      file.size,
      this.embedBudget?.(bytesOf(envelope) - (replaced?.storage === "base64" ? bytesOf(replaced) : 0)),
      this.wordsFor(undefined)
    );
    if (heavy !== undefined) {
      refuse(heavy);
      return;
    }
    errors.delete(path);
    this.ctrl?.setDraftProperty(nodeId, path, envelope);
  }

  /**
   * A `file` control's select: a ready-made value is written as its envelope, "None" clears
   * the property, and "Upload a file…" opens the row's picker (the select goes back to what is
   * set; the pick, if one comes, lands through `applyFileEdit`).
   */
  /**
   * A row of a value map changed: the object at `path` gets the row's entry set, or
   * removed on "Same value", and goes to the draft whole — and is removed when it becomes empty,
   * so a layout never carries `values: {}`. Save lands it as one undo step with the rest of the draft.
   */
  private applyValueMapEdit(nodeId: string, path: string, key: string, target: string): void {
    this.ctrl?.setDraftProperty(nodeId, path, valueMapWith(this.ctrl.draftProperty(nodeId, path), key, target));
  }

  /** "Match by order": the map the field offers (answer i to target i) replaces the draft's, in the one edit. */
  private applyValueMapOrder(nodeId: string, path: string): void {
    const field = this.ctrl
      ?.inspectorModel(nodeId)
      ?.sections.flatMap((section) => section.fields)
      .find((entry) => entry.propertyPath === path && entry.control === "value-map");
    const byOrder = field?.valueMap?.byOrder;
    if (byOrder) {
      this.ctrl?.setDraftProperty(nodeId, path, Object.keys(byOrder).length > 0 ? { ...byOrder } : undefined);
    }
  }

  /**
   * A choice in the Format box, or a click on its suggestion: the preset's pattern, and
   * a default message where the component has none, go to the draft; "Any text" takes them away.
   * Save lands the pair as one undo step with the rest of the draft, and nothing is written until
   * the author chooses: the Email keyboard alone only makes the suggestion appear.
   */
  private applyPatternPreset(nodeId: string, choice: string): void {
    const node = this.ctrl?.editedNode(nodeId);
    if (!this.ctrl || !node) {
      return;
    }
    for (const write of patternPresetWrites(node, choice)) {
      this.ctrl.setDraftProperty(nodeId, write.path, write.value);
    }
  }

  /**
   * "Remove stale entries": the entries the field names as matching nothing now leave the draft's
   * map in the one edit (the others stay; the map goes when none is left). Nothing else prunes
   * them, and nothing here is deleted without the author pressing it.
   */
  private applyValueMapStale(nodeId: string, path: string): void {
    const field = this.ctrl
      ?.inspectorModel(nodeId)
      ?.sections.flatMap((section) => section.fields)
      .find((entry) => entry.propertyPath === path && entry.control === "value-map");
    const stale = field?.valueMap?.stale;
    if (stale && stale.length > 0) {
      this.ctrl?.setDraftProperty(nodeId, path, valueMapWithout(this.ctrl.draftProperty(nodeId, path), stale));
    }
  }

  private applyFileChoice(nodeId: string, path: string, select: HTMLSelectElement): void {
    const value = select.value;
    if (value === FILE_CHOICE_UPLOAD) {
      // No repaint here: the picker's `change` must reach the input that opened the dialog,
      // which a repaint would replace. The select goes back to what is set by itself.
      select.value = [...select.options].find((option) => option.defaultSelected)?.value ?? FILE_CHOICE_NONE;
      select.closest("[data-file-row]")?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
      return;
    }
    this.fileErrors(nodeId).delete(path);
    if (value === FILE_CHOICE_NONE) {
      this.ctrl?.setDraftProperty(nodeId, path, undefined);
      return;
    }
    const field = this.ctrl
      ?.inspectorModel(nodeId)
      ?.sections.flatMap((section) => section.fields)
      .find((entry) => entry.propertyPath === path);
    const choice = field?.assetChoices?.find((entry) => entry.id === value);
    if (choice) {
      this.ctrl?.setDraftProperty(nodeId, path, { ...choice.source });
    }
  }

  /**
   * Everything this panel draws about its subject, cheap enough to compute per change: the
   * edited node, the errors hanging off it and, on the root, the definition-level blocks that
   * ride its draft. An `edit` that leaves all of it alone was an edit to some *other*
   * component — the Form panel sits on the root while a field's label is typed — and this
   * panel need not compose an inspector model to discover that.
   */
  private subjectStateKeys(): { full: string; clean: string } | undefined {
    const controller = this.ctrl;
    const id = this.subjectId();
    if (!controller || id === undefined) {
      return undefined;
    }
    const isRoot = id === controller.rootId();
    // The parts a live text write moves: the node as drafted (the box holds it already), whether
    // anything is waiting to be applied (the footer is refreshed in place instead) and the
    // leave prompt.
    const dirty = JSON.stringify([controller.editedNode(id), controller.hasPendingChanges(id), controller.unsavedChangesPrompt()]);
    const clean = JSON.stringify([
      id,
      // This panel's own component's problems — another's never repaint it (nor hold its Save).
      controller.problemsOf(id),
      this.riskyPatternOf(id) ?? null,
      // What holds Apply back and the advice under Label: a keystroke that
      // makes or mends one repaints this panel, so the message under the box comes and goes.
      this.applyBlockersOf(id),
      this.warningsOf(id),
      controller.cssClassWarningOf(id),
      isRoot ? controller.draftIdentity() : null,
      // The pointer line under the texts: the languages the form declares and which
      // map the coverage was read from (an identity, so no walk of the map per keystroke).
      this.translationCoverageKey(controller),
      // Another mode's rows ride the root's draft too.
      isRoot
        ? this.shownModeSettings().map((group) => group.rows.map((row) => [row.id, controller.draftRootSetting(row)]))
        : null,
      // Where the answer is stored moves with a data key, its own or a container's above it.
      isRoot ? null : controller.dataPathOf(id)
    ]);
    return { full: `${clean}\n${dirty}`, clean };
  }

  /**
   * What this panel draws of how its subject is drawn on the canvas (the adapter line, the
   * settings the binding does not draw): compared against what the last paint drew, so a canvas
   * that drew again with the same answers repaints nothing.
   */
  private drawingKey(): string {
    const controller = this.ctrl;
    const id = this.subjectId();
    return JSON.stringify([controller?.drawnByLine(id) ?? null, controller !== undefined && id !== undefined ? (controller.drawingOf(id)?.answers ?? null) : null]);
  }

  /** What {@link drawingKey} said when the panel was last painted. */
  private paintedDrawingKey: string | undefined;

  protected override onDrawingChange(): void {
    if (this.drawingKey() !== this.paintedDrawingKey) {
      this.paint();
    }
  }

  protected override onControllerChange(reason: BuilderChangeReason, event?: BuilderChangeEvent): void {
    if (reason === "edit") {
      const keys = this.subjectStateKeys();
      const key = keys?.full;
      if (key !== undefined && key === this.subjectKey) {
        return;
      }
      // An Undo or a Redo that changed the subject put back values the text typed in its
      // expression boxes was not made against: the boxes show what the step left.
      if (event?.historyStep) {
        this.expressionState = emptyExpressionState("");
      }
      const typing = this.liveBoxWrite;
      if (event?.live && typing && typing.nodeId === this.subjectId() && key !== undefined && this.subjectKey !== undefined && keys?.clean === this.subjectKeyClean) {
        // This panel's own keystroke in a plain box: only whether something is waiting to be
        // applied moved. The footer (Apply, Discard, Not applied) is refreshed in place; the
        // typed box is never replaced and nothing is painted.
        this.subjectKey = key;
        // The footer reads only the pending flag (the problems are in the key): redrawn when
        // the flag moved, not on every keystroke.
        if (!!this.ctrl?.hasPendingChanges(typing.nodeId) !== this.footerDirty) {
          this.refreshFooterLive(typing.nodeId);
        }
        return;
      }
      const live = this.rulesTab.liveRuleWrite;
      if (event?.live && live && live.nodeId === this.subjectId()) {
        // This panel's own keystroke in a formula box (see applyFormulaEdit): the draft now
        // holds the text. What the rule says about it and the footer are refreshed in place;
        // the box and the editor over it are not touched, and nothing is painted. The next
        // change is compared against the state this one left.
        this.subjectKey = key;
        this.rulesTab.refreshRuleLive(live.nodeId, live.key);
        return;
      }
    }
    this.paint();
  }

  protected render(): void {
    const isRootPanel = this.subjectValue === "root";
    this.paintedDrawingKey = this.drawingKey();
    const subjectKeys = this.subjectStateKeys();
    this.subjectKey = subjectKeys?.full;
    this.subjectKeyClean = subjectKeys?.clean;
    // What a formula may read is computed once per paint, over the tree as it now stands.
    this.rulesTab.formulaContextMemo = undefined;
    if (
      !isRootPanel &&
      this.collapsed &&
      !this.promptsElsewhereValue &&
      this.ctrl?.unsavedChangesPrompt() &&
      !this.ctrl.unsavedChangesPrompt()?.external
    ) {
      // The prompt has to be seen to be answered, so a rail the author folded away comes
      // back. Toggling re-renders (and tells the wrapper), so this paint is done.
      this.toggleCollapsed();
      return;
    }
    // A root panel is shown and hidden by its strip item, so it never folds to the stub.
    if (this.collapsed && !isRootPanel) {
      this.unmountJsonViewer();
      this.rulesTab.unmountFormulaEditors();
      if (
        this.writeMarkup(`${rootStyleMarkup(this.root, "panel", `${builderTokens()}${INSPECTOR_STUB_STYLES}`)}
        <div class="panel panel--stub">
          <button class="icon-btn" data-panel-toggle data-tip-side="start" data-tip="${esc(this.words.text("inspector.showProperties"))}" aria-label="${esc(this.words.text("inspector.showProperties"))}">${renderIcon(this.iconSet(), "properties-panel")}</button>
        </div>`)
      ) {
        this.bind();
      }
      return;
    }
    const controller = this.ctrl;
    const committedId = this.subjectId();
    // Nothing for this panel to inspect — no selection, or the root, which is the Form
    // panel's. The inspector draws nothing and the shell takes its column away.
    if (!isRootPanel && committedId === undefined) {
      // Nothing to draw. The delegated listeners stay on the shadow root — `bound` must not
      // be cleared, or the next paint would attach a second set of them.
      this.unmountJsonViewer();
      this.rulesTab.unmountFormulaEditors();
      this.writeMarkup("");
      // The component the tab was chosen for was deleted: whatever is selected next is another.
      const chosenFor = this.tabSubject;
      if (chosenFor?.id !== undefined && chosenFor.controller === controller && controller?.editedNode(chosenFor.id) === undefined) {
        this.tab = "properties";
        this.tabSubject = undefined;
      }
      return;
    }
    // Another component opens on the Field tab (see tabSubject). One renamed by its
    // own Save is no longer in the tree under its old id, and keeps the tab it was saved from.
    const chosenFor = this.tabSubject;
    if (!isRootPanel && (chosenFor === undefined || chosenFor.id !== committedId || chosenFor.controller !== controller)) {
      const renamed = chosenFor !== undefined && chosenFor.id !== undefined && chosenFor.controller === controller && controller?.editedNode(chosenFor.id) === undefined;
      if (chosenFor !== undefined && !renamed) {
        this.tab = "properties";
      }
      this.tabSubject = { controller, id: committedId };
    }
    // The boxes the panel draws: the model without the settings the canvas's binding does not
    // draw. The complete model is what the checks read, as the agent does.
    const completeModel = controller?.inspectorModel(committedId);
    const model = drawnModel(completeModel);
    // The edited node — this panel's subject with its uncommitted draft applied: what Save
    // would write, and therefore what the panel must show. `selectedNode()` stays the
    // committed selection.
    const node = controller?.editedNode(committedId);
    const isRoot = !!controller && committedId === controller.rootId();
    const focusSnapshot = this.captureFocus();
    // A subject offered no rules (a mode's rules are per node type) has no Rules
    // tab; a panel left on it moves to Properties, as it does for a mode that keeps none.
    const hasRules = this.subjectHasRules();
    if (!this.tabShown(this.tab)) {
      this.tab = "properties";
    }

    // The controller holds a click-away while a component's edits are unsaved; the panel
    // showing that component is where the author answers it — with two panels open, each
    // draws only the prompt that names its own subject. One overlay at a time: an author who
    // clicked away has moved past the delete question, so a pending delete yields to the
    // prompt. A hold for a leave guard's edits (a mode's own editor, see `LeaveGuard`) is
    // that editor's to draw.
    const held = controller?.unsavedChangesPrompt();
    // What holds this component's Save back: the controller's reading of the draft, and what
    // this panel could not read (an expression or a rule that does not parse).
    const problems = controller && committedId !== undefined ? this.panelProblems(controller, committedId, completeModel) : [];
    if (problems.length < 2) {
      this.problemListOpen = false;
    }
    const prompt =
      held && controller && !held.external && held.componentId === committedId && !this.promptsElsewhereValue
        ? describeUnsavedChanges(controller, held, this.localProblems(committedId, completeModel).map((problem) => problem.message))
        : undefined;
    if (prompt) {
      this.pendingDeleteId = undefined;
    }
    const pending = this.pendingDeleteId
      ? describeDelete(controller, this.pendingDeleteId, this.wordsFor(undefined))
      : undefined;
    if (this.pendingDeleteId && !pending) {
      this.pendingDeleteId = undefined;
    }

    // No heading on the inspector: the tabs — Properties / Rules / JSON — already say what
    // the panel is, and the word repeated above them only cost a row. No collapse control
    // either: a drawer that comes and goes with the selection needs no fold of
    // its own; the stub below stays for the narrow layout and for a host that folds it. The
    // Form panel has no tabs, so it gets a head naming what it edits, like the palette's.
    // A structural change to the options editor (a row added, removed or moved) repaints the
    // dialog; its geometry is read back first so a moved or resized window stays where it is.
    this.optionsDialog.captureOptionsFrame();

    // The definition's identity rides the root's draft — but only when the host handed the
    // builder one to edit; otherwise the identity is the host's alone.
    const draftIdentity =
      controller && isRoot && this.primaryValue ? controller.draftIdentity() : undefined;

    const markup = `
      ${rootStyleMarkup(this.root, "panel", `${builderTokens()}${PROPERTIES_STYLES}${OPTIONS_EDITOR_STYLES}${PANEL_TITLE_STYLES}${this.modeActionsValue.length > 0 ? INSPECTOR_MODE_ACTION_STYLES : ""}${this.modeFindingsValue.length > 0 ? MODE_FINDINGS_STYLES : ""}${this.modeChoicesValue.length > 0 ? MODE_CHOICE_STYLES : ""}`)}
      <div class="panel">
        <div class="inspector-top">
        ${
          isRootPanel
            ? `<div class="panel-head inspector-head"><h2 class="panel-title"><strong>${esc(this.settingsLabel)}</strong></h2></div>`
            : node
              ? `<div class="inspector-title" data-inspector-title><strong>${esc(this.nodeLabel(node))}</strong><span>${esc(this.typeLabel(node.type))}</span></div>`
              : ""
        }
        <div class="inspector-tabs">
          <div class="inspector-tablist" role="tablist" aria-label="${esc(this.words.text("inspector.tabs"))}">
          ${this.inspectorTabs().map((tab) => {
            const count = tab.id === "rules" ? (this.rulesTab.waysOf(committedId)?.rows.filter((way) => way.open).length ?? this.ruleCount(node)) : 0;
            // The visible "Rules 2" (the space keeps the label and the badge two words, WCAG 2.5.3 Label in
            // Name; the tab is an inline-flex box, so it draws nothing) sits in order inside "Rules, 2 rules".
            const name = count > 0 ? this.words.plural("inspector.tabRules", count, { label: tab.label }) : tab.label;
            return `<button type="button" role="tab" class="inspector-tab ${this.tab === tab.id ? "active" : ""}" data-inspector-tab="${tab.id}" aria-selected="${this.tab === tab.id}"${
              name !== tab.label ? ` aria-label="${esc(name)}"` : ""
            }>${esc(tab.label)}${count > 0 ? ` <span class="inspector-tab-count" aria-hidden="true">${count}</span>` : ""}</button>`;
          }).join("")}
          </div>
          ${
            // The ⋯ menu holds the JSON view alone: without the `json` feature there is no menu.
            this.inspectorFeaturesValue.json
              ? `<button type="button" class="inspector-tab inspector-more${this.tab === "json" ? " active" : ""}" data-inspector-more aria-haspopup="menu"
            aria-expanded="${this.inspectorMenuOpen}" aria-controls="inspector-menu" aria-label="${esc(this.words.text("inspector.more"))}" data-tip="${esc(this.words.text("inspector.more"))}">${MORE_GLYPH}</button>
          <div class="menu inspector-menu" id="inspector-menu" role="menu" data-inspector-menu${this.inspectorMenuOpen ? "" : " hidden"}>
            <button type="button" class="menu-item" role="menuitem" data-inspector-tab="json">${esc(this.words.text("inspector.editJson"))}</button>
          </div>`
              : ""
          }
        </div>
        <div class="inspector-filter">
          <input type="search" data-property-filter placeholder="${esc(this.words.text("inspector.filter.placeholder"))}"
            aria-label="${esc(this.words.text("inspector.filter.label"))}" value="${esc(this.propertyFilter)}" />
        </div>
        </div>
        <div class="inspector-body">
          ${this.findingsCardHtml()}${this.choicesHtml()}
          ${this.withModeActions(this.presetSuggestionButton(node, propertiesPanelHtml(this.shownModel(model), node, {
            ...(controller && committedId !== undefined ? { translationCoverage: this.translationCoverage(controller, committedId) } : {}),
            openInLanguages: this.languagesWorkspaceValue,
            parts: this.inspectorParts(),
            managedSettings: this.managedSettingsValue,
            tab: this.tab,
            words: this.wordsFor(undefined),
            splitStyle: this.inspectorTabs().some((entry) => entry.id === "style"),
            treeView: controller?.treeView() ?? EMPTY_TREE_VIEW,
            hiddenIds: new Set<string>(),
            problems,
            idEditable: !!controller && !isRoot,
            // The component id is an advanced field: without that feature the row is not drawn.
            idRow: this.inspectorFeaturesValue.advancedFields ? controller?.idRow(committedId) : { ...controller?.idRow(committedId), mode: "hidden" as const },
            isRoot,
            openHelp: this.openHelp,
            collapsedSections: this.collapsedSections,
            openedSections: this.openedSections,
            // What the tree's owner notes about the component: advisory, beside the problems;
            // then the advice under Label, read with the box and never counted.
            notes: [
              ...(controller?.notesOf(committedId) ?? []),
              ...(committedId !== undefined ? this.warningsOf(committedId).map((warning) => ({ target: warning.fieldId, message: warning.message, severity: "warning" as const })) : [])
            ],
            // A line above the sections when a rule calculates the answer.
            ...(node ? { hints: inspectorHints(node, this.wordsFor(undefined)).map((hint) => hint.message) } : {}),
            // Which adapter the canvas drew it with: the binding's, its base's, Datum's behind it.
            ...(controller?.drawnByLine(committedId) !== undefined ? { drawnBy: controller.drawnByLine(committedId) } : {}),
            cssClassWarning: controller?.cssClassWarningOf(committedId),
            ...(this.tab === "style" && controller && node
              ? {
                  styleOptions: {
                    choices: controller.styleOptions(committedId),
                    active: cssClassTokens((node.configuration as Record<string, unknown> | undefined)?.cssClass)
                  }
                }
              : {}),
            // A PDF layout's components store no answers: no Saved as line, and ID help that says so.
            formTree: this.primaryValue,
            ...(!isRootPanel && controller && committedId && this.primaryValue && this.inspectorFeaturesValue.advancedFields
              ? { dataPath: controller.dataPathOf(committedId) }
              : {}),
            ...(committedId
              ? {
                  expressionDrafts: this.expressions(committedId).texts,
                  expressionErrors: this.expressions(committedId).errors,
                  fileErrors: this.fileErrors(committedId)
                }
              : {}),
            ...(committedId && controller && node && hasRules
              ? { rules: this.rulesTab.rulesTabOptions(controller, committedId, node.type) }
              : {}),
            // The Field tab's own formula boxes (a `formula` control), drawn with the Rules tab's feedback.
            ...(committedId && controller && node && this.tab !== "rules" ? { formulas: this.rulesTab.fieldFormulaViews(controller, committedId) } : {}),
            // The JSON view edits what the draft holds.
            ...(this.tab === "json" && committedId !== undefined && controller && node
              ? { jsonEdit: this.jsonEditView(committedId, node, isRoot) }
              : {}),
            ...(draftIdentity ? { identity: { value: draftIdentity, problems: controller?.identityProblems() ?? {} } } : {}),
            // What the form does with a formula it cannot read (Formulas), drafted on the root.
            ...(controller && isRoot && this.primaryValue
              ? {
                  formulaSettings: {
                    value: formulaErrorsOf(controller.draftProperty(controller.rootId(), "formulaErrors")),
                    texts: this.wordsFor(undefined)
                  }
                }
              : {}),
            // Whether assistants in the browser may fill the form (Browser assistants), drafted on the root.
            ...(controller && isRoot && this.primaryValue
              ? {
                  assistantsSettings: {
                    value: assistantsChoiceOf(controller.draftProperty(controller.rootId(), "agentTools")),
                    managed: this.managedSettingsValue.includes("agentTools"),
                    texts: this.wordsFor(undefined)
                  }
                }
              : {}),
            // Other modes' rows on the form's settings, drafted on the root.
            ...(controller && isRoot && this.shownModeSettings().length > 0
              ? {
                  modeSettings: this.shownModeSettings().map((group) => ({
                    mode: group.mode,
                    title: group.title,
                    rows: group.rows.map((row) => ({
                      id: row.id,
                      label: row.label,
                      description: row.description,
                      choices: row.choices,
                      value: controller.draftRootSetting(row),
                      note: row.note,
                      open: row.open
                    })),
                    // Said, not chosen: read afresh on every paint, never drafted.
                    ...(group.readOnlyRows && group.readOnlyRows.length > 0
                      ? { readOnlyRows: group.readOnlyRows.map((row) => ({ id: row.id, label: row.label, note: row.note, open: row.open })) }
                      : {})
                  }))
                }
              : {})
          })))}
        </div>
        ${this.footerHtml(controller, committedId, node, isRoot, problems)}
        <div class="sr-status" role="status" aria-live="polite" data-inspector-status></div>
        ${prompt ? unsavedChangesPromptHtml(prompt, this.wordsFor(undefined)) : deleteConfirmHtml(pending, this.wordsFor(undefined))}
        ${this.optionsDialog.optionsEditor ? optionsEditorHtml({ ...this.optionsDialog.optionsEditor, words: this.wordsFor(undefined) }) + this.optionsDialog.optionsDiscardHtml() : ""}
      </div>`;
    if (markup === this.shownMarkup()) {
      // Nothing this panel draws moved. The Form panel sits on the root while an author
      // types into a field's inspector, and every one of those keystrokes reaches it.
      // A live write may have redrawn the footer in place since this markup went in
      // (refreshFooterLive): an Escape or a Discard that takes the draft back to what was
      // painted puts the footer back too, rather than leaving "Not applied" and a live Apply
      // over a box that has nothing to apply.
      if (this.footerRedrawn && committedId !== undefined) {
        this.refreshFooterLive(committedId);
        this.footerRedrawn = false;
      }
      return;
    }
    this.footerRedrawn = false;
    // The markup is about to be replaced; the JSON editor living in it is lifted out first,
    // to go back into the new markup's place for it.
    const jsonLifted = this.liftJsonViewer();
    // The Logic tab's formula editors the same way (the textareas under them are fresh after the write).
    const formulaLifted = this.rulesTab.liftFormulaEditors();
    // The body is a fresh element after the write: on the same subject and tab it is put back
    // where the author had scrolled it — a choice that commits at once (Opens as)
    // repaints the panel under the control still in their hand. Before focus is put back, so
    // focusing the control scrolls nothing.
    const view = JSON.stringify([committedId ?? null, this.tab]);
    const scrollTop = view === this.paintedView ? this.root.querySelector<HTMLElement>(".inspector-body")?.scrollTop : undefined;
    this.paintedView = view;
    this.writeMarkup(markup);
    applyTreeIndents(this.root);
    if (scrollTop) {
      const body = this.root.querySelector<HTMLElement>(".inspector-body");
      if (body) {
        body.scrollTop = scrollTop;
      }
    }
    this.bind();
    this.restoreFocus(focusSnapshot);
    this.placeFindingFocus();
    this.applyPropertyFilter();
    this.mountJsonViewer(node?.id, jsonLifted);
    this.rulesTab.mountFormulaEditors(node?.id, formulaLifted);
    this.openPrompt();
    this.optionsDialog.openOptionsEditor();
  }

  // --- pointer to Languages ---------------------------------------------------

  /**
   * The identity numbers of the translation maps (and catalogs) already seen, so the panel's change
   * key can say "the map is another one" without walking it (the controller replaces the map on
   * every write).
   */
  private static readonly mapIds = new WeakMap<object, number>();
  private static nextMapId = 0;

  /**
   * What the pointer line under the texts is drawn from, as a cheap key:
   * the languages the form declares and which map and catalog the coverage reads. Empty for a tree that is
   * not the form's own, and when the `translations` feature is off.
   */
  private identityOf(value: object | undefined): number {
    if (!value) {
      return 0;
    }
    const known = DatumBuilderPropertiesElement.mapIds.get(value);
    const id = known ?? (DatumBuilderPropertiesElement.nextMapId += 1);
    DatumBuilderPropertiesElement.mapIds.set(value, id);
    return id;
  }

  private translationCoverageKey(controller: BuilderController): string {
    if (!this.primaryValue || !this.inspectorFeaturesValue.translations) {
      return "";
    }
    return JSON.stringify([
      supportedLocaleCodes(controller.localization()),
      this.identityOf(controller.translations()),
      // The page's catalog counts in the figures too: another one is another line.
      this.identityOf(controller.translationCatalog()),
      this.languagesWorkspaceValue
    ]);
  }

  /**
   * How well the component's texts are translated, one entry per language besides the default
   * (the pointer line). The counts are the Languages workspace's own
   * (`translationCoverageOf`), so a text the host's catalog words counts as translated here
   * as it does in the grid. Empty when the form declares one language, for a tree that is not
   * the form's own, when the `translations` feature is off, or when the component has no text to
   * translate. Read from the committed form, as the Languages workspace reads it.
   */
  private translationCoverage(controller: BuilderController, nodeId: string): TranslationCoverageEntry[] {
    if (!this.primaryValue || !this.inspectorFeaturesValue.translations) {
      return [];
    }
    return translationCoverageOf(controller, (row) => row.componentId === nodeId);
  }

  /**
   * Shows the prompt this paint carries (unsaved edits, or a delete) as a modal: `showModal()`
   * lifts the `<dialog>` into the browser's top layer, above every stacking context on the
   * page, and makes everything outside it inert — the canvas, the palette, the host's own
   * chrome — until it is answered. That is what makes it a prompt rather than a notice
   * something else can be clicked past. A repaint replaces the element, so this runs after
   * every paint; a DOM without `showModal` (jsdom, a non-browser DOM) still shows the prompt,
   * just not modally.
   */
  private openPrompt(): void {
    const dialog = this.root.querySelector<HTMLDialogElement>("dialog[data-prompt]");
    if (!dialog) {
      return;
    }
    if (typeof dialog.showModal === "function") {
      showBuilderModal(dialog);
    } else {
      dialog.setAttribute("open", "");
    }
    // Escape — or any other close request the browser makes — is "not now", never an answer.
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.dismissPrompt();
    });
    // `showModal` moves focus to the `autofocus` control; the click that raised the prompt
    // landed on the canvas, so without that step focus would still be out there.
    if (!dialog.contains(this.root.activeElement)) {
      (
        dialog.querySelector<HTMLElement>("[autofocus]:not([disabled])") ??
        dialog.querySelector<HTMLElement>("button:not([disabled])")
      )?.focus();
    }
  }

  /** Closes whichever prompt is up without acting on it: Escape, or a browser close request. */
  private dismissPrompt(): void {
    if (this.ctrl?.unsavedChangesPrompt()) {
      this.ctrl.answerUnsavedChangesPrompt("stay");
      // Escape is Keep editing: back to the box, not to nowhere.
      this.keepEditing();
    } else if (this.pendingDeleteId) {
      this.pendingDeleteId = undefined;
      this.paint();
    }
  }

  /**
   * Save. Every Save the panel itself raises (the footer, Enter) comes through here, so a
   * problem in the draft takes the author to its box instead of saving.
   */
  private saveDraft(): void {
    if (!this.ctrl) {
      return;
    }
    // A Save with a problem saves nothing: it takes the author to the first problem instead,
    // as an invalid submit takes a person to the first invalid field.
    const nodeId = this.subjectId();
    const problems = nodeId !== undefined ? this.panelProblems(this.ctrl, nodeId, this.ctrl.inspectorModel(nodeId)) : [];
    const first = problems[0];
    if (first) {
      const words = this.wordsFor(undefined);
      this.goToProblem(first.target, this.words.text("panel.notSaved", { count: problemCountText(problems.length, words), problem: problemText(first, words) }));
      return;
    }
    this.ctrl.commitDraft(this.subjectId());
  }

  /**
   * What holds a Save of `nodeId`'s draft back, in the order the panel shows the boxes — the
   * id, then the fields section by section, then the rules — each named for the footer's list:
   * the controller's problems for that component (never another's), and what this panel
   * itself could not read (an expression or a rule whose JSON does not parse, so Save would
   * quietly keep the last one that did).
   */
  private panelProblems(
    controller: BuilderController,
    nodeId: string,
    model: InspectorModel | undefined
  ): Array<{ target: string; label: string; message: string }> {
    const order = new Map<string, number>();
    for (const section of model?.sections ?? []) {
      for (const field of section.fields) {
        order.set(field.propertyPath, order.size);
      }
    }
    const own = controller.problemsOf(nodeId).map((problem) => ({ target: problem.target as string, message: problem.message }));
    const local = this.localProblems(nodeId, model).filter((problem) => !own.some((entry) => entry.target === problem.target));
    const rank = (target: string): number =>
      target === "id" ? -1 : target === "json" ? 2e6 : target.startsWith("rules:") ? 1e6 : (order.get(target) ?? 1e5);
    return [...own, ...local]
      .sort((a, b) => rank(a.target) - rank(b.target))
      .map((problem) => ({ ...problem, label: this.problemLabel(problem.target, model) }));
  }

  /** What keeps Apply from taking `nodeId`'s draft (`applyBlockers`), in the builder's words; empty when Apply is free. */
  private applyBlockersOf(nodeId: string): InspectorNotice[] {
    const node = this.ctrl?.editedNode(nodeId);
    return node ? applyBlockers(node, this.wordsFor(undefined)) : [];
  }

  /** The advice under Label for `nodeId` as drafted (`inspectorWarnings`): never blocking, never counted. */
  private warningsOf(nodeId: string): InspectorNotice[] {
    const node = this.ctrl?.editedNode(nodeId);
    return node ? inspectorWarnings(node, this.wordsFor(undefined)) : [];
  }

  /** The Pattern the draft of `nodeId` holds when it is of a catastrophic shape (`kernelRegexRisky`), else `undefined`. */
  private riskyPatternOf(nodeId: string): string | undefined {
    const pattern = (this.ctrl?.editedNode(nodeId)?.configuration as { pattern?: unknown } | undefined)?.pattern;
    return typeof pattern === "string" && pattern !== "" && kernelRegexRisky(pattern) ? pattern : undefined;
  }

  /** What this panel could not read for `nodeId`: expression boxes and rule JSON that do not parse. */
  private localProblems(nodeId: string, model: InspectorModel | undefined): Array<{ target: string; message: string }> {
    const out: Array<{ target: string; message: string }> = [];
    for (const [path, message] of this.expressions(nodeId).errors) {
      out.push({ target: path, message });
    }
    if (model && (this.subjectHasRules() || this.rulesTab.fieldFormulaDescriptors(nodeId).length > 0)) {
      // A rule the draft changed whose formula does not parse, read with the functions
      // the host wired; the controller reports the same for `rules[key]`, and wins on a shared target.
      for (const [key, message] of this.rulesTab.ruleParseProblems(nodeId)) {
        // A Field tab formula is addressed by its property, as the tree owner's problems about it are.
        out.push({ target: key.startsWith(FIELD_FORMULA_PREFIX) ? key.slice(FIELD_FORMULA_PREFIX.length) : `rules:${key}`, message });
      }
    }
    // What Apply cannot take: a Pattern that is no regular expression, a minimum above
    // its maximum. Each sits under its box like any problem; these alone also disable Apply.
    const blockers = model !== undefined ? this.applyBlockersOf(nodeId) : [];
    for (const blocker of blockers) {
      out.push({ target: blocker.fieldId, message: blocker.message });
    }
    // A Pattern box whose text repeats a repeat (or a back-reference) can take very long on some answers; the
    // runtime and the sandbox do not run it unless the host allows risky patterns (`kernelRegexRisky`).
    // A Pattern that does not compile at all says that alone.
    const risky = model !== undefined && !blockers.some((blocker) => blocker.fieldId === "pattern") ? this.riskyPatternOf(nodeId) : undefined;
    if (risky !== undefined) {
      out.push({ target: "pattern", message: builderText("field.pattern.risky", { pattern: risky }, this.wordsFor(undefined)) });
    }
    // JSON typed in the JSON view that does not apply: the draft holds the last that did.
    const json = this.jsonProblem(nodeId);
    if (json) {
      out.push({ target: "json", message: json.line !== undefined ? this.words.text("panel.json.problem", { line: json.line, column: json.column ?? 0, message: json.message }) : json.message });
    }
    return out;
  }

  /** What the footer's list calls the box a problem sits under: "ID", the field's label, "Rules · Visible when". */
  private problemLabel(target: string, model: InspectorModel | undefined): string {
    if (target === "id") {
      return this.words.text("inspector.id");
    }
    if (target === "json") {
      return this.words.text("panel.problem.json");
    }
    if (target === "identity.id") {
      return this.words.text("identity.formId");
    }
    if (target === "identity.version") {
      return this.words.text("identity.version");
    }
    if (target.startsWith("rules:")) {
      const key = target.slice("rules:".length);
      if (key.startsWith(FIELD_FORMULA_PREFIX)) {
        const path = key.slice(FIELD_FORMULA_PREFIX.length);
        return model?.sections.flatMap((section) => section.fields).find((field) => field.propertyPath === path)?.label ?? path;
      }
      const descriptor = model ? this.rulesTab.ruleDescriptorsFor(model.nodeType).find((entry) => entry.key === key) : undefined;
      return this.words.text("panel.problem.rules", { label: descriptor?.label ?? key });
    }
    for (const section of model?.sections ?? []) {
      const field = section.fields.find((entry) => entry.propertyPath === target);
      if (field) {
        return field.label;
      }
    }
    return target;
  }

  /** The box a problem is about, in the markup as it stands. */
  private problemElement(target: string): HTMLElement | null {
    const quote = (value: string): string => value.replace(/["\\]/g, "\\$&");
    if (target === "id") {
      return this.root.querySelector<HTMLElement>('input[data-prop="id"]');
    }
    if (target === "json") {
      return this.jsonViewer?.viewer.contentDom ?? this.root.querySelector<HTMLElement>("textarea[data-json-edit]");
    }
    if (target === "identity.id" || target === "identity.version") {
      return this.root.querySelector<HTMLElement>(`input[data-identity-field="${target.slice("identity.".length)}"]`);
    }
    if (target.startsWith("rules:")) {
      const rule = target.slice("rules:".length);
      const key = quote(rule);
      // The box first (the editor over it, else the textarea); a rule that is off has only its pills.
      return (
        this.rulesTab.formulaEditors.get(rule)?.editor.contentDom ??
        this.root.querySelector<HTMLElement>(`textarea[data-rule-formula][data-rule="${key}"]`) ??
        this.root.querySelector<HTMLElement>(`details[data-rule-section="${key}"] button[data-rule-mode]`)
      );
    }
    const path = quote(target);
    // A formula drawn in the Field tab is addressed by its property: the editor over it, else its textarea.
    const formula = this.rulesTab.formulaEditors.get(`${FIELD_FORMULA_PREFIX}${target}`)?.editor.contentDom ?? this.root.querySelector<HTMLElement>(`textarea[data-rule-formula][data-rule="${quote(`${FIELD_FORMULA_PREFIX}${target}`)}"]`);
    if (formula) {
      return formula;
    }
    return this.root.querySelector<HTMLElement>(`input[data-prop="${path}"]:not([type="file"]), select[data-prop="${path}"], textarea[data-prop="${path}"]`);
  }

  /**
   * Takes the author to a problem: its tab, its section opened, the filter cleared if it hides
   * the box, the box scrolled into view and focused — so the message under it is read with it —
   * and what happened said once more in the live region.
   */
  private goToProblem(target: string, announcement?: string): void {
    const controller = this.ctrl;
    const nodeId = this.subjectId();
    if (!controller || nodeId === undefined) {
      return;
    }
    this.problemListOpen = false;
    const rule = target.startsWith("rules:") ? target.slice("rules:".length) : undefined;
    const tab: InspectorTab = target === "json" ? "json" : rule !== undefined ? "rules" : "properties";
    const model = controller.inspectorModel(nodeId);
    // A box on the Style tab is found there.
    const onStyle =
      rule === undefined &&
      model?.sections.some((section) => STYLE_SECTION_IDS.has(section.id) && section.fields.some((field) => field.propertyPath === target)) === true;
    const shownTab: InspectorTab = onStyle && this.inspectorTabs().some((entry) => entry.id === "style") ? "style" : tab;
    if (this.tab !== shownTab && this.tabShown(shownTab)) {
      this.tab = shownTab;
    }
    if (rule !== undefined) {
      this.rules(nodeId).open.add(rule);
    } else if (target.startsWith("identity.")) {
      this.collapsedSections.delete("identity");
      this.openedSections.add("identity");
    } else if (target !== "id") {
      const section = model?.sections.find((entry) => entry.fields.some((field) => field.propertyPath === target));
      if (section) {
        this.collapsedSections.delete(section.id);
        this.openedSections.add(section.id);
      }
    }
    this.paint();
    const element = this.problemElement(target);
    if (element && (element.closest<HTMLElement>(".property-row")?.hidden || element.closest<HTMLElement>("details.inspector-section")?.hidden)) {
      // A filter that hides the box would hide the problem too.
      this.propertyFilter = "";
      const box = this.root.querySelector<HTMLInputElement>("[data-property-filter]");
      if (box) {
        box.value = "";
      }
      this.applyPropertyFilter();
    }
    if (element) {
      element.scrollIntoView?.({ block: "center" });
      // The JSON view's caret goes where the text goes wrong.
      const offset = target === "json" ? this.jsonProblem(nodeId)?.offset : undefined;
      const formulaEditor = rule !== undefined ? this.rulesTab.formulaEditors.get(rule) : undefined;
      if (target === "json" && this.jsonViewer) {
        this.jsonViewer.viewer.focus(offset);
      } else if (formulaEditor) {
        formulaEditor.editor.focus();
      } else {
        element.focus();
        if (offset !== undefined && element instanceof HTMLTextAreaElement) {
          element.setSelectionRange(offset, offset);
        }
      }
    }
    const status = this.root.querySelector<HTMLElement>("[data-inspector-status]");
    if (status) {
      const problem = this.panelProblems(controller, nodeId, model).find((entry) => entry.target === target);
      status.textContent = announcement ?? (problem ? problemText(problem, this.wordsFor(undefined)) : "");
    }
  }

  /**
   * Goes to a problem of the component this panel edits — the one `target` names, else the
   * first — as the Save and the footer's count do. The shell calls it on the Form panel for the
   * Header & footer panel, whose Save shares the root's draft but not these boxes.
   */
  public showProblem(target?: string): void {
    const controller = this.ctrl;
    const nodeId = this.subjectId();
    if (!controller || nodeId === undefined) {
      return;
    }
    const problems = this.panelProblems(controller, nodeId, controller.inspectorModel(nodeId));
    const problem = problems.find((entry) => entry.target === target) ?? problems[0];
    if (problem) {
      this.goToProblem(problem.target, problemText(problem, this.wordsFor(undefined)));
    }
  }

  /**
   * Hides the rows the filter box rules out — hiding rather than re-rendering, so applying
   * it costs no focus and no state. Matching is by the row's label. A section with no
   * matching rows disappears with them; one the author collapsed that matches stays visible
   * (collapsed) rather than being forced open, so the author's own open/closed memory is
   * never rewritten by a search. A section the tree's owner folds (a journey's Wording)
   * is not the author's choice: it opens while a search matches inside it, marked
   * `data-filter-opened` so the open is not remembered, and folds again when the search stops
   * matching there.
   */
  private applyPropertyFilter(): void {
    const body = this.root.querySelector<HTMLElement>(".inspector-body");
    if (!body) {
      return;
    }
    const filter = this.propertyFilter.trim().toLowerCase();
    for (const row of body.querySelectorAll<HTMLElement>(".property-row")) {
      const label = row.querySelector("strong")?.textContent ?? row.textContent ?? "";
      row.hidden = filter !== "" && !label.toLowerCase().includes(filter);
    }
    for (const section of body.querySelectorAll<HTMLElement>("details.inspector-section")) {
      const rows = section.querySelectorAll<HTMLElement>(".property-row");
      const anyVisible = Array.from(rows).some((row) => !row.hidden);
      const summaryMatch = (section.querySelector("summary")?.textContent ?? "")
        .toLowerCase()
        .includes(filter);
      section.hidden = filter !== "" && rows.length > 0 && !anyVisible && !summaryMatch;
      const details = section as HTMLDetailsElement;
      const matched = filter !== "" && rows.length > 0 && anyVisible;
      if (matched && !details.open && details.dataset.folded !== undefined) {
        details.dataset.filterOpened = "";
        details.open = true;
      } else if (!matched && details.dataset.filterOpened !== undefined) {
        delete details.dataset.filterOpened;
        details.open = false;
      }
    }
  }

  /** Whether the footer as last drawn showed the draft as waiting to be applied. */
  private footerDirty: boolean | undefined;
  /** Whether the footer was redrawn in place since the panel's markup was last written (see {@link render}). */
  private footerRedrawn = false;

  /** Redraws the footer alone (Apply, Discard, Not applied, the problem summary) after a live write. */
  private refreshFooterLive(nodeId: string): void {
    const controller = this.ctrl;
    if (!controller) {
      return;
    }
    const footer = this.root.querySelector<HTMLElement>(".inspector-footer");
    if (footer) {
      const node = controller.editedNode(nodeId);
      const problems = this.panelProblems(controller, nodeId, controller.inspectorModel(nodeId));
      if (problems.length < 2) {
        this.problemListOpen = false;
      }
      footer.outerHTML = this.footerHtml(controller, nodeId, node, nodeId === controller.rootId(), problems);
      this.footerRedrawn = true;
    }
  }

  /** The footer under the panel: Discard / Apply with the summary of what holds Apply back. */
  private footerHtml(
    controller: BuilderController | undefined,
    committedId: string | undefined,
    node: ComponentNode | undefined,
    isRoot: boolean,
    problems: Array<{ target: string; label: string; message: string }>
  ): string {
    const dirty = !!controller?.hasPendingChanges(committedId);
    this.footerDirty = dirty;
    return inspectorFooterHtml({
      hasSelection: !!node,
      dirty,
      // A mode's button that stands in for Delete ("Take it off this step") is the
      // selection's Delete: the footer offers none beside it.
      deletable: !!controller && !isRoot && !!node && !controller.isFixedNode(node.id) && !this.modeActionReplacesDelete(),
      problems,
      problemsOpen: this.problemListOpen,
      // The one exception to "never disable Save for a problem": Apply is disabled while a value it cannot take is in a box.
      applyBlocked: committedId !== undefined && this.applyBlockersOf(committedId).length > 0,
      words: this.wordsFor(undefined)
    });
  }

  // --- form-level formula policy -------------------------------------------

  /**
   * Drafts `configuration.formulaErrors` on the root. The default (`fail`) over a form that sets
   * nothing drafts nothing, so choosing it leaves the definition as it was.
   */
  private setFormulaErrors(word: string): void {
    const controller = this.ctrl;
    if (!controller) {
      return;
    }
    const rootId = controller.rootId();
    const choice = formulaErrorsOf(word);
    const committed = controller.getProperty(rootId, "formulaErrors");
    controller.setDraftProperty(rootId, "formulaErrors", choice === DEFAULT_FORMULA_ERRORS && committed === undefined ? undefined : choice);
    // The line under the select says what the new choice does, whether or not the panel repaints.
    const hint = this.root.querySelector<HTMLElement>("[data-formula-errors-hint]");
    if (hint) {
      hint.textContent = formulaErrorsHint(choice);
    }
  }

  /**
   * Drafts `configuration.agentTools` on the root. Not set drafts `""`, which the controller
   * removes (UNSET_WHEN_EMPTY), so it also clears a committed `off` on Save.
   */
  private setAgentTools(word: string): void {
    const controller = this.ctrl;
    if (!controller) {
      return;
    }
    const choice = assistantsChoiceOf(word === "" ? undefined : word);
    controller.setDraftProperty(controller.rootId(), "agentTools", assistantsDraftValue(choice));
    // The line under the select says what the new choice means, whether or not the panel repaints.
    const hint = this.root.querySelector<HTMLElement>("[data-agent-tools-hint]");
    if (hint) {
      hint.textContent = assistantsHint(choice, this.wordsFor(undefined));
    }
  }

  // --- form-level identity editing ---------------------------------------

  /** Rewrites one field of the drafted {@link FormIdentity}; the other two stay as drafted. */
  private setIdentityField(field: string, value: string): void {
    const controller = this.ctrl;
    const current = controller?.draftIdentity();
    if (!controller || !current || !(field === "id" || field === "version" || field === "schemaVersion")) {
      return;
    }
    controller.setDraftIdentity({ ...current, [field]: value });
  }

  /**
   * A keystroke in a plain box of the panel: the draft takes the text as a live write, so
   * nothing is painted and the box keeps its focus and caret; {@link commitBoxEdit} sends the
   * plain change when the author leaves the box.
   */
  private writeBoxLive(nodeId: string, path: string, value: unknown): void {
    if (!this.ctrl) {
      return;
    }
    this.liveBoxWrite = { nodeId };
    this.liveBoxPending = { nodeId, path };
    try {
      this.ctrl.setDraftProperty(nodeId, path, value, { live: true });
    } finally {
      this.liveBoxWrite = undefined;
    }
  }

  /**
   * A choice on the Style tab: the draft takes the new class list as a live write, so nothing is
   * painted and the radio or box keeps its focus. The CSS classes box beside it is set to the list
   * in place and the footer follows through {@link onControllerChange}; the draft is then written
   * once more, plainly, so the canvas and every other listener catch up (this panel's own state
   * already says so, so it does not paint for it).
   */
  private writeStyleLive(nodeId: string, write: (meta: { live: true }) => void): void {
    const controller = this.ctrl;
    if (!controller) {
      return;
    }
    this.liveBoxWrite = { nodeId };
    try {
      write({ live: true });
    } finally {
      this.liveBoxWrite = undefined;
    }
    const value = controller.draftProperty(nodeId, "cssClass");
    const box = this.root.querySelector<HTMLInputElement>('[data-prop="cssClass"]');
    if (box && this.root.activeElement !== box) {
      box.value = typeof value === "string" ? value : "";
    }
    controller.setDraftProperty(nodeId, "cssClass", value);
  }

  /** The author left a plain box typed in live: the draft is written once more, plainly, so every listener catches up. */
  private commitBoxEdit(): void {
    const pending = this.liveBoxPending;
    this.liveBoxPending = undefined;
    if (!pending || !this.ctrl || this.subjectId() !== pending.nodeId) {
      return;
    }
    // Saved, discarded or typed back to what the form holds since: the canvas never drew the
    // live text, so there is nothing for it to catch up with (and a plain write now would only
    // repaint it a second time).
    if (!this.ctrl.hasPendingChanges(pending.nodeId)) {
      return;
    }
    this.ctrl.setDraftProperty(pending.nodeId, pending.path, this.ctrl.draftProperty(pending.nodeId, pending.path));
  }

  // --- wiring -----------------------------------------------------------

  private bind(): void {
    if (this.bound) {
      return;
    }
    this.bound = true;

    // The filter hides rows in place rather than re-rendering, so the box keeps its focus
    // and caret through every keystroke.
    this.root.addEventListener("input", (event) => {
      const target = event.target as HTMLInputElement;
      if (target?.dataset?.propertyFilter === undefined) {
        return;
      }
      this.propertyFilter = target.value;
      this.applyPropertyFilter();
    });

    // The options editor: typing edits its working copy in place; choosing a file imports one;
    // dragging its title bar moves it.
    this.root.addEventListener("input", (event) => {
      const target = event.target as Element;
      if (this.optionsDialog.optionsEditor && target instanceof HTMLInputElement) {
        this.optionsDialog.handleOptionsInput(target);
      }
    });
    // A list pasted into an option's key or label box, or into the add row, is one option per
    // non-empty line; a single line pastes as text does.
    this.root.addEventListener("paste", (event) => {
      const target = event.target;
      const editor = this.optionsDialog.optionsEditor;
      if (!editor || editor.kind === "messages" || this.optionsDialog.optionsDiscard || !(target instanceof HTMLInputElement)) {
        return;
      }
      const part = target.dataset.optionPart;
      const row = target.dataset.optionRow;
      const inAddRow = target.dataset.optionsNew !== undefined;
      if (!inAddRow && !(row !== undefined && (part === "label" || part === "value"))) {
        return;
      }
      const text = (event as ClipboardEvent).clipboardData?.getData("text/plain") ?? "";
      const lines = text
        .split(/\r\n|\r|\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (lines.length < 2) {
        return;
      }
      event.preventDefault();
      this.optionsDialog.pasteOptionList(lines, inAddRow ? undefined : Number(row));
    });
    this.root.addEventListener("change", (event) => {
      const target = event.target as Element;
      // A mode's root choice commits as it is made: the mode reports it, and the panel repaints.
      if (target instanceof HTMLSelectElement && target.dataset.modeChoice !== undefined) {
        this.modeChoicesValue.find((choice) => choice.id === target.dataset.modeChoice)?.choose(target.value);
        return;
      }
      if (this.optionsDialog.optionsEditor && target instanceof HTMLInputElement && target.dataset.optionsFile !== undefined) {
        this.optionsDialog.importOptions(target.files);
        // Reset so choosing the same file again still fires a change event.
        target.value = "";
      }
    });
    this.root.addEventListener("pointerdown", (event) => {
      const handle = (event.target as Element | null)?.closest?.<HTMLElement>("[data-options-drag]");
      if (handle) {
        this.optionsDialog.beginOptionsDrag(event as PointerEvent, handle);
      }
    });

    this.root.addEventListener("click", (event) => {
      const target = event.target as Element;
      if (target.closest?.("[data-panel-toggle]")) {
        this.toggleCollapsed();
        return;
      }

      // The options editor is modal while it is up, so its controls are the only clicks
      // that can arrive; the row that opens it is the one click that can arrive before.
      if (this.optionsDialog.handleOptionsClick(target)) {
        return;
      }
      // The pointer line under a component's texts: the shell opens the
      // Languages workspace on this component, through the leave guard. The event is the one the
      // workspace raises for the other way round; the shell tells them apart by where it came from.
      if (target.closest?.("[data-open-in-languages]")) {
        const componentId = this.subjectId();
        if (componentId !== undefined) {
          this.dispatchEvent(new CustomEvent<{ componentId: string }>("builder-languages-goto", { detail: { componentId }, bubbles: true, composed: true }));
        }
        return;
      }
      // The header and footer are edited in the Header & footer panel; the row's
      // button asks the shell — or whatever hosts this panel on its own — to open it there.
      const openChrome = target.closest<HTMLElement>("[data-chrome-open]")?.dataset.chromeOpen;
      if (openChrome) {
        this.dispatchEvent(
          new CustomEvent<BuilderOpenPanelDetail>("builder-open-panel", {
            detail: { panel: "chrome", region: openChrome === "footer" ? "footer" : "header" },
            bubbles: true,
            composed: true
          })
        );
        return;
      }
      // A mode's row on the form's settings opens the mode that owns it.
      const openMode = target.closest<HTMLElement>("[data-root-setting-open]");
      if (openMode) {
        const documentId = openMode.dataset.rootSettingDocument;
        this.dispatchEvent(
          new CustomEvent<BuilderOpenModeDetail>("builder-open-mode", {
            detail: { mode: openMode.dataset.rootSettingOpen ?? "", ...(documentId !== undefined ? { document: documentId } : {}) },
            bubbles: true,
            composed: true
          })
        );
        return;
      }
      const matchByOrder = target.closest<HTMLElement>("[data-value-map-order]")?.dataset.valueMapOrder;
      const orderNode = this.subjectId();
      if (matchByOrder !== undefined && orderNode) {
        this.applyValueMapOrder(orderNode, matchByOrder);
        return;
      }
      // "Suggest: validate as email": the preset goes into the draft, as the Format box would.
      const presetApply = target.closest<HTMLElement>("[data-preset-apply]")?.dataset.presetApply;
      if (presetApply !== undefined && orderNode) {
        this.applyPatternPreset(orderNode, presetApply);
        return;
      }
      const removeStale = target.closest<HTMLElement>("[data-value-map-stale]")?.dataset.valueMapStale;
      if (removeStale !== undefined && orderNode) {
        this.applyValueMapStale(orderNode, removeStale);
        return;
      }
      const editOptions = target.closest<HTMLElement>("[data-options-edit]")?.dataset.optionsEdit;
      if (editOptions) {
        this.optionsDialog.startOptionsEditor(editOptions);
        return;
      }
      const editMessages = target.closest<HTMLElement>("[data-messages-edit]")?.dataset.messagesEdit;
      if (editMessages) {
        this.optionsDialog.startMessagesEditor(editMessages);
        return;
      }
      // A `file` control: Choose… opens the row's hidden picker; Remove clears the property.
      const pickFile = target.closest<HTMLElement>("[data-file-pick]");
      if (pickFile) {
        pickFile.closest("[data-file-row]")?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
        return;
      }
      const clearFile = target.closest<HTMLElement>("[data-file-clear]")?.dataset.fileClear;
      const clearNode = this.subjectId();
      if (clearFile !== undefined && clearNode) {
        this.fileErrors(clearNode).delete(clearFile);
        this.ctrl?.setDraftProperty(clearNode, clearFile, undefined);
        return;
      }
      // A property's "?" shows or hides its description in place — no repaint for a click
      // that changes no state of the form; the set keeps it open across the next one.
      const helpToggle = target.closest<HTMLButtonElement>("[data-help-toggle]");
      if (helpToggle) {
        const path = helpToggle.dataset.helpToggle ?? "";
        const controls = helpToggle.getAttribute("aria-controls");
        // The id is propertyDomId's own output, letters, digits, - and _ only, so an attribute
        // selector needs no escaping (and CSS.escape is not in every DOM, jsdom included).
        const help = controls ? this.root.querySelector<HTMLElement>(`[id="${controls}"]`) : null;
        const open = helpToggle.getAttribute("aria-expanded") !== "true";
        helpToggle.setAttribute("aria-expanded", open ? "true" : "false");
        if (help) {
          help.hidden = !open;
        }
        if (open) {
          this.openHelp.add(path);
        } else {
          this.openHelp.delete(path);
        }
        return;
      }

      // A prompt is modal (see openPrompt), so while one is up its buttons are the only
      // clicks that can arrive. The unsaved-changes prompt first.
      if (target.closest?.("[data-unsaved-save]")) {
        this.ctrl?.answerUnsavedChangesPrompt("save");
        return;
      }
      if (target.closest?.("[data-unsaved-discard]")) {
        // Working rule state is derived from the draft, so it goes with it (as on Cancel), and
        // so does the text typed in an expression box.
        this.rulesState = emptyRulesState("");
        this.expressionState = emptyExpressionState("");
        this.ctrl?.answerUnsavedChangesPrompt("discard");
        return;
      }
      if (target.closest?.("[data-unsaved-stay]")) {
        this.ctrl?.answerUnsavedChangesPrompt("stay");
        // Keeping on editing a draft Save could not take goes to what held it back; any other
        // goes back to the box the author left.
        this.keepEditing();
        return;
      }

      // Then the delete confirmation.
      const confirmId = target.closest<HTMLElement>("[data-confirm-delete]")?.dataset.confirmDelete;
      if (confirmId) {
        this.pendingDeleteId = undefined;
        // With "Also remove references" ticked, what names it goes in the same undo step.
        if (removesReferences(target.closest("dialog"))) {
          this.ctrl?.remove(confirmId, { removeReferences: true });
        } else {
          this.ctrl?.remove(confirmId);
        }
        return;
      }
      if (target.closest?.("[data-confirm-cancel]")) {
        this.pendingDeleteId = undefined;
        this.paint();
        return;
      }

      // The tabs' ⋯ opens its menu; a click anywhere else in the panel closes it.
      if (target.closest?.("[data-inspector-more]")) {
        this.toggleInspectorMenu();
        return;
      }
      const menuWasOpen = this.inspectorMenuOpen;
      this.inspectorMenuOpen = false;
      const tab = target.closest<HTMLElement>("[data-inspector-tab]")?.dataset
        .inspectorTab as InspectorTab | undefined;
      if (tab && this.tabShown(tab)) {
        this.tab = tab;
        this.noteTabSubject();
        this.paint();
        return;
      }
      if (menuWasOpen) {
        this.syncInspectorMenu();
      }

      // The footer's count: straight to a lone problem, or the list of several.
      if (target.closest?.("[data-inspector-problems]")) {
        const controller = this.ctrl;
        const nodeId = this.subjectId();
        const problems = controller && nodeId !== undefined ? this.panelProblems(controller, nodeId, controller.inspectorModel(nodeId)) : [];
        if (problems.length === 1) {
          this.showProblem(problems[0]!.target);
        } else if (problems.length > 1) {
          this.problemListOpen = !this.problemListOpen;
          this.paint();
          this.root.querySelector<HTMLElement>(this.problemListOpen ? "[data-problem-go]" : "[data-inspector-problems]")?.focus();
        }
        return;
      }
      const problemTarget = target.closest<HTMLElement>("[data-problem-go]")?.dataset.problemGo;
      if (problemTarget !== undefined) {
        this.showProblem(problemTarget);
        return;
      }

      if (target.closest?.("[data-inspector-save]")) {
        this.saveDraft();
        return;
      }
      if (target.closest?.("[data-inspector-cancel]")) {
        // Working rule state is derived from the draft, so it goes with it — and the JSON
        // view's text and the expression boxes' text, which may hold what never reached the draft.
        this.rulesState = emptyRulesState("");
        this.jsonState = undefined;
        this.expressionState = emptyExpressionState("");
        this.ctrl?.discardDraft(this.subjectId());
        this.paint();
        this.syncBoxesToPainted();
        return;
      }
      if (target.closest?.("[data-inspector-delete]")) {
        this.pendingDeleteId = this.subjectId();
        this.paint();
        return;
      }
      // A mode's button in the about card ("Take it off this step"): the shell's run,
      // which goes through the unsaved-edits guard of what this panel edits.
      const modeAction = target.closest?.<HTMLElement>("[data-inspector-mode-action]")?.dataset.inspectorModeAction;
      if (modeAction !== undefined) {
        this.modeActionsValue.find((action) => action.id === modeAction)?.run();
        return;
      }
      // The mode's findings card: a fix runs, a finding selects what it is about on the mode's canvas.
      const fixButton = target.closest?.<HTMLElement>("[data-finding-fix]");
      if (fixButton) {
        const index = this.modeFindingsValue.findIndex((found) => found.id === fixButton.dataset.findingFix);
        const fix = this.modeFindingsValue[index]?.fixes.find((entry) => entry.id === fixButton.dataset.fixId);
        if (fix) {
          this.findingFixFocus = { id: fixButton.dataset.findingFix ?? "", fixId: fixButton.dataset.fixId ?? "", index, until: Date.now() + FINDING_FOCUS_LIFE_MS };
          fix.run();
          // A fix that repainted the card as it ran: focus has fallen already.
          this.placeFindingFocus();
        }
        return;
      }
      const selectButton = target.closest?.<HTMLElement>("[data-finding-select]");
      if (selectButton) {
        this.modeFindingsValue.find((found) => found.id === selectButton.dataset.findingSelect)?.select?.();
        return;
      }

      const nodeId = this.subjectId();

      // A step's Go to rule opens in the Logic editor; New rule makes one there.
      const way = target.closest?.<HTMLElement>("[data-rule-way]")?.dataset.ruleWay;
      if (this.tab === "rules" && way !== undefined) {
        const ways = this.rulesTab.waysOf(nodeId);
        if (way === "new") {
          ways?.newRule?.run();
        } else {
          ways?.rows[Number(way)]?.open?.();
        }
        return;
      }

      if (nodeId && (this.tab === "rules" ? this.rulesTab.handleRulesClick(target, nodeId) : this.rulesTab.handleFormulaFeedbackClick(target, nodeId))) {
        return;
      }

    });

    // `<details>` toggles itself; the panel only has to remember which ones are open so the
    // next repaint does not snap them shut. `toggle` does not bubble, so this listens on the
    // capture phase — non-bubbling events still travel down to their target.
    this.root.addEventListener(
      "toggle",
      (event) => {
        const target = event.target as HTMLDetailsElement;
        // Property sections remember the collapsed ones, so a new section defaults open, and
        // the opened ones of those that start folded, so they stay open.
        const inspectorSection = target.dataset?.inspectorSection;
        if (inspectorSection !== undefined && target.dataset.filterOpened !== undefined) {
          // Opened by the filter, not the author (the toggle arrives after the open, queued):
          // not remembered. The author folding it again while it is marked is remembered.
          if (target.open) {
            return;
          }
          delete target.dataset.filterOpened;
        }
        if (inspectorSection !== undefined) {
          if (target.open) {
            this.collapsedSections.delete(inspectorSection);
            this.openedSections.add(inspectorSection);
          } else {
            this.collapsedSections.add(inspectorSection);
            this.openedSections.delete(inspectorSection);
          }
          return;
        }
        const ruleSection = target.dataset?.ruleSection;
        const nodeId = this.subjectId();
        if (ruleSection !== undefined && nodeId) {
          const working = this.rules(nodeId);
          if (target.open) {
            working.open.add(ruleSection);
          } else {
            working.open.delete(ruleSection);
          }
        }
      },
      true
    );

    /**
     * A `<select>` commits on `change`; text/number/checkbox stream on `input`. Routing each
     * control to only its own event keeps one write per interaction even though browsers fire
     * both for a select.
     *
     * Everything here writes to the controller's *draft*, never the tree — Save is what makes
     * an edit real, and it lands as a single undo entry rather than one per keystroke.
     */
    const applyPropertyEdit = (target: HTMLElement, eventType: "input" | "change"): void => {
      const path = target.dataset.prop;
      const nodeId = this.subjectId();
      if (!nodeId || !path) {
        return;
      }
      if (path === "id") {
        if (eventType === "input") {
          this.ctrl?.setDraftId(nodeId, (target as HTMLInputElement).value);
        }
        return;
      }
      const control = target.dataset.control ?? "text";
      // A file input fires `change` alone, like a select.
      if (eventType !== (control === "select" || control === "file" ? "change" : "input")) {
        return;
      }
      const input = target as HTMLInputElement;
      // The Format box is no property: its choice becomes a pattern and a message in the draft.
      if (path === PATTERN_PRESET_PATH) {
        this.applyPatternPreset(nodeId, input.value);
        return;
      }
      if (control === "file") {
        void this.applyFileEdit(nodeId, path, input);
        return;
      }
      if (control === "expression") {
        // Streams like a text box, but only JSON that parses reaches the draft: the text as
        // typed and the parse failure stay in the panel (see ExpressionWorkingState), so a
        // half-written expression neither clobbers the last good one nor vanishes on repaint.
        // Blank parses to `undefined`, which clears the property.
        const working = this.expressions(nodeId);
        const text = (target as HTMLTextAreaElement).value;
        working.texts.set(path, text);
        const parsed = parseExpressionJson(text);
        if (parsed.ok) {
          working.errors.delete(path);
          this.ctrl?.setDraftProperty(nodeId, path, parsed.expression);
        } else {
          working.errors.set(path, parsed.error);
          this.paint();
        }
        return;
      }
      const value =
        control === "checkbox"
          ? input.checked
          : control === "number"
            ? numberBoxValue(input.value)
            : input.value;
      if (control === "checkbox" || (control === "select" && this.ctrl?.inspectorModel(nodeId)?.shapeDependsOn?.includes(path))) {
        // A choice that decides which fields are drawn (a source's kind) is a plain write: the panel paints the fields that appear.
        this.ctrl?.setDraftProperty(nodeId, path, value);
      } else {
        this.writeBoxLive(nodeId, path, value);
      }
    };

    const routeEdit = (event: Event, eventType: "input" | "change"): void => {
      const target = event.target as HTMLElement;
      const nodeId = this.subjectId();
      // A binding's named style option (the Style tab) sets its class in the draft's cssClass in one write; a class of a
      // group takes the group's others with it, and the group's "Default" choice takes them all away. The inputs keep their
      // own checked state (a radio group unchecks its rivals itself) and the write is live, so the tab is not repainted:
      // the radio the author is arrowing through stays the one with focus.
      const styleOption = target.dataset?.styleOption;
      const styleGroupClear = target.dataset?.styleGroupClear;
      if (styleOption !== undefined || styleGroupClear !== undefined) {
        if (eventType === "change" && nodeId !== undefined && this.ctrl) {
          const controller = this.ctrl;
          if (styleOption !== undefined) {
            this.writeStyleLive(nodeId, (meta) => controller.setStyleClass(nodeId, styleOption, (target as HTMLInputElement).checked, meta));
          } else if (styleGroupClear !== undefined && (target as HTMLInputElement).checked) {
            this.writeStyleLive(nodeId, (meta) => controller.clearStyleGroup(nodeId, styleGroupClear, meta));
          }
        }
        return;
      }
      // Identity boxes edit FormDefinition.id / version / schemaVersion through the root's
      // draft: streamed per keystroke, committed on Save.
      const identityField = target.dataset?.identityField;
      if (identityField !== undefined) {
        if (eventType === "input") {
          this.setIdentityField(identityField, (target as HTMLInputElement).value);
        }
        return;
      }
      // The Formulas section's policy: a property of the form root, drafted with the others.
      if (target.dataset?.formulaErrors !== undefined) {
        if (eventType === "change" && this.ctrl) {
          this.setFormulaErrors((target as HTMLSelectElement).value);
        }
        return;
      }
      // The Browser assistants section's select: a property of the form root, drafted with the others.
      if (target.dataset?.agentTools !== undefined) {
        if (eventType === "change" && this.ctrl) {
          this.setAgentTools((target as HTMLSelectElement).value);
        }
        return;
      }
      // Another mode's row on the form's settings: drafted on the root, like the identity.
      const rootSetting = target.dataset?.rootSetting;
      if (rootSetting !== undefined) {
        const row = this.shownModeSettings()
          .flatMap((group) => group.rows)
          .find((entry) => entry.id === rootSetting);
        if (eventType === "change" && row) {
          const value = (target as HTMLSelectElement).value;
          // A choice that settles something at once (which journey is the default)
          // is committed by the mode before the value is drafted.
          row.choose?.(value);
          this.ctrl?.setDraftRootSetting(row, value);
        }
        return;
      }
      // The JSON view's plain box (before the editor loads, or if it never does) edits as the editor does.
      if (target.dataset?.jsonEdit !== undefined) {
        if (eventType === "input" && nodeId !== undefined) {
          this.applyJsonEdit(nodeId, (target as HTMLTextAreaElement).value);
        }
        return;
      }
      const valueMapRow = target.dataset?.valueMapRow;
      if (valueMapRow !== undefined) {
        if (eventType === "change" && nodeId) {
          this.applyValueMapEdit(nodeId, target.dataset.valueMapProp ?? "values", valueMapRow, (target as HTMLSelectElement).value);
        }
        return;
      }
      const fileChoice = target.dataset?.fileChoice;
      if (fileChoice !== undefined) {
        if (eventType === "change" && nodeId) {
          this.applyFileChoice(nodeId, fileChoice, target as HTMLSelectElement);
        }
        return;
      }
      if (nodeId && target.dataset?.rule !== undefined) {
        const isSelect = target instanceof HTMLSelectElement;
        // Same rule as above: a select commits on `change`, everything else streams on `input`.
        if (eventType === (isSelect ? "change" : "input")) {
          this.rulesTab.handleRulesEdit(target, nodeId);
        }
        return;
      }
      applyPropertyEdit(target, eventType);
    };

    this.root.addEventListener("input", (event) => routeEdit(event, "input"));
    this.root.addEventListener("change", (event) => routeEdit(event, "change"));
    // Leaving a rule's plain box (the editor over it reports its own blur through onCommit).
    this.root.addEventListener("focusout", (event) => {
      const target = event.target as HTMLElement | null;
      const key = target?.dataset?.rule;
      const nodeId = this.subjectId();
      // Where Keep editing goes back to: a box of the body, not a dialog's.
      const left = target && nodeId !== undefined && target.matches?.("input, select, textarea") && target.closest(".inspector-body") && !target.closest("dialog")
        ? this.focusOf(target)
        : undefined;
      if (left && nodeId !== undefined) {
        this.leftBox = { nodeId, focus: left };
      }
      // Left by a press: the canvas catches up once the press is over (see pressListeners).
      if (key && target?.dataset?.ruleFormula !== undefined && nodeId !== undefined) {
        this.afterPress(() => this.rulesTab.commitFormulaEdit(nodeId, key));
      }
      if (this.liveBoxPending && target?.dataset?.prop !== undefined) {
        this.afterPress(() => this.commitBoxEdit());
      }
    });

    // Enter applies, Escape discards — the panel is a form, and reaching for the mouse to commit
    // a one-word label edit is the kind of friction that makes an editor tiring to use.
    this.root.addEventListener("keydown", (event) => {
      const keyEvent = event as KeyboardEvent;
      // An input method's own Enter and Escape: a half-typed word is neither applied nor thrown away.
      if (composingKey(keyEvent)) {
        return;
      }
      // The ⋯ menu takes Escape first: it closes, focus back on its button, the draft untouched.
      if (this.inspectorMenuOpen && keyEvent.key === "Escape") {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        this.inspectorMenuOpen = false;
        this.syncInspectorMenu();
        this.root.querySelector<HTMLElement>("[data-inspector-more]")?.focus();
        return;
      }
      // Enter in a box of several lines is a new line, and Escape there is not Discard — the
      // JSON view's editor included, which is no textarea.
      if (keyEvent.target instanceof HTMLTextAreaElement || (keyEvent.target as HTMLElement | null)?.closest?.(".json-editor")) {
        return;
      }
      // While the options editor is up, Enter in its add row adds the option, Escape closes
      // it, and nothing reaches the panel's own Save/Cancel shortcuts behind it.
      if (this.optionsDialog.optionsEditor) {
        const inAddRow = (keyEvent.target as HTMLElement | null)?.dataset?.optionsNew !== undefined;
        if (keyEvent.key === "Enter" && inAddRow && !this.optionsDialog.optionsDiscard) {
          keyEvent.preventDefault();
          this.optionsDialog.addOptionRow();
        } else if (keyEvent.key === "Escape") {
          // With changes, Escape asks before it discards them; over that question, it keeps editing.
          keyEvent.preventDefault();
          this.optionsDialog.escapeActiveDialog();
        }
        return;
      }
      // While a prompt is up, Enter belongs to whichever of its buttons has focus and Escape
      // dismisses it; the shortcuts below would otherwise save or discard behind the
      // prompt's back, leaving it asking about a draft that no longer exists.
      if (this.ctrl?.unsavedChangesPrompt() || this.pendingDeleteId) {
        if (keyEvent.key === "Escape") {
          keyEvent.preventDefault();
          this.dismissPrompt();
        }
        return;
      }
      // Enter on a section heading toggles that section; committing the draft instead would
      // make the panel's own furniture save an edit the author was only navigating past.
      if (keyEvent.target instanceof HTMLElement && keyEvent.target.closest("summary")) {
        return;
      }
      // Enter and Escape act on this panel's own subject, not on whatever else is drafted.
      const subject = this.subjectId();
      if (subject === undefined) {
        return;
      }
      // Enter in the Label box applies and goes on to the next control, as a
      // form's own Enter would, rather than leaving the author on the box (or its "?").
      const inLabel = keyEvent.key === "Enter" && (keyEvent.target as HTMLElement | null)?.dataset?.prop === "label";
      if (keyEvent.key === "Enter" && this.ctrl?.hasPendingChanges(subject)) {
        keyEvent.preventDefault();
        this.saveDraft();
        // Not when the Save was held (a problem it went to, a confirmation it raised).
        if (inLabel && !this.ctrl.hasPendingChanges(subject)) {
          this.focusAfterLabel();
        }
      } else if (inLabel) {
        keyEvent.preventDefault();
        this.focusAfterLabel();
      } else if (keyEvent.key === "Escape" && this.ctrl?.hasPendingChanges(subject)) {
        // What goes with the draft on Cancel goes with it here.
        this.rulesState = emptyRulesState("");
        this.jsonState = undefined;
        this.expressionState = emptyExpressionState("");
        this.ctrl.discardDraft(subject);
        this.syncBoxesToPainted();
      }
    });
  }
}
