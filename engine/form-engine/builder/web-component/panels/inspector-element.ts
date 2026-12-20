/**
 * The inspector: the properties panel (`<datum-builder-properties>`) with its Field, Style and
 * Logic tabs and the unsaved-changes prompt. The element draws the panel, keeps its working
 * copies for the component it edits and binds its listeners. What it delegates sits beside it:
 * the formulas (inspector-rules.ts), the options dialog (inspector-options-dialog.ts), the JSON
 * view (inspector-json.ts), the problems and the footer (inspector-problems.ts), a mode's parts
 * (inspector-mode-parts.ts), the Field tab's file and value map edits (inspector-field-edits.ts)
 * and focus across a repaint (inspector-focus.ts). The Form panel extends it in a file of its own.
 */
import {
  BuilderController,
  type BuilderChangeEvent,
  type BuilderChangeReason,
  type BuilderIdRow
} from "../../controller/builder-controller.js";
import { builderText, type BuilderTextKey, type BuilderTextOptions } from "../../logic/builder-texts.js";
import { supportedLocaleCodes } from "../../../core/localization/supported-locales.js";
import { INLINE_OPTIONS_PROPERTY } from "../../../core/schema/inline-options.js";
import type { DefinitionBudget } from "../../definition-budget.js";
import { rootStyleMarkup } from "../../../render/web-component/root-styles.js";
import type { NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import { parseExpressionJson } from "../../property-editor/rules-model.js";
import type {
  BuilderFormSettingReadOnlyRow,
  BuilderFormSettingRow,
  BuilderInspectorAction,
  BuilderModeChoice,
  BuilderModeFinding,
  BuilderModeRules,
  BuilderOpenModeDetail
} from "../shell/builder-modes.js";
import {
  inspectorHints,
  PATTERN_PRESET_PATH,
  rewordPatternPreset,
  suggestedPatternPreset,
  drawnInspectorModel,
  type InspectorModel
} from "../../property-editor/inspector-model.js";
import {
  buildInspectorIndex,
  isInspectorQuery,
  searchInspector,
  searchWords,
  sectionSummary,
  type InspectorEntry,
  type InspectorEntryTab,
  type InspectorIndexInput,
  type InspectorIndexSection,
  type InspectorSearchResult,
  type InspectorSectionSummary
} from "../../property-editor/inspector-index-model.js";
import { cssClassTokens } from "../../property-editor/css-classes.js";
import { renderIcon } from "../../../render/icons/icon-set.js";
import {
  aboutRowsOf,
  builderTokens,
  deleteConfirmHtml,
  discardChangesPromptHtml,
  hasStyleSections,
  hiddenPartChoices,
  sectionDrawn,
  sectionSummaryHtml,
  STYLE_SECTION_IDS,
  styleOptionRows,
  unsavedChangesPromptHtml,
  optionsEditorHtml,
  applyTreeIndents,
  OPTIONS_EDITOR_STYLES,
  type TranslationCoverageEntry,
  translationCoverageOf,
  translationPointerText,
  problemCountText,
  problemText,
  propertiesPanelHtml,
  esc,
  type InspectorTab,
  composingKey,
  PROPERTIES_STYLES,
  INSPECTOR_STUB_STYLES,
  type OptionsEditorRow,
  type OptionsEditorView,
  unsavedAnswerOf
} from "../builder-shared.js";
import type { JsonViewer } from "../shared/json-viewer.js";
import type { FormulaEditorModule } from "../../formula/formula-editor-loader.js";
import { DATA_KEY_PROPERTY } from "../../../core/tree/data-scope.js";
import {
  DEFAULT_FORMULA_ERRORS,
  FORMULA_ERRORS_CHOICES,
  formulaErrorsHint,
  formulaErrorsOf
} from "./formula-settings.js";
import { ASSISTANTS_CHOICES, assistantsChoiceOf, assistantsDraftValue, assistantsHint } from "./assistants-settings.js";
import { showBuilderModal } from "../shared/modal-place.js";
import { selectListOpen } from "../shared/menu-keys.js";
import {
  findTreeNode,
  describeDelete,
  removesReferences,
  describeUnsavedChanges,
  type BuilderOpenPanelDetail,
  type FormulaFunctionsSource
} from "./panel-shared.js";
import { BuilderPanelElement, PANEL_TITLE_STYLES } from "./panel-element.js";
import {
  addOptionRow,
  beginOptionsDrag,
  captureOptionsFrame,
  escapeActiveDialog,
  handleOptionsClick,
  handleOptionsInput,
  importOptions,
  openOptionsEditor,
  optionsDiscardHtml,
  pasteOptionList,
  startMessagesEditor,
  startOptionsEditor
} from "./inspector-options-dialog.js";
import {
  commitFormulaEdit,
  fieldFormulaViews,
  handleFormulaFeedbackClick,
  handleRulesClick,
  handleRulesEdit,
  liftFormulaEditors,
  mountFormulaEditors,
  refreshRuleLive,
  ruleDescriptorsFor,
  ruleSetState,
  rulesTabOptions,
  unmountFormulaEditors,
  waysOf,
  type FormulaContext,
  type LogicModelModule,
  type MountedFormulaEditor
} from "./inspector-rules.js";
import {
  numberBoxValue,
  type ExpressionWorkingState,
  emptyExpressionState,
  type RulesWorkingState,
  emptyRulesState,
  type InspectorInternals
} from "./inspector-shared.js";
import { captureFocus, focusOf, restoreFocus, syncBoxesToPainted, type FocusedControl } from "./inspector-focus.js";
import {
  applyJsonEdit,
  jsonEditView,
  jsonProblem,
  liftJsonViewer,
  mountJsonViewer,
  unmountJsonViewer,
  type JsonWorkingState
} from "./inspector-json.js";
import {
  choicesHtml,
  findingsCardHtml,
  placeFindingFocus,
  withModeActions,
  INSPECTOR_MODE_ACTION_STYLES,
  MODE_CHOICE_STYLES,
  MODE_FINDINGS_STYLES,
  FINDING_FOCUS_LIFE_MS
} from "./inspector-mode-parts.js";
import {
  applyFileChoice,
  applyFileEdit,
  applyPatternPreset,
  applyValueMapEdit,
  applyValueMapOrder,
  applyValueMapStale,
  fileErrors
} from "./inspector-field-edits.js";
import {
  applyBlockersOf,
  footerHtml,
  localProblems,
  panelProblems,
  problemElement,
  refreshFooterLive,
  riskyPatternOf,
  warningsOf
} from "./inspector-problems.js";
import { formLoad, hold, type Ticket } from "../../held.js";

/** The sections the properties panel draws for `model`: without the boxes the canvas's binding does not draw. */
function drawnModel(model: InspectorModel | undefined): InspectorModel | undefined {
  return model === undefined ? undefined : drawnInspectorModel(model);
}

/**
 * The panel's own tabs: Field — what the component is, says and stores; Style — how
 * it looks; Logic — its rules. The ids are the ones hosts and tests already use. The JSON is
 * not a tab: it sits behind the head's ⋯, since it is about the component rather than a setting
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

/** What the inspector's body is drawn from, read once per paint (see the element's `bodyInputs`). */
interface InspectorBodyInputs {
  controller: BuilderController | undefined;
  committedId: string | undefined;
  /** The model the checks read. */
  completeModel: InspectorModel | undefined;
  /** The model the panel draws (see {@link drawnModel}). */
  model: InspectorModel | undefined;
  node: ComponentNode | undefined;
  /** The outline's view, built on first asking. */
  treeView: () => NestedTreeNodeView;
  isRoot: boolean;
  problems: ReturnType<typeof panelProblems>;
  hasRules: boolean;
  draftIdentity: ReturnType<BuilderController["draftIdentity"]>;
}

/**
 * The fewest rows (settings, rules and Style options together) a subject has for the panel to
 * draw a filter: below it everything is in view at once (a journey's route, a PDF text).
 */
const FILTER_ROWS = 8;

/** What the filter does on this paint (see the element's `findState`). */
interface InspectorFindState {
  /** Whether the filter box is drawn, with "Show set only": the subject has rows enough, on a tab (not the JSON view). */
  offered: boolean;
  /**
   * What the body lists in place of the tab: what the filter finds, while its text is long enough
   * to search by, among what is set while "Show set only" is on.
   */
  found: InspectorSearchResult | undefined;
  /** While "Show set only" lists what is set: how many rows it lists, and how many of those hold a change not applied. */
  setOnly: { listed: number; notApplied: number } | undefined;
  /** Every row of every tab (the inspector index), which a folded section's line is read from. */
  entries: readonly InspectorEntry[];
}

/** One mode's rows on the Form panel, as the shell hands them over. */
export interface FormPanelModeSettings {
  mode: string;
  title: string;
  rows: readonly BuilderFormSettingRow[];
  /** Rows that only say something, after the choices: nothing drafted, nothing saved. */
  readOnlyRows?: readonly BuilderFormSettingReadOnlyRow[] | undefined;
}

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
    if (this.subjectId() !== componentId || this.optionsEditor) {
      return false;
    }
    const offered = this.ctrl
      ?.inspectorModel(componentId)
      ?.sections.some((section) =>
        section.fields.some((field) => field.propertyPath === path && field.control === "options")
      );
    if (!offered) {
      return false;
    }
    startOptionsEditor(this.internals, path);
    // Read through the view startOptionsEditor wrote through: it may have opened nothing.
    return this.internals.optionsEditor !== undefined;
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
      if (
        (control as HTMLInputElement).disabled ||
        control.classList.contains("property-help-toggle") ||
        control.closest("[hidden]")
      ) {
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
  /**
   * Component awaiting delete confirmation, from the footer or a Tree-tab row, and what it was
   * asked on: the form under the panel and the component it shows. Once either moves the
   * question is dropped, so its Delete never removes whatever has the id then.
   */
  private pendingDeleteId: string | undefined;
  private deleteHeld: Ticket | undefined;
  /**
   * The question Escape put over this panel's unapplied changes, while it is up: the subject it
   * asked about, the control Escape was pressed on (focus goes back there on either answer),
   * and what it was asked on. Dropped once the draft is gone or either fact moves.
   */
  private pendingDiscard: { nodeId: string; focus: FocusedControl | undefined; held: Ticket } | undefined;
  /** Whether the head's ⋯ menu is open. */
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

  public set modeActions(value: readonly BuilderInspectorAction[] | null | undefined) {
    const next = [...(value ?? [])];
    const key = (actions: readonly BuilderInspectorAction[]): string =>
      JSON.stringify(actions.map((action) => [action.id, action.label, action.deleteLabel ?? null]));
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
   * The mode's findings card (`BuilderMode.findings`): drawn at the top of
   * a root panel's Properties tab, errors then warnings. Selecting one runs its `select`, a fix
   * its `run`. Assigning the same findings (ids, words, fixes) again paints nothing, so a draft
   * keystroke elsewhere never repaints the panel. Empty on a panel used on its own.
   */
  public get modeFindings(): readonly BuilderModeFinding[] {
    return this.modeFindingsValue;
  }

  public set modeFindings(value: readonly BuilderModeFinding[] | null | undefined) {
    const next = [...(value ?? [])];
    const key = (list: readonly BuilderModeFinding[]): string =>
      JSON.stringify(
        list.map((found) => [
          found.id,
          found.severity,
          found.message,
          found.select !== undefined,
          found.fixes.map((fix) => [fix.id, fix.label])
        ])
      );
    const same = key(next) === key(this.modeFindingsValue);
    // The runs are taken whatever the words: they close over the journey they were made for.
    this.modeFindingsValue = next;
    if (!same && this.subjectValue === "root") {
      this.paint();
    }
  }

  /** What the mode lets the root panel choose at once; see {@link modeChoices}. */
  private modeChoicesValue: readonly BuilderModeChoice[] = [];
  // The mode's choices, findings card and buttons as the panel draws them (inspector-mode-parts.ts).
  /**
   * A findings-card fix just pressed (WCAG 2.4.3): the card repaints without the finding it
   * fixed, the pressed button goes with the old markup, and focus would fall to the page. Once it
   * has, it goes to the same finding's button while that finding stands (a fix that is still
   * running), else to the finding now in its place, else to the panel's tab. Dropped once placed,
   * once the author moves focus elsewhere, or after {@link FINDING_FOCUS_LIFE_MS}.
   */
  private findingFixFocus: { id: string; fixId: string; index: number; until: number } | undefined;

  /**
   * The mode's root choices (`BuilderMode.rootChoices`): drawn under the
   * findings card on a root panel's Properties tab, each a select that commits on change, not on
   * Apply. Assigning the same choices (ids, words, values) again paints nothing.
   */
  public get modeChoices(): readonly BuilderModeChoice[] {
    return this.modeChoicesValue;
  }

  public set modeChoices(value: readonly BuilderModeChoice[] | null | undefined) {
    const next = [...(value ?? [])];
    const key = (list: readonly BuilderModeChoice[]): string =>
      JSON.stringify(
        list.map((choice) => [choice.id, choice.label, choice.description ?? null, choice.choices, choice.value()])
      );
    const same = key(next) === key(this.modeChoicesValue);
    this.modeChoicesValue = next;
    if (!same && this.subjectValue === "root") {
      this.paint();
    }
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
  private inspectorFeaturesValue = {
    json: true,
    translations: true,
    advancedFields: true,
    headerFooter: true,
    pdf: true,
    print: true,
    logic: true
  };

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

  public set managedSettings(value: readonly string[] | null | undefined) {
    const next = [...(value ?? [])];
    if (
      next.length === this.managedSettingsValue.length &&
      next.every((path, i) => path === this.managedSettingsValue[i])
    ) {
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
  /**
   * The text in the panel's filter box. From two letters it searches every tab, and the body
   * shows what it finds in place of the open tab (see {@link findState}). Cleared when the
   * panel's subject changes, and when the JSON view opens.
   */
  private propertyFilter = "";
  /** The subject the filter's text was typed for: another one clears it. */
  private filterSubject: { controller: BuilderController | undefined; id: string | undefined } | undefined;
  /**
   * Whether the author opened (or closed) the line over the rows found only by help, and the words
   * searched for when they did: another search starts the line as its own results would.
   */
  private findMoreOpen: { words: string; open: boolean } | undefined;
  /** Whether the body as last drawn shows what the filter finds rather than a tab: the top block is then drawn whatever the tab. */
  private findShownValue = false;
  /**
   * Whether "Show set only" is on: the body lists what the subject has set, on every tab, in
   * place of the open tab. It stays on from one subject to the next; the JSON view turns it off.
   */
  private setOnlyValue = false;
  /**
   * The rows "Show set only" has listed since it was turned on for this subject, by `kind:key`: a
   * row whose value is cleared stays in the list, under the author's cursor, until they leave the
   * view (turn it off, or select something else).
   */
  private setOnlyListed = new Set<string>();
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
  /**
   * The controller the working copies above were made against. A node id alone does not tell
   * one tree from the next: every PDF layout's root is `document`, every populated form's
   * `template`, so a panel pointed at another layout would carry the last one's
   * half-written rule over — shown as this layout's, written into it on the next keystroke,
   * and a JSON box that did not parse holding its Save back.
   */
  private workingController: BuilderController | undefined;
  // The JSON view and its viewer (inspector-json.ts).
  /**
   * The JSON view's editor while one is on screen, with the node it shows. Every paint
   * replaces the panel's markup, so the editor is lifted out before a paint and put back in
   * the new markup after it (see {@link mountJsonViewer}) — the same editor, so the caret, the
   * undo and the scroll offset stay while the same node stays in view.
   */
  private jsonViewer: { viewer: JsonViewer; nodeId: string | undefined; host: HTMLElement } | undefined;
  /** What the JSON view's box holds; see {@link JsonWorkingState}. */
  private jsonState: JsonWorkingState | undefined;
  // The Field tab's file, value map and Pattern preset edits (inspector-field-edits.ts).
  /** Why a `file` control refused the last pick, by property path, for the node it belongs to. */
  private fileState: { nodeId: string; errors: Map<string, string> } = { nodeId: "", errors: new Map() };
  // What holds a Save back, and the footer that says so (inspector-problems.ts).
  /** Whether the footer's list of problems is open (the count opens it when there are several). */
  private problemListOpen = false;
  /** Whether the footer as last drawn showed the draft as waiting to be applied. */
  private footerDirty: boolean | undefined;
  /** Whether the footer was redrawn in place since the panel's markup was last written (see {@link render}). */
  private footerRedrawn = false;
  // The options and messages dialog (inspector-options-dialog.ts).
  /**
   * The inline-options editor while it is open: the working copy of the selected component's
   * options (see `optionsEditorHtml`). Nothing reaches the form until Apply, which commits it
   *. `opened` is the rows as the dialog opened on them, what Escape counts changes
   * against. `held` is what it was opened on (the form under the panel, the component it
   * shows): once either moves, the dialog is dropped, its rows with it.
   */
  private optionsEditor:
    (OptionsEditorView & { nodeId: string; opened: readonly OptionsEditorRow[]; held: Ticket }) | undefined;
  /**
   * The question Escape puts over the options dialog when it holds changes: how
   * many, and the control the author was on, which Keep editing gives focus back to.
   */
  private optionsDiscard: { count: number; focus: FocusedControl | undefined } | undefined;
  // The Logic tab's rules and the formula boxes, with their editors (inspector-rules.ts).
  /**
   * The formula editors over the Logic tab's boxes while they are on screen, by rule key. Every
   * paint replaces the panel's markup, so they are lifted out before a paint and put back after
   * it (see {@link mountFormulaEditors}), the way the JSON view's editor is: the same editor,
   * so the caret, the undo and the suggestions stay while the same node stays in view.
   */
  private formulaEditors = new Map<string, MountedFormulaEditor>();
  private formulaModule: FormulaEditorModule | undefined;
  /** What a formula on the subject may read, computed once per paint (see {@link formulaContext}). */
  private formulaContextMemo: { nodeId: string | undefined; context: FormulaContext } | undefined;
  /**
   * The rule this panel is writing to the draft from a keystroke in its box, for the length of
   * that write: its own `change` arrives while it is set, and is refreshed in place rather than
   * painted (see {@link applyFormulaEdit} and {@link onControllerChange}).
   */
  private liveRuleWrite: { nodeId: string; key: string } | undefined;
  /** A rule written live whose plain `edit` the canvas is still owed; sent when the author leaves the box (see {@link commitFormulaEdit}). */
  private liveRulePending: { nodeId: string; key: string } | undefined;
  /** The Logic workspace's model once its chunk has landed (see {@link loadLogicModel}); the printed formula stands in until then. */
  private logicModel: LogicModelModule | undefined;
  private logicModelAsked = false;
  /** When, and for which selection, the Logic model last failed to load: no refetch per keystroke. */
  private logicModelFailed: { at: number; subject: string | undefined } | undefined;
  /** Whether the host has heard of the failure since the last success (one datum-error per burst). */
  private logicModelReported = false;

  /**
   * This inspector as the modules that hold parts of its work read and write it
   * ({@link InspectorInternals}): the inspector itself, with the private members they use open
   * to them, so every read, write and call reaches this inspector's own.
   */
  private get internals(): InspectorInternals {
    return this as unknown as InspectorInternals;
  }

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
    this.formulaContextMemo = undefined;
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
    return (
      type === undefined ||
      ruleDescriptorsFor(this.internals, type, subjectId).length > 0 ||
      waysOf(this.internals, subjectId) !== undefined
    );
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
    const hasFormat =
      subject !== undefined &&
      model.sections.some((section) => section.fields.some((field) => field.propertyPath === PATTERN_PRESET_PATH));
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
          (field) =>
            (advancedFields || field.propertyPath !== DATA_KEY_PROPERTY) && (headerFooter || field.control !== "chrome")
        )
      }))
    };
  }

  /** How the ID row is drawn for `id` (`BuilderController.idRow`): the component id is an advanced field, not drawn without that feature. */
  private idRowFor(controller: BuilderController | undefined, id: string | undefined): BuilderIdRow | undefined {
    return this.inspectorFeaturesValue.advancedFields
      ? controller?.idRow(id)
      : { ...controller?.idRow(id), mode: "hidden" };
  }

  /** Where `id`'s answer is saved, for the Saves to row: only on the form's own tree, in the properties panel, with the advanced fields. */
  private dataPathFor(controller: BuilderController | undefined, id: string | undefined): string | undefined {
    return this.subjectValue !== "root" &&
      controller &&
      id &&
      this.primaryValue &&
      this.inspectorFeaturesValue.advancedFields
      ? controller.dataPathOf(id)
      : undefined;
  }

  /**
   * What the inspector index is built from for this panel's subject (`buildInspectorIndex`):
   * every row the tabs draw, as a paint draws it, worded and filtered as the paint words and
   * filters it, whichever tab is open. Undefined while there is no subject.
   */
  private inspectorIndexInput(): InspectorIndexInput | undefined {
    const controller = this.ctrl;
    const id = this.subjectId();
    const node = controller?.editedNode(id);
    const shown = this.shownModel(drawnModel(controller?.inspectorModel(id)));
    if (!controller || id === undefined || !node || !shown) {
      return undefined;
    }
    const words = this.wordsFor(undefined);
    const text = (key: BuilderTextKey): string => builderText(key, undefined, words);
    const isRoot = id === controller.rootId();
    const parts = this.inspectorParts();
    // Whether a value in the draft differs from the applied one.
    const changed = (draft: unknown, applied: unknown): boolean =>
      JSON.stringify(draft ?? null) !== JSON.stringify(applied ?? null);
    const managed = new Set(this.managedSettingsValue);
    const hiddenChoices = hiddenPartChoices(node.type, parts);
    // The model as the Field and Style tabs draw it: no On paper without its part, no choice a
    // left-out part owns, and a managed setting as its label alone.
    const model: InspectorModel = {
      ...shown,
      sections: shown.sections
        .filter((section) => sectionDrawn(section, parts))
        .map((section) => ({
          ...section,
          fields: section.fields.map((field) => {
            const hidden = hiddenChoices.get(field.propertyPath);
            if (managed.has(field.propertyPath)) {
              return { ...field, description: undefined, choices: [] };
            }
            return hidden === undefined
              ? field
              : { ...field, choices: field.choices.filter((choice) => choice.value !== hidden) };
          })
        }))
    };
    const tabs = this.inspectorTabs()
      .map((tab) => tab.id)
      .filter((tab): tab is InspectorEntryTab => tab === "properties" || tab === "style" || tab === "rules");

    const about = aboutRowsOf(node, {
      idRow: this.idRowFor(controller, id),
      idEditable: !isRoot,
      isRoot,
      formTree: this.primaryValue,
      dataPath: this.dataPathFor(controller, id),
      words
    });

    // The form root's own sections after the model's, each where the paint draws it.
    const formSections: InspectorIndexSection[] = [];
    if (isRoot && this.primaryValue) {
      const identity = controller.draftIdentity();
      if (identity) {
        const applied = controller.identity();
        const identityRow = (field: "id" | "version" | "schemaVersion", label: BuilderTextKey) => ({
          key: `identity.${field}`,
          label: text(label),
          set: identity[field] !== "",
          notApplied: changed(identity[field], applied?.[field])
        });
        formSections.push({
          id: "identity",
          label: text("identity.title"),
          rows: [
            identityRow("id", "identity.formId"),
            identityRow("version", "identity.version"),
            identityRow("schemaVersion", "identity.schemaVersion")
          ]
        });
      }
      // The Formulas and Browser assistants rows are stored on the root, as its other settings are.
      const rootSetting = (path: string) => ({
        set: controller.draftProperty(id, path) !== undefined,
        notApplied: changed(controller.draftProperty(id, path), controller.getProperty(id, path))
      });
      if (parts.formulas) {
        const value = formulaErrorsOf(controller.draftProperty(controller.rootId(), "formulaErrors"));
        formSections.push({
          id: "formulas",
          label: text("settings.formulaErrors.title"),
          rows: [
            {
              key: "formulaErrors",
              label: text("settings.formulaErrors.label"),
              help: formulaErrorsHint(value, words),
              choices: FORMULA_ERRORS_CHOICES.map((choice) => text(`settings.formulaErrors.${choice}`)),
              ...rootSetting("formulaErrors")
            }
          ]
        });
      }
      const assistants = assistantsChoiceOf(controller.draftProperty(controller.rootId(), "agentTools"));
      formSections.push({
        id: "assistants",
        label: text("settings.agentTools.title"),
        rows: [
          managed.has("agentTools")
            ? { key: "agentTools", label: text("settings.agentTools.label"), ...rootSetting("agentTools") }
            : {
                key: "agentTools",
                label: text("settings.agentTools.label"),
                help: `${assistantsHint(assistants, words)} ${text("settings.agentTools.hint")}`,
                choices: ASSISTANTS_CHOICES.map((choice) => text(`settings.agentTools.${choice}`)),
                ...rootSetting("agentTools")
              }
        ]
      });
    }
    const modeSettings = isRoot
      ? this.shownModeSettings().map((group) => ({
          id: `mode-${group.mode}`,
          label: group.title,
          rows: group.rows.map((row) => {
            // A mode's row holds its value as a word: set while it has one.
            const value = controller.draftRootSetting(row);
            return {
              key: row.id,
              label: row.label,
              help: [row.description, row.note].filter((said) => said !== undefined && said !== "").join(" "),
              choices: row.choices.map((choice) => choice.label),
              set: value !== "",
              notApplied: value !== row.get()
            };
          }),
          notes: (group.readOnlyRows ?? []).map((row) => ({ key: row.id, label: row.label, help: row.note }))
        }))
      : [];

    // The Logic tab: a step's ways in place of its rules, else the rules it offers.
    const ways = tabs.includes("rules") ? waysOf(this.internals, id) : undefined;
    const rules = tabs.includes("rules")
      ? ruleDescriptorsFor(this.internals, node.type, id).map((descriptor) => ({
          key: descriptor.key,
          label: descriptor.label,
          help: descriptor.description,
          ...ruleSetState(this.internals, id, descriptor)
        }))
      : [];
    const styleOptions = tabs.includes("style")
      ? styleOptionRows({ choices: controller.styleOptions(id), active: [] }, words)
      : undefined;
    const coverage = this.translationCoverage(controller, id);

    return {
      tabs,
      model,
      styleSectionIds: STYLE_SECTION_IDS,
      about: [
        ...(about.id.mode !== "hidden" ? [{ key: "id", label: about.id.label, help: about.id.help }] : []),
        ...(about.savedAs ? [{ key: "savedAs", label: about.savedAs.label, help: about.savedAs.help }] : [])
      ],
      formSections,
      modeSettings,
      rules,
      ...(ways
        ? {
            // A way that is a rule of the step's is set; the fall-through ("Otherwise") is none.
            ways: ways.rows.map((row, index) => ({
              key: `way:${index}`,
              label: row.title,
              help: row.reads,
              set: row.open !== undefined
            }))
          }
        : {}),
      ...(styleOptions ? { styleOptions } : {}),
      ...(coverage.length > 0 ? { pointer: { label: translationPointerText(coverage, words) } } : {}),
      words,
      // What the subject stores, the draft in it, and as applied: what "Show set only" lists.
      stored: { configuration: node.configuration, applied: controller.snapshotNode(id)?.configuration }
    };
  }

  /** What each section on `tab` holds and has set, by section id, from the inspector index. */
  private sectionSummaries(
    entries: readonly InspectorEntry[],
    tab: InspectorEntryTab
  ): Map<string, InspectorSectionSummary> {
    const summaries = new Map<string, InspectorSectionSummary>();
    for (const entry of entries) {
      if (entry.tab === tab && !summaries.has(entry.sectionId)) {
        summaries.set(entry.sectionId, sectionSummary(entries, tab, entry.sectionId));
      }
    }
    return summaries;
  }

  /**
   * Puts a section's line after its name in step with what is set now, when the author folds or
   * opens it: typing writes to the draft without a paint, so the line drawn with the last paint
   * may be behind. Folded, it says what is set or held; open, it says nothing.
   */
  private refreshSectionSummary(details: HTMLDetailsElement): void {
    const heading = details.querySelector(":scope > summary");
    const id = details.dataset.inspectorSection;
    if (!heading || id === undefined) {
      return;
    }
    heading
      .querySelectorAll(":scope > [data-section-summary], :scope > [data-section-summary-full]")
      .forEach((part) => {
        part.remove();
      });
    if (details.open || (this.tab !== "properties" && this.tab !== "style")) {
      return;
    }
    const input = this.inspectorIndexInput();
    if (!input) {
      return;
    }
    heading.insertAdjacentHTML(
      "beforeend",
      sectionSummaryHtml(sectionSummary(buildInspectorIndex(input), this.tab, id), this.wordsFor(undefined))
    );
  }

  /**
   * Scrolls a section just folded to the top of the body when its heading's own place is above
   * it. A heading stuck at the top can be clicked while the rest of its section is scrolled out
   * of view; folded, the section is only its heading, back in its own place above the view, and
   * the body would keep its offset, leaving the next section's heading under the pointer.
   */
  private revealFoldedSection(details: HTMLDetailsElement): void {
    const body = details.closest<HTMLElement>(".inspector-body");
    if (!body) {
      return;
    }
    const above = details.getBoundingClientRect().top - body.getBoundingClientRect().top;
    if (above < 0) {
      body.scrollTop += above;
    }
  }

  /**
   * What the filter does on this paint: whether its box is drawn (not on a subject with fewer
   * than {@link FILTER_ROWS} rows, nor in the JSON view), and, while its text is two letters or
   * more, what it finds among every row of every tab (`searchInspector` over the subject's
   * inspector index).
   */
  private findState(): InspectorFindState {
    const input = this.tab === "json" ? undefined : this.inspectorIndexInput();
    const entries = input ? buildInspectorIndex(input) : [];
    const offered = entries.length >= FILTER_ROWS;
    const searching = offered && isInspectorQuery(this.propertyFilter);
    if (!offered || !this.setOnlyValue) {
      return {
        offered,
        found: searching ? searchInspector(entries, this.propertyFilter) : undefined,
        setOnly: undefined,
        entries
      };
    }
    // What is set, and what was while the view has been on: a row is not taken away under the cursor.
    const key = (entry: InspectorEntry): string => `${entry.kind}:${entry.key}`;
    for (const entry of entries) {
      if (entry.isSet) {
        this.setOnlyListed.add(key(entry));
      }
    }
    const listed = entries.filter((entry) => this.setOnlyListed.has(key(entry)));
    return {
      offered,
      found: searching ? searchInspector(listed, this.propertyFilter) : { byName: listed, byHelp: [] },
      setOnly: { listed: listed.length, notApplied: listed.filter((entry) => entry.notApplied).length },
      entries
    };
  }

  /**
   * The filter box, and the line under it that says what it found, with Clear. The line is one
   * `role="status"`, kept on the page while the box is, so what it says as the text changes is read
   * out; it is empty, with Clear hidden, while the filter searches nothing.
   */
  private filterHtml(find: InspectorFindState): string {
    if (!find.offered) {
      return "";
    }
    const searching = isInspectorQuery(this.propertyFilter);
    return `<div class="inspector-filter">
          <div class="inspector-find-box">
            <input type="search" data-property-filter placeholder="${esc(this.words.text("inspector.filter.placeholder"))}"
              aria-label="${esc(this.words.text("inspector.filter.label"))}" value="${esc(this.propertyFilter)}" />
            <button type="button" class="inspector-set-only" data-inspector-set-only aria-pressed="${this.setOnlyValue}">${esc(this.words.text("inspector.setOnly.toggle"))}</button>
          </div>
          <div class="inspector-find-line"${find.found ? " data-active" : ""}>
            <p class="inspector-find-count" role="status" data-inspector-find-count>${esc(this.findStatusText(find))}</p>
            <button type="button" class="link-btn" data-inspector-find-clear${searching ? "" : " hidden"}>${esc(this.words.text("common.clear"))}</button>
          </div>
        </div>`;
  }

  /** The words the filter's text searches for, as one key: the same search typed again with other spaces or case is the same. */
  private findWords(): string {
    return searchWords(this.propertyFilter).join(" ");
  }

  /**
   * What the status line under the filter says: how many rows it found, or that none matches;
   * nothing while it searches nothing. The count is of the rows drawn under it: those found by
   * name, the folded line below them counting its own; or, when none is found by name, those
   * found by choices or help, which that line then shows open.
   */
  private findStatusText(find: InspectorFindState): string {
    const found = find.found;
    if (!found) {
      return "";
    }
    // "Show set only" with no search: how many rows it lists, and how many hold a change not applied.
    const set = find.setOnly;
    if (set && !isInspectorQuery(this.propertyFilter)) {
      if (set.listed === 0) {
        return this.words.text("inspector.setOnly.none");
      }
      return set.notApplied > 0
        ? this.words.plural("inspector.setOnly.countNotApplied", set.listed, { notApplied: set.notApplied })
        : this.words.plural("inspector.setOnly.count", set.listed);
    }
    const count = found.byName.length > 0 ? found.byName.length : found.byHelp.length;
    return count > 0
      ? this.words.plural("inspector.find.count", count)
      : this.words.text("inspector.find.none", { query: this.propertyFilter.trim() });
  }

  /**
   * After a body paint, the head as the filter now has it, in place: the tab list hidden while
   * the body shows what the filter finds, and the status line and Clear.
   */
  private syncFindHead(find: InspectorFindState): void {
    this.root.querySelector<HTMLElement>(".inspector-tabs")?.toggleAttribute("hidden", find.found !== undefined);
    this.root
      .querySelector<HTMLElement>("[data-inspector-set-only]")
      ?.setAttribute("aria-pressed", String(this.setOnlyValue));
    const line = this.root.querySelector<HTMLElement>(".inspector-find-line");
    if (!line) {
      return;
    }
    line.toggleAttribute("data-active", find.found !== undefined);
    const count = line.querySelector<HTMLElement>("[data-inspector-find-count]");
    const text = this.findStatusText(find);
    if (count && count.textContent !== text) {
      count.textContent = text;
    }
    line
      .querySelector<HTMLElement>("[data-inspector-find-clear]")
      ?.toggleAttribute("hidden", !isInspectorQuery(this.propertyFilter));
  }

  /**
   * "Show set only", pressed: on, the body lists what the subject has set, on every tab, in place
   * of the open tab; off, the tab is back. Only the body is drawn again, so the button keeps focus.
   */
  private toggleSetOnly(): void {
    this.setOnlyValue = !this.setOnlyValue;
    this.setOnlyListed.clear();
    this.paintBody();
  }

  /**
   * The status line under the filter, put in step after a live write while "Show set only" lists
   * what is set: a keystroke paints nothing, but how many listed rows are changes not applied moves.
   */
  private refreshSetOnlyStatus(): void {
    if (this.findShownValue && this.setOnlyValue && !isInspectorQuery(this.propertyFilter)) {
      this.syncFindHead(this.findState());
    }
  }

  /**
   * The filter's text as the author types it: the body is drawn again, alone, so the box keeps
   * its focus, caret and composition. Text too short to search by, before and after, draws nothing.
   */
  private setFilterText(text: string): void {
    const searched = this.findShownValue && (!this.setOnlyValue || isInspectorQuery(this.propertyFilter));
    this.propertyFilter = text;
    if (!isInspectorQuery(text)) {
      this.findMoreOpen = undefined;
      if (!searched) {
        return;
      }
    }
    this.paintBody();
  }

  /** Clear (the button, or Escape in the box): the filter's text goes, and the open tab is back. */
  private clearFilter(): void {
    const box = this.root.querySelector<HTMLInputElement>("[data-property-filter]");
    if (box) {
      box.value = "";
    }
    this.setFilterText("");
  }

  /**
   * The filter's text belongs to the subject it was typed for: another component, or the Form
   * panel on another tree, clears it, so a search does not carry over to what it was not made for.
   * The same component under a new ID (its own Apply renamed it) keeps it.
   */
  private followFilterSubject(controller: BuilderController | undefined, id: string | undefined): void {
    const typedFor = this.filterSubject;
    this.filterSubject = { controller, id };
    if (!typedFor || (typedFor.controller === controller && typedFor.id === id)) {
      return;
    }
    const renamed =
      typedFor.controller === controller &&
      typedFor.id !== undefined &&
      id !== undefined &&
      controller?.editedNode(typedFor.id) === undefined;
    if (!renamed) {
      this.propertyFilter = "";
      this.findMoreOpen = undefined;
      // "Show set only" stays on, its list starting afresh with what this subject has set.
      this.setOnlyListed.clear();
    }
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
      !!controller &&
      subjectId !== undefined &&
      subjectId !== controller.rootId() &&
      hasStyleSections(drawnModel(controller.inspectorModel(subjectId)));
    const rules = this.subjectHasRules();
    // The form root's settings are not a field's: its first tab says Settings. A type may name
    // what it is instead of a field (a journey's step: Step).
    const isRoot = !!controller && subjectId !== undefined && subjectId === controller.rootId();
    const type = !isRoot && controller && subjectId !== undefined ? controller.editedNode(subjectId)?.type : undefined;
    const kind =
      type !== undefined ? controller?.componentTypes().find((entry) => entry.type === type)?.inspectorTab : undefined;
    let first: BuilderTextKey;
    if (isRoot) {
      first = "inspector.tab.settings";
    } else if (kind === "step") {
      first = "inspector.tab.step";
    } else {
      first = "inspector.tab.properties";
    }
    return INSPECTOR_TABS.filter((tab) => (tab.id !== "rules" || rules) && (tab.id !== "style" || style)).map(
      (tab) => ({
        id: tab.id,
        label: this.words.text(tab.id === "properties" ? first : tab.label)
      })
    );
  }

  /** A tab the panel may show: one of its tabs, or the JSON behind the ⋯. */
  private tabShown(tab: InspectorTab): boolean {
    return tab === "json" ? this.inspectorFeaturesValue.json : this.inspectorTabs().some((entry) => entry.id === tab);
  }

  /** The component's name as the outline shows it, for the head over the tabs. */
  private nodeLabel(node: ComponentNode, treeView: NestedTreeNodeView): string {
    return findTreeNode(treeView, node.id)?.label || node.id;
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
    this.root
      .querySelector<HTMLElement>("[data-inspector-more]")
      ?.setAttribute("aria-expanded", String(this.inspectorMenuOpen));
  }

  /** How many rules the component carries, for the Logic tab's count. */
  private ruleCount(node: ComponentNode | undefined): number {
    const rules = (node as { rules?: Record<string, unknown> } | undefined)?.rules;
    return rules ? Object.values(rules).filter((value) => value !== undefined && value !== null).length : 0;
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
    unmountJsonViewer(this.internals);
    unmountFormulaEditors(this.internals);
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
    [
      "pointerdown",
      () => {
        this.press = { dragging: false, queued: this.press?.queued ?? [] };
      }
    ],
    [
      "dragstart",
      () => {
        if (this.press) {
          this.press.dragging = true;
        }
      }
    ],
    ["pointerup", () => this.endPress()],
    // A drag cancels its pointer: it ends where it drops.
    [
      "pointercancel",
      () => {
        if (!this.press?.dragging) {
          this.endPress();
        }
      }
    ],
    ["drop", () => this.endPress()],
    ["dragend", () => this.endPress()],
    // The window losing focus mid-press (another app) may never send the release. An element's
    // blur passes the window's capture too, and is no end of anything.
    [
      "blur",
      (event) => {
        if (event.target === window) {
          this.endPress();
        }
      }
    ]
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
    if (panelProblems(this.internals, controller, nodeId, controller.inspectorModel(nodeId)).length > 0) {
      this.showProblem();
      return;
    }
    const left = this.leftBox;
    if (left && left.nodeId === nodeId) {
      restoreFocus(this.root, left.focus);
    }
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
    const dirty = JSON.stringify([
      controller.editedNode(id),
      controller.hasPendingChanges(id),
      controller.unsavedChangesPrompt()
    ]);
    const clean = JSON.stringify([
      id,
      // This panel's own component's problems — another's never repaint it (nor hold its Save).
      controller.problemsOf(id),
      riskyPatternOf(this.internals, id) ?? null,
      // What holds Apply back and the advice under Label: a keystroke that
      // makes or mends one repaints this panel, so the message under the box comes and goes.
      applyBlockersOf(this.internals, id),
      warningsOf(this.internals, id),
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
    return JSON.stringify([
      controller?.drawnByLine(id) ?? null,
      controller !== undefined && id !== undefined ? (controller.drawingOf(id)?.answers ?? null) : null
    ]);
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
      if (
        event?.live &&
        typing &&
        typing.nodeId === this.subjectId() &&
        key !== undefined &&
        this.subjectKey !== undefined &&
        keys?.clean === this.subjectKeyClean
      ) {
        // This panel's own keystroke in a plain box: only whether something is waiting to be
        // applied moved. The footer (Apply, Discard, Not applied) is refreshed in place; the
        // typed box is never replaced and nothing is painted.
        this.subjectKey = key;
        // The footer reads only the pending flag (the problems are in the key): redrawn when
        // the flag moved, not on every keystroke.
        if (!!this.ctrl?.hasPendingChanges(typing.nodeId) !== this.footerDirty) {
          refreshFooterLive(this.internals, typing.nodeId);
        }
        this.refreshSetOnlyStatus();
        return;
      }
      const live = this.liveRuleWrite;
      if (event?.live && live && live.nodeId === this.subjectId()) {
        // This panel's own keystroke in a formula box (see applyFormulaEdit): the draft now
        // holds the text. What the rule says about it and the footer are refreshed in place;
        // the box and the editor over it are not touched, and nothing is painted. The next
        // change is compared against the state this one left.
        this.subjectKey = key;
        refreshRuleLive(this.internals, live.nodeId, live.key);
        this.refreshSetOnlyStatus();
        return;
      }
    }
    this.paint();
  }

  /**
   * What the body is drawn from, read afresh from the controller: by {@link render} once per
   * paint, and by {@link paintBody}.
   */
  private bodyInputs(controller: BuilderController | undefined, committedId: string | undefined): InspectorBodyInputs {
    // The boxes the panel draws: the model without the settings the canvas's binding does not
    // draw. The complete model is what the checks read, as the agent does.
    const completeModel = controller?.inspectorModel(committedId);
    // The outline's view, built once for the title and the properties (a whole-tree build).
    let treeViewMemo: NestedTreeNodeView | undefined;
    const isRoot = !!controller && committedId === controller.rootId();
    return {
      controller,
      committedId,
      completeModel,
      model: drawnModel(completeModel),
      // The edited node — this panel's subject with its uncommitted draft applied: what Save
      // would write, and therefore what the panel must show. `selectedNode()` stays the
      // committed selection.
      node: controller?.editedNode(committedId),
      treeView: () => (treeViewMemo ??= controller?.treeView() ?? EMPTY_TREE_VIEW),
      isRoot,
      // What holds this component's Save back: the controller's reading of the draft, and what
      // this panel could not read (an expression or a rule that does not parse).
      problems:
        controller && committedId !== undefined
          ? panelProblems(this.internals, controller, committedId, completeModel)
          : [],
      // A subject offered no rules (a mode's rules are per node type) draws none.
      hasRules: this.subjectHasRules(),
      // The definition's identity rides the root's draft — but only when the host handed the
      // builder one to edit; otherwise the identity is the host's alone.
      draftIdentity: controller && isRoot && this.primaryValue ? controller.draftIdentity() : undefined
    };
  }

  /**
   * The markup inside `.inspector-body`: the open tab's content, with what a mode draws above it;
   * or, while the filter finds or "Show set only" lists (`find.found`), those rows from every tab,
   * the same block above them.
   */
  private bodyHtml(inputs: InspectorBodyInputs, find?: InspectorFindState): string {
    const { controller, committedId, model, node, treeView, isRoot, problems, hasRules, draftIdentity } = inputs;
    const found = find?.found;
    // Read by the parts above the tab (a mode's findings, choices and actions), drawn while a search is.
    this.findShownValue = found !== undefined;
    const words = this.wordsFor(undefined);
    const hints = node ? inspectorHints(node, words).map((hint) => hint.message) : undefined;
    // While searching, of the lines above the sections only one that carries a button stays: the
    // suggested format. The line naming what draws the component goes too.
    const suggested = node && found ? suggestedPatternPreset(node) : undefined;
    const shownHints =
      found && hints
        ? hints.filter((hint) => suggested !== undefined && hint === this.words.text(suggested.suggestKey))
        : hints;
    return `${findingsCardHtml(this.internals)}${choicesHtml(this.internals)}
          ${withModeActions(
            this.internals,
            this.presetSuggestionButton(
              node,
              propertiesPanelHtml(this.shownModel(model), node, {
                ...(controller && committedId !== undefined
                  ? { translationCoverage: this.translationCoverage(controller, committedId) }
                  : {}),
                openInLanguages: this.languagesWorkspaceValue,
                parts: this.inspectorParts(),
                managedSettings: this.managedSettingsValue,
                tab: this.tab,
                words: this.wordsFor(undefined),
                splitStyle: this.inspectorTabs().some((entry) => entry.id === "style"),
                treeView: treeView(),
                hiddenIds: new Set<string>(),
                problems,
                idEditable: !!controller && !isRoot,
                idRow: this.idRowFor(controller, committedId),
                isRoot,
                openHelp: this.openHelp,
                collapsedSections: this.collapsedSections,
                openedSections: this.openedSections,
                // What each section of the open tab holds and has set, which it says while folded.
                ...(find && (this.tab === "properties" || this.tab === "style")
                  ? { sectionSummaries: this.sectionSummaries(find.entries, this.tab) }
                  : {}),
                // What the tree's owner notes about the component: advisory, beside the problems;
                // then the advice under Label, read with the box and never counted.
                notes: [
                  ...(controller?.notesOf(committedId) ?? []),
                  ...(committedId !== undefined
                    ? warningsOf(this.internals, committedId).map((warning) => ({
                        target: warning.fieldId,
                        message: warning.message,
                        severity: "warning" as const
                      }))
                    : [])
                ],
                // A line above the sections when a rule calculates the answer.
                ...(shownHints ? { hints: shownHints } : {}),
                // Which adapter the canvas drew it with: the binding's, its base's, Datum's behind it.
                ...(controller?.drawnByLine(committedId) !== undefined && !found
                  ? { drawnBy: controller.drawnByLine(committedId) }
                  : {}),
                cssClassWarning: controller?.cssClassWarningOf(committedId),
                // The Style tab's options, and a search's, which finds them on any tab.
                ...((this.tab === "style" || found) && controller && node
                  ? {
                      styleOptions: {
                        choices: controller.styleOptions(committedId),
                        active: cssClassTokens((node.configuration as Record<string, unknown> | undefined)?.cssClass)
                      }
                    }
                  : {}),
                // A PDF layout's components store no answers: no Saved as line, and ID help that says so.
                formTree: this.primaryValue,
                dataPath: this.dataPathFor(controller, committedId),
                ...(committedId
                  ? {
                      expressionDrafts: this.expressions(committedId).texts,
                      expressionErrors: this.expressions(committedId).errors,
                      fileErrors: fileErrors(this.internals, committedId)
                    }
                  : {}),
                ...(committedId && controller && node && hasRules
                  ? { rules: rulesTabOptions(this.internals, controller, committedId, node.type) }
                  : {}),
                // The Field tab's own formula boxes (a `formula` control), drawn with the Rules tab's feedback.
                ...(committedId && controller && node && (this.tab !== "rules" || found)
                  ? { formulas: fieldFormulaViews(this.internals, controller, committedId) }
                  : {}),
                // What the filter finds on every tab, drawn in place of the open one.
                ...(found
                  ? {
                      find: {
                        byName: found.byName,
                        byHelp: found.byHelp,
                        tabs: this.inspectorTabs().filter(
                          (tab): tab is { id: InspectorEntryTab; label: string } =>
                            tab.id !== "json" && tab.id !== "tree"
                        ),
                        moreOpen:
                          this.findMoreOpen?.words === this.findWords()
                            ? this.findMoreOpen.open
                            : found.byName.length === 0,
                        ...(find.setOnly ? { setOnly: { searched: isInspectorQuery(this.propertyFilter) } } : {})
                      }
                    }
                  : {}),
                // The JSON view edits what the draft holds.
                ...(this.tab === "json" && committedId !== undefined && controller && node
                  ? { jsonEdit: jsonEditView(this.internals, committedId, node, isRoot) }
                  : {}),
                ...(draftIdentity
                  ? { identity: { value: draftIdentity, problems: controller?.identityProblems() ?? {} } }
                  : {}),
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
                          ? {
                              readOnlyRows: group.readOnlyRows.map((row) => ({
                                id: row.id,
                                label: row.label,
                                note: row.note,
                                open: row.open
                              }))
                            }
                          : {})
                      }))
                    }
                  : {})
              })
            )
          )}`;
  }

  protected render(): void {
    const isRootPanel = this.subjectValue === "root";
    this.paintedDrawingKey = this.drawingKey();
    const subjectKeys = this.subjectStateKeys();
    this.subjectKey = subjectKeys?.full;
    this.subjectKeyClean = subjectKeys?.clean;
    // What a formula may read is computed once per paint, over the tree as it now stands.
    this.formulaContextMemo = undefined;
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
      unmountJsonViewer(this.internals);
      unmountFormulaEditors(this.internals);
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
      unmountJsonViewer(this.internals);
      unmountFormulaEditors(this.internals);
      this.writeMarkup("");
      // Nothing selected: whatever is selected next is a change of selection, and the filter clears.
      this.followFilterSubject(controller, undefined);
      // The component the tab was chosen for was deleted: whatever is selected next is another.
      const chosenFor = this.tabSubject;
      if (
        chosenFor?.id !== undefined &&
        chosenFor.controller === controller &&
        controller?.editedNode(chosenFor.id) === undefined
      ) {
        this.tab = "properties";
        this.tabSubject = undefined;
      }
      return;
    }
    // Another component opens on the Field tab (see tabSubject). One renamed by its
    // own Save is no longer in the tree under its old id, and keeps the tab it was saved from.
    const chosenFor = this.tabSubject;
    if (
      !isRootPanel &&
      (chosenFor === undefined || chosenFor.id !== committedId || chosenFor.controller !== controller)
    ) {
      const renamed =
        chosenFor !== undefined &&
        chosenFor.id !== undefined &&
        chosenFor.controller === controller &&
        controller?.editedNode(chosenFor.id) === undefined;
      if (chosenFor !== undefined && !renamed) {
        this.tab = "properties";
      }
      this.tabSubject = { controller, id: committedId };
    }
    const inputs = this.bodyInputs(controller, committedId);
    const { completeModel, node, treeView, isRoot, problems } = inputs;
    const focusSnapshot = captureFocus(this.root);
    // A subject offered no rules (a mode's rules are per node type) has no Rules
    // tab; a panel left on it moves to Properties, as it does for a mode that keeps none.
    if (!this.tabShown(this.tab)) {
      this.tab = "properties";
    }
    this.followFilterSubject(controller, committedId);
    // The JSON view has no filter, and what was typed before it goes, "Show set only" with it: a
    // tab picked from it opens on its own rows, not on a search out of sight.
    if (this.tab === "json") {
      this.propertyFilter = "";
      this.findMoreOpen = undefined;
      this.setOnlyValue = false;
      this.setOnlyListed.clear();
    }
    const find = this.findState();

    // The controller holds a click-away while a component's edits are unsaved; the panel
    // showing that component is where the author answers it — with two panels open, each
    // draws only the prompt that names its own subject. One overlay at a time: an author who
    // clicked away has moved past the delete question, so a pending delete yields to the
    // prompt. A hold for a leave guard's edits (a mode's own editor, see `LeaveGuard`) is
    // that editor's to draw.
    const held = controller?.unsavedChangesPrompt();
    if (problems.length < 2) {
      this.problemListOpen = false;
    }
    const prompt =
      held && controller && !held.external && held.componentId === committedId && !this.promptsElsewhereValue
        ? describeUnsavedChanges(
            controller,
            held,
            localProblems(this.internals, committedId, completeModel).map((problem) => problem.message)
          )
        : undefined;
    if (prompt) {
      this.pendingDeleteId = undefined;
    }
    if (this.optionsEditor && !this.optionsEditor.held()) {
      this.optionsEditor = undefined;
      this.optionsDiscard = undefined;
    }
    const pending =
      this.pendingDeleteId && this.deleteHeld?.()
        ? describeDelete(controller, this.pendingDeleteId, this.wordsFor(undefined))
        : undefined;
    if (this.pendingDeleteId && !pending) {
      this.pendingDeleteId = undefined;
    }
    // Escape's question stands while it is about this subject's draft, on the same form, and
    // yields to the other two (a click-away's prompt, a delete) as they yield to each other.
    const asked = this.pendingDiscard;
    const discarding =
      asked &&
      !prompt &&
      !pending &&
      controller &&
      committedId !== undefined &&
      asked.nodeId === committedId &&
      asked.held() &&
      controller.hasPendingChanges(committedId)
        ? {
            componentId: committedId,
            label: findTreeNode(treeView(), committedId)?.label ?? committedId,
            ...(isRoot ? { isRoot: true } : {})
          }
        : undefined;
    if (asked && !discarding) {
      this.pendingDiscard = undefined;
    }

    // No heading on the inspector: the tabs — Properties / Rules / JSON — already say what
    // the panel is, and the word repeated above them only cost a row. No collapse control
    // either: a drawer that comes and goes with the selection needs no fold of
    // its own; the stub below stays for the narrow layout and for a host that folds it. The
    // Form panel has no tabs, so it gets a head naming what it edits, like the palette's.
    // A structural change to the options editor (a row added, removed or moved) repaints the
    // dialog; its geometry is read back first so a moved or resized window stays where it is.
    captureOptionsFrame(this.internals);

    // The ⋯ menu ends the name's row, so it is there whatever the body shows (the JSON view
    // included). It holds the JSON view alone: without the `json` feature there is no menu.
    const more = this.inspectorFeaturesValue.json
      ? `<div class="inspector-more-anchor"><button type="button" class="inspector-tab inspector-more${this.tab === "json" ? " active" : ""}" data-inspector-more aria-haspopup="menu"
            aria-expanded="${this.inspectorMenuOpen}" aria-controls="inspector-menu" aria-label="${esc(this.words.text("inspector.more"))}" data-tip="${esc(this.words.text("inspector.more"))}">${MORE_GLYPH}</button>
          <div class="menu inspector-menu" id="inspector-menu" role="menu" data-inspector-menu${this.inspectorMenuOpen ? "" : " hidden"}>
            <button type="button" class="menu-item" role="menuitem" data-inspector-tab="json">${esc(this.words.text("inspector.editJson"))}</button>
          </div></div>`
      : "";
    let head = "";
    if (isRootPanel) {
      head = `<div class="panel-head inspector-head"><h2 class="panel-title"><strong>${esc(this.settingsLabel)}</strong></h2>${more}</div>`;
    } else if (node) {
      head = `<div class="inspector-title" data-inspector-title><strong title="${esc(this.nodeLabel(node, treeView()))}">${esc(this.nodeLabel(node, treeView()))}</strong><span>${esc(this.typeLabel(node.type))}</span>${more}</div>`;
    } else if (more) {
      head = `<div class="inspector-title">${more}</div>`;
    }
    // The filter searches every tab's rows: not drawn in the JSON view, which has none, nor
    // over a subject with too few rows to need one.
    const filter = this.filterHtml(find);

    const markup = `
      ${rootStyleMarkup(this.root, "panel", `${builderTokens()}${PROPERTIES_STYLES}${OPTIONS_EDITOR_STYLES}${PANEL_TITLE_STYLES}${this.modeActionsValue.length > 0 ? INSPECTOR_MODE_ACTION_STYLES : ""}${this.modeFindingsValue.length > 0 ? MODE_FINDINGS_STYLES : ""}${this.modeChoicesValue.length > 0 ? MODE_CHOICE_STYLES : ""}`)}
      <div class="panel">
        <div class="inspector-top">
        ${head}
        ${filter}
        <div class="inspector-tabs"${find.found ? " hidden" : ""}>
          <div class="inspector-tablist" role="tablist" aria-label="${esc(this.words.text("inspector.tabs"))}">
          ${this.inspectorTabs()
            .map((tab) => {
              const count =
                tab.id === "rules"
                  ? (waysOf(this.internals, committedId)?.rows.filter((way) => way.open).length ?? this.ruleCount(node))
                  : 0;
              // The visible "Rules 2" (the space keeps the label and the badge two words, WCAG 2.5.3 Label in
              // Name; the tab is an inline-flex box, so it draws nothing) sits in order inside "Rules, 2 rules".
              const name = count > 0 ? this.words.plural("inspector.tabRules", count, { label: tab.label }) : tab.label;
              return `<button type="button" role="tab" class="inspector-tab ${this.tab === tab.id ? "active" : ""}" data-inspector-tab="${tab.id}" aria-selected="${this.tab === tab.id}"${
                name !== tab.label ? ` aria-label="${esc(name)}"` : ""
              }>${esc(tab.label)}${count > 0 ? ` <span class="inspector-tab-count" aria-hidden="true">${count}</span>` : ""}</button>`;
            })
            .join("")}
          </div>
        </div>
        </div>
        <div class="inspector-body">
          ${this.bodyHtml(inputs, find)}
        </div>
        ${footerHtml(this.internals, controller, committedId, node, isRoot, problems)}
        <div class="sr-status" role="status" aria-live="polite" data-inspector-status></div>
        ${prompt ? unsavedChangesPromptHtml(prompt, this.wordsFor(undefined)) : deleteConfirmHtml(pending, this.wordsFor(undefined))}${discardChangesPromptHtml(discarding, this.wordsFor(undefined))}
        ${this.optionsEditor ? optionsEditorHtml({ ...this.optionsEditor, words: this.wordsFor(undefined) }) + optionsDiscardHtml(this.internals) : ""}
      </div>`;
    if (markup === this.shownMarkup()) {
      // Nothing this panel draws moved. The Form panel sits on the root while an author
      // types into a field's inspector, and every one of those keystrokes reaches it.
      // A live write may have redrawn the footer in place since this markup went in
      // (refreshFooterLive): an Escape or a Discard that takes the draft back to what was
      // painted puts the footer back too, rather than leaving "Not applied" and a live Apply
      // over a box that has nothing to apply.
      if (this.footerRedrawn && committedId !== undefined) {
        refreshFooterLive(this.internals, committedId);
        this.footerRedrawn = false;
      }
      return;
    }
    this.footerRedrawn = false;
    // The markup is about to be replaced; the JSON editor living in it is lifted out first,
    // to go back into the new markup's place for it.
    const jsonLifted = liftJsonViewer(this.internals);
    // The Logic tab's formula editors the same way (the textareas under them are fresh after the write).
    const formulaLifted = liftFormulaEditors(this.internals);
    // The body is a fresh element after the write: on the same subject and tab it is put back
    // where the author had scrolled it — a choice that commits at once (Opens as)
    // repaints the panel under the control still in their hand. Before focus is put back, so
    // focusing the control scrolls nothing.
    const view = this.viewKey(committedId, find);
    const scrollTop =
      view === this.paintedView ? this.root.querySelector<HTMLElement>(".inspector-body")?.scrollTop : undefined;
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
    restoreFocus(this.root, focusSnapshot);
    placeFindingFocus(this.internals);
    mountJsonViewer(this.internals, node?.id, jsonLifted);
    mountFormulaEditors(this.internals, node?.id, formulaLifted);
    this.openPrompt();
    openOptionsEditor(this.internals);
  }

  /**
   * What the body shows, for keeping its scroll across a paint: whose rows, on which tab, or what
   * a search found them by, and whether only what is set. A new search starts at the top, as
   * another tab does.
   */
  private viewKey(committedId: string | undefined, find: InspectorFindState): string {
    return JSON.stringify([
      committedId ?? null,
      this.tab,
      find.found ? this.propertyFilter.trim() : null,
      find.setOnly !== undefined
    ]);
  }

  /**
   * Draws `.inspector-body` again and nothing else: the head, the tabs, the filter box and the
   * footer are left as they are, so a box outside the body (the filter) keeps its focus, caret
   * and any composition under way. The body gets what a full paint gives it: the JSON and
   * formula editors lifted out and put back, tree indents, its scroll, focus on a control inside
   * it, a findings fix's focus. The head follows in place: the tab list hidden while the body
   * shows what the filter finds, and the status line under the filter. The panel's remembered
   * markup no longer matches its DOM, so the next full paint writes the whole panel. Nothing is
   * drawn while the panel shows no body (folded to its stub, or nothing to inspect).
   */
  protected paintBody(): void {
    const body = this.root.querySelector<HTMLElement>(".inspector-body");
    if (!body) {
      return;
    }
    const committedId = this.subjectId();
    // What a formula may read is computed once per paint, as in a full paint.
    this.formulaContextMemo = undefined;
    const inputs = this.bodyInputs(this.ctrl, committedId);
    const find = this.findState();
    const markup = this.bodyHtml(inputs, find);
    // Focus is put back only when it was in the body; a box outside it is never touched.
    const focusSnapshot = body.contains(this.root.activeElement) ? captureFocus(this.root) : undefined;
    const jsonLifted = liftJsonViewer(this.internals);
    const formulaLifted = liftFormulaEditors(this.internals);
    const view = this.viewKey(committedId, find);
    const scrollTop = view === this.paintedView ? body.scrollTop : undefined;
    this.paintedView = view;
    body.innerHTML = markup;
    this.syncFindHead(find);
    this.forgetMarkup();
    applyTreeIndents(body);
    // The body element is kept, so a changed subject or tab is put at the top, where a full paint starts it.
    body.scrollTop = scrollTop ?? 0;
    restoreFocus(this.root, focusSnapshot);
    placeFindingFocus(this.internals);
    mountJsonViewer(this.internals, inputs.node?.id, jsonLifted);
    mountFormulaEditors(this.internals, inputs.node?.id, formulaLifted);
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
    showBuilderModal(dialog);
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
    } else if (this.pendingDiscard) {
      this.answerDiscard(false);
    }
  }

  /**
   * Escape with changes not applied: the panel asks before it throws them away (see
   * `discardChangesPromptHtml`), and remembers the control the key was pressed on, with its
   * caret, to give focus back to on either answer.
   */
  private askDiscard(nodeId: string): void {
    this.pendingDiscard = {
      nodeId,
      focus: captureFocus(this.root),
      held: hold(
        formLoad(() => this.ctrl),
        () => this.subjectId()
      )
    };
    this.paint();
  }

  /**
   * Answers Escape's question: Discard throws the draft away, as the footer's Discard does;
   * Keep editing leaves it as it was, a problem in it or not. Either way the question goes and
   * focus goes back to the control Escape was pressed on. A modal dialog taken off the page by
   * the repaint leaves focus nowhere, so it is put back here, after the repaint.
   */
  private answerDiscard(discard: boolean): void {
    const asked = this.pendingDiscard;
    this.pendingDiscard = undefined;
    if (discard && asked && this.ctrl && this.subjectId() === asked.nodeId) {
      // What goes with the draft on the footer's Discard goes with it here.
      this.rulesState = emptyRulesState("");
      this.jsonState = undefined;
      this.expressionState = emptyExpressionState("");
      this.ctrl.discardDraft(asked.nodeId);
    }
    this.paint();
    if (discard) {
      syncBoxesToPainted(this.root);
    }
    restoreFocus(this.root, asked?.focus);
    // A control with no key to be found by (a button), or one the discard took away (a rule the
    // draft had turned on): the panel's first tab, else its first control.
    const active = this.root.activeElement;
    if (!active || active.closest("dialog")) {
      const tab = this.root.querySelector<HTMLElement>('.inspector-tablist [role="tab"]');
      if (tab) {
        tab.focus();
      } else {
        this.focusFirstField();
      }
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
    const problems =
      nodeId !== undefined ? panelProblems(this.internals, this.ctrl, nodeId, this.ctrl.inspectorModel(nodeId)) : [];
    const first = problems[0];
    if (first) {
      const words = this.wordsFor(undefined);
      this.goToProblem(
        first.target,
        this.words.text("panel.notSaved", {
          count: problemCountText(problems.length, words),
          problem: problemText(first, words)
        })
      );
      return;
    }
    this.ctrl.commitDraft(this.subjectId());
  }

  /**
   * Takes the author to a problem: its tab, its section opened, the filter cleared if what it
   * found does not show the box, the box scrolled into view and focused — so the message under it
   * is read with it — and what happened said once more in the live region.
   */
  private goToProblem(target: string, announcement?: string): void {
    const controller = this.ctrl;
    const nodeId = this.subjectId();
    if (!controller || nodeId === undefined) {
      return;
    }
    this.problemListOpen = false;
    const rule = target.startsWith("rules:") ? target.slice("rules:".length) : undefined;
    let tab: InspectorTab = "properties";
    if (target === "json") {
      tab = "json";
    } else if (rule !== undefined) {
      tab = "rules";
    }
    const model = controller.inspectorModel(nodeId);
    // A box on the Style tab is found there.
    const onStyle =
      rule === undefined &&
      model?.sections.some(
        (section) => STYLE_SECTION_IDS.has(section.id) && section.fields.some((field) => field.propertyPath === target)
      ) === true;
    const shownTab: InspectorTab =
      onStyle && this.inspectorTabs().some((entry) => entry.id === "style") ? "style" : tab;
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
    let element = problemElement(this.internals, target);
    if (this.findShownValue && (!element || element.closest("[hidden]"))) {
      // What the filter found does not show the box (or keeps it under the folded help line):
      // the filter goes, and the box is found on its tab, or among what is set.
      this.propertyFilter = "";
      this.findMoreOpen = undefined;
      this.paint();
      element = problemElement(this.internals, target);
    }
    if (this.setOnlyValue && this.findShownValue && !element) {
      // Not among what is set either (the ID, which is never listed): "Show set only" goes too.
      this.setOnlyValue = false;
      this.setOnlyListed.clear();
      this.paint();
      element = problemElement(this.internals, target);
    }
    if (element) {
      // A paint writes nothing when its markup is what it last wrote, so a section (or a rule) the
      // author folded by its heading since then is still folded: opened here, around the box.
      for (
        let folded = element.closest<HTMLDetailsElement>("details:not([open])");
        folded;
        folded = folded.parentElement?.closest<HTMLDetailsElement>("details:not([open])") ?? null
      ) {
        folded.open = true;
      }
      (element as Partial<HTMLElement>).scrollIntoView?.({ block: "center" });
      // The JSON view's caret goes where the text goes wrong.
      const offset = target === "json" ? jsonProblem(this.internals, nodeId)?.offset : undefined;
      const formulaEditor = rule !== undefined ? this.formulaEditors.get(rule) : undefined;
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
      const problem = panelProblems(this.internals, controller, nodeId, model).find((entry) => entry.target === target);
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
    const problems = panelProblems(this.internals, controller, nodeId, controller.inspectorModel(nodeId));
    const problem = problems.find((entry) => entry.target === target) ?? problems[0];
    if (problem) {
      this.goToProblem(problem.target, problemText(problem, this.wordsFor(undefined)));
    }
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
    controller.setDraftProperty(
      rootId,
      "formulaErrors",
      choice === DEFAULT_FORMULA_ERRORS && committed === undefined ? undefined : choice
    );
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
    this.refreshSetOnlyStatus();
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

    // The filter draws the body alone, so the box keeps its focus, caret and composition through
    // every keystroke.
    this.root.addEventListener("input", (event) => {
      const target = event.target as Partial<HTMLElement> | null;
      if (target?.dataset?.propertyFilter === undefined) {
        return;
      }
      this.setFilterText((target as HTMLInputElement).value);
    });

    // The options editor: typing edits its working copy in place; choosing a file imports one;
    // dragging its title bar moves it.
    this.root.addEventListener("input", (event) => {
      const target = event.target as Element;
      if (this.optionsEditor && target instanceof HTMLInputElement) {
        handleOptionsInput(this.internals, target);
      }
    });
    // A list pasted into an option's key or label box, or into the add row, is one option per
    // non-empty line; a single line pastes as text does.
    this.root.addEventListener("paste", (event) => {
      const target = event.target;
      const editor = this.optionsEditor;
      if (!editor || editor.kind === "messages" || this.optionsDiscard || !(target instanceof HTMLInputElement)) {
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
      pasteOptionList(this.internals, lines, inAddRow ? undefined : Number(row));
    });
    this.root.addEventListener("change", (event) => {
      const target = event.target as Element;
      // A mode's root choice commits as it is made: the mode reports it, and the panel repaints.
      if (target instanceof HTMLSelectElement && target.dataset.modeChoice !== undefined) {
        this.modeChoicesValue.find((choice) => choice.id === target.dataset.modeChoice)?.choose(target.value);
        return;
      }
      if (this.optionsEditor && target instanceof HTMLInputElement && target.dataset.optionsFile !== undefined) {
        importOptions(this.internals, target.files);
        // Reset so choosing the same file again still fires a change event.
        target.value = "";
      }
    });
    this.root.addEventListener("pointerdown", (event) => {
      const handle = (event.target as Partial<Element> | null)?.closest?.<HTMLElement>("[data-options-drag]");
      if (handle) {
        beginOptionsDrag(this.internals, event as PointerEvent, handle);
      }
    });

    this.root.addEventListener("click", (event) => {
      // A click a script dispatches on the shadow root itself has no element to act on.
      if (!(event.target instanceof Element)) {
        return;
      }
      const target = event.target;
      if (target.closest("[data-panel-toggle]")) {
        this.toggleCollapsed();
        return;
      }

      // The options editor is modal while it is up, so its controls are the only clicks
      // that can arrive; the row that opens it is the one click that can arrive before.
      if (handleOptionsClick(this.internals, target)) {
        return;
      }
      // The pointer line under a component's texts: the shell opens the
      // Languages workspace on this component, through the leave guard. The event is the one the
      // workspace raises for the other way round; the shell tells them apart by where it came from.
      if (target.closest("[data-open-in-languages]")) {
        const componentId = this.subjectId();
        if (componentId !== undefined) {
          this.dispatchEvent(
            new CustomEvent<{ componentId: string }>("builder-languages-goto", {
              detail: { componentId },
              bubbles: true,
              composed: true
            })
          );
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
            detail: {
              mode: openMode.dataset.rootSettingOpen ?? "",
              ...(documentId !== undefined ? { document: documentId } : {})
            },
            bubbles: true,
            composed: true
          })
        );
        return;
      }
      const matchByOrder = target.closest<HTMLElement>("[data-value-map-order]")?.dataset.valueMapOrder;
      const orderNode = this.subjectId();
      if (matchByOrder !== undefined && orderNode) {
        applyValueMapOrder(this.internals, orderNode, matchByOrder);
        return;
      }
      // "Suggest: validate as email": the preset goes into the draft, as the Format box would.
      const presetApply = target.closest<HTMLElement>("[data-preset-apply]")?.dataset.presetApply;
      if (presetApply !== undefined && orderNode) {
        applyPatternPreset(this.internals, orderNode, presetApply);
        return;
      }
      const removeStale = target.closest<HTMLElement>("[data-value-map-stale]")?.dataset.valueMapStale;
      if (removeStale !== undefined && orderNode) {
        applyValueMapStale(this.internals, orderNode, removeStale);
        return;
      }
      const editOptions = target.closest<HTMLElement>("[data-options-edit]")?.dataset.optionsEdit;
      if (editOptions) {
        startOptionsEditor(this.internals, editOptions);
        return;
      }
      const editMessages = target.closest<HTMLElement>("[data-messages-edit]")?.dataset.messagesEdit;
      if (editMessages) {
        startMessagesEditor(this.internals, editMessages);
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
        fileErrors(this.internals, clearNode).delete(clearFile);
        this.ctrl?.setDraftProperty(clearNode, clearFile, undefined);
        return;
      }
      // "Show set only": the body lists what is set, or the open tab again; focus stays on the button.
      if (target.closest("[data-inspector-set-only]")) {
        this.toggleSetOnly();
        return;
      }
      // The filter's Clear: the text goes, the open tab is back, and focus stays in the box.
      if (target.closest("[data-inspector-find-clear]")) {
        this.clearFilter();
        this.root.querySelector<HTMLInputElement>("[data-property-filter]")?.focus();
        return;
      }
      // The line over what a search found only by choices or help opens and closes it in place.
      const more = target.closest<HTMLButtonElement>("[data-inspector-found-more]");
      if (more) {
        const open = more.getAttribute("aria-expanded") !== "true";
        more.setAttribute("aria-expanded", String(open));
        this.root.querySelector<HTMLElement>("#inspector-found-more")?.toggleAttribute("hidden", !open);
        this.findMoreOpen = { words: this.findWords(), open };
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
      const answer = unsavedAnswerOf(target);
      if (answer) {
        if (answer === "discard") {
          // Working rule state is derived from the draft, so it goes with it (as on Cancel), and
          // so does the text typed in an expression box.
          this.rulesState = emptyRulesState("");
          this.expressionState = emptyExpressionState("");
        }
        this.ctrl?.answerUnsavedChangesPrompt(answer);
        if (answer === "stay") {
          // Keeping on editing a draft Save could not take goes to what held it back; any other
          // goes back to the box the author left.
          this.keepEditing();
        }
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
      if (target.closest("[data-confirm-cancel]")) {
        this.pendingDeleteId = undefined;
        this.paint();
        return;
      }
      // Then Escape's question about the draft.
      if (target.closest("[data-discard-keep]")) {
        this.answerDiscard(false);
        return;
      }
      if (target.closest("[data-discard-confirm]")) {
        this.answerDiscard(true);
        return;
      }

      // The head's ⋯ opens its menu; a click anywhere else in the panel closes it.
      if (target.closest("[data-inspector-more]")) {
        this.toggleInspectorMenu();
        return;
      }
      const menuWasOpen = this.inspectorMenuOpen;
      this.inspectorMenuOpen = false;
      const tab = target.closest<HTMLElement>("[data-inspector-tab]")?.dataset.inspectorTab as InspectorTab | undefined;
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
      if (target.closest("[data-inspector-problems]")) {
        const controller = this.ctrl;
        const nodeId = this.subjectId();
        const problems =
          controller && nodeId !== undefined
            ? panelProblems(this.internals, controller, nodeId, controller.inspectorModel(nodeId))
            : [];
        if (problems.length === 1) {
          this.showProblem(problems[0]!.target);
        } else if (problems.length > 1) {
          this.problemListOpen = !this.problemListOpen;
          this.paint();
          this.root
            .querySelector<HTMLElement>(this.problemListOpen ? "[data-problem-go]" : "[data-inspector-problems]")
            ?.focus();
        }
        return;
      }
      const problemTarget = target.closest<HTMLElement>("[data-problem-go]")?.dataset.problemGo;
      if (problemTarget !== undefined) {
        this.showProblem(problemTarget);
        return;
      }

      if (target.closest("[data-inspector-save]")) {
        this.saveDraft();
        return;
      }
      if (target.closest("[data-inspector-cancel]")) {
        // Working rule state is derived from the draft, so it goes with it — and the JSON
        // view's text and the expression boxes' text, which may hold what never reached the draft.
        this.rulesState = emptyRulesState("");
        this.jsonState = undefined;
        this.expressionState = emptyExpressionState("");
        this.ctrl?.discardDraft(this.subjectId());
        this.paint();
        syncBoxesToPainted(this.root);
        return;
      }
      if (target.closest("[data-inspector-delete]")) {
        this.pendingDeleteId = this.subjectId();
        this.deleteHeld = hold(
          formLoad(() => this.ctrl),
          () => this.subjectId()
        );
        this.paint();
        return;
      }
      // A mode's button in the about card ("Take it off this step"): the shell's run,
      // which goes through the unsaved-edits guard of what this panel edits.
      const modeAction = target.closest<HTMLElement>("[data-inspector-mode-action]")?.dataset.inspectorModeAction;
      if (modeAction !== undefined) {
        this.modeActionsValue.find((action) => action.id === modeAction)?.run();
        return;
      }
      // The mode's findings card: a fix runs, a finding selects what it is about on the mode's canvas.
      const fixButton = target.closest<HTMLElement>("[data-finding-fix]");
      if (fixButton) {
        const index = this.modeFindingsValue.findIndex((found) => found.id === fixButton.dataset.findingFix);
        const fix = this.modeFindingsValue[index]?.fixes.find((entry) => entry.id === fixButton.dataset.fixId);
        if (fix) {
          this.findingFixFocus = {
            id: fixButton.dataset.findingFix ?? "",
            fixId: fixButton.dataset.fixId ?? "",
            index,
            until: Date.now() + FINDING_FOCUS_LIFE_MS
          };
          fix.run();
          // A fix that repainted the card as it ran: focus has fallen already.
          placeFindingFocus(this.internals);
        }
        return;
      }
      const selectButton = target.closest<HTMLElement>("[data-finding-select]");
      if (selectButton) {
        this.modeFindingsValue.find((found) => found.id === selectButton.dataset.findingSelect)?.select?.();
        return;
      }

      const nodeId = this.subjectId();

      // A step's Go to rule opens in the Logic editor; New rule makes one there.
      // The rules and ways are drawn on the Logic tab, and among what a search finds on any tab.
      const rulesDrawn = this.tab === "rules" || this.findShownValue;
      const way = target.closest<HTMLElement>("[data-rule-way]")?.dataset.ruleWay;
      if (rulesDrawn && way !== undefined) {
        const ways = waysOf(this.internals, nodeId);
        if (way === "new") {
          ways?.newRule?.run();
        } else {
          ways?.rows[Number(way)]?.open?.();
        }
        return;
      }

      if (
        nodeId &&
        (rulesDrawn
          ? handleRulesClick(this.internals, target, nodeId)
          : handleFormulaFeedbackClick(this.internals, target, nodeId))
      ) {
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
        const inspectorSection = target.dataset.inspectorSection;
        if (inspectorSection !== undefined) {
          if (target.open) {
            this.collapsedSections.delete(inspectorSection);
            this.openedSections.add(inspectorSection);
          } else {
            this.collapsedSections.add(inspectorSection);
            this.openedSections.delete(inspectorSection);
          }
          this.refreshSectionSummary(target);
          if (!target.open) {
            this.revealFoldedSection(target);
          }
          return;
        }
        const ruleSection = target.dataset.ruleSection;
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
        applyPatternPreset(this.internals, nodeId, input.value);
        return;
      }
      if (control === "file") {
        void applyFileEdit(this.internals, nodeId, path, input);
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
      let value: boolean | number | string | undefined;
      if (control === "checkbox") {
        value = input.checked;
      } else if (control === "number") {
        value = numberBoxValue(input.value);
      } else {
        value = input.value;
      }
      if (
        control === "checkbox" ||
        (control === "select" && this.ctrl?.inspectorModel(nodeId)?.shapeDependsOn?.includes(path))
      ) {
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
      const styleOption = target.dataset.styleOption;
      const styleGroupClear = target.dataset.styleGroupClear;
      if (styleOption !== undefined || styleGroupClear !== undefined) {
        if (eventType === "change" && nodeId !== undefined && this.ctrl) {
          const controller = this.ctrl;
          if (styleOption !== undefined) {
            this.writeStyleLive(nodeId, (meta) =>
              controller.setStyleClass(nodeId, styleOption, (target as HTMLInputElement).checked, meta)
            );
          } else if (styleGroupClear !== undefined && (target as HTMLInputElement).checked) {
            this.writeStyleLive(nodeId, (meta) => controller.clearStyleGroup(nodeId, styleGroupClear, meta));
          }
        }
        return;
      }
      // Identity boxes edit FormDefinition.id / version / schemaVersion through the root's
      // draft: streamed per keystroke, committed on Save.
      const identityField = target.dataset.identityField;
      if (identityField !== undefined) {
        if (eventType === "input") {
          this.setIdentityField(identityField, (target as HTMLInputElement).value);
        }
        return;
      }
      // The Formulas section's policy: a property of the form root, drafted with the others.
      if (target.dataset.formulaErrors !== undefined) {
        if (eventType === "change" && this.ctrl) {
          this.setFormulaErrors((target as HTMLSelectElement).value);
        }
        return;
      }
      // The Browser assistants section's select: a property of the form root, drafted with the others.
      if (target.dataset.agentTools !== undefined) {
        if (eventType === "change" && this.ctrl) {
          this.setAgentTools((target as HTMLSelectElement).value);
        }
        return;
      }
      // Another mode's row on the form's settings: drafted on the root, like the identity.
      const rootSetting = target.dataset.rootSetting;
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
      if (target.dataset.jsonEdit !== undefined) {
        if (eventType === "input" && nodeId !== undefined) {
          applyJsonEdit(this.internals, nodeId, (target as HTMLTextAreaElement).value);
        }
        return;
      }
      const valueMapRow = target.dataset.valueMapRow;
      if (valueMapRow !== undefined) {
        if (eventType === "change" && nodeId) {
          applyValueMapEdit(
            this.internals,
            nodeId,
            target.dataset.valueMapProp ?? "values",
            valueMapRow,
            (target as HTMLSelectElement).value
          );
        }
        return;
      }
      const fileChoice = target.dataset.fileChoice;
      if (fileChoice !== undefined) {
        if (eventType === "change" && nodeId) {
          applyFileChoice(this.internals, nodeId, fileChoice, target as HTMLSelectElement);
        }
        return;
      }
      if (nodeId && target.dataset.rule !== undefined) {
        const isSelect = target instanceof HTMLSelectElement;
        // Same rule as above: a select commits on `change`, everything else streams on `input`.
        if (eventType === (isSelect ? "change" : "input")) {
          handleRulesEdit(this.internals, target, nodeId);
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
      const key = target?.dataset.rule;
      const nodeId = this.subjectId();
      // Where Keep editing goes back to: a box of the body, not a dialog's.
      const left =
        target &&
        nodeId !== undefined &&
        target.matches("input, select, textarea") &&
        target.closest(".inspector-body") &&
        !target.closest("dialog")
          ? focusOf(target)
          : undefined;
      if (left && nodeId !== undefined) {
        this.leftBox = { nodeId, focus: left };
      }
      // Left by a press: the canvas catches up once the press is over (see pressListeners).
      if (key && target.dataset.ruleFormula !== undefined && nodeId !== undefined) {
        this.afterPress(() => commitFormulaEdit(this.internals, nodeId, key));
      }
      if (this.liveBoxPending && target?.dataset.prop !== undefined) {
        this.afterPress(() => this.commitBoxEdit());
      }
    });

    // Enter applies, Escape asks to discard — the panel is a form, and reaching for the mouse to
    // commit a one-word label edit is the kind of friction that makes an editor tiring to use.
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
      if (
        keyEvent.target instanceof HTMLTextAreaElement ||
        (keyEvent.target as Partial<HTMLElement> | null)?.closest?.(".json-editor")
      ) {
        return;
      }
      // The Logic tab's formula editor is such a box for Escape too, which closes its suggestions
      // there. (Its Enter is left as it was: a one-line formula's Enter applies.)
      if (keyEvent.key === "Escape" && (keyEvent.target as Partial<HTMLElement> | null)?.closest?.(".formula-editor")) {
        return;
      }
      // While the options editor is up, Enter in its add row adds the option, Escape closes
      // it, and nothing reaches the panel's own Save/Cancel shortcuts behind it.
      if (this.optionsEditor) {
        const inAddRow = (keyEvent.target as Partial<HTMLElement> | null)?.dataset?.optionsNew !== undefined;
        if (keyEvent.key === "Enter" && inAddRow && !this.optionsDiscard) {
          keyEvent.preventDefault();
          addOptionRow(this.internals);
        } else if (keyEvent.key === "Escape") {
          // With changes, Escape asks before it discards them; over that question, it keeps editing.
          keyEvent.preventDefault();
          escapeActiveDialog(this.internals);
        }
        return;
      }
      // While a prompt is up, Enter belongs to whichever of its buttons has focus and Escape
      // dismisses it; the shortcuts below would otherwise save or discard behind the
      // prompt's back, leaving it asking about a draft that no longer exists.
      if (this.ctrl?.unsavedChangesPrompt() || this.pendingDeleteId || this.pendingDiscard) {
        if (keyEvent.key === "Escape") {
          keyEvent.preventDefault();
          this.dismissPrompt();
        }
        return;
      }
      // The filter box finds settings; it neither applies nor discards. Enter there does nothing,
      // and Escape clears the text typed (taking the key only when there was text to clear).
      const filterBox = keyEvent.target as Partial<HTMLInputElement> | null;
      if (filterBox?.dataset?.propertyFilter !== undefined) {
        if (keyEvent.key === "Escape" && filterBox.value) {
          keyEvent.preventDefault();
          this.clearFilter();
        }
        return;
      }
      // Enter on a button is that button's press, which the browser makes of the key; applying
      // the draft instead would lose the press.
      if (keyEvent.key === "Enter" && keyEvent.target instanceof HTMLButtonElement) {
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
      const inLabel =
        keyEvent.key === "Enter" && (keyEvent.target as Partial<HTMLElement> | null)?.dataset?.prop === "label";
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
      } else if (keyEvent.key === "Escape" && selectListOpen(keyEvent.target)) {
        // A select's open list takes the Escape, which closes it: no question about the draft.
        // Not prevented either, which would keep the list open.
        return;
      } else if (keyEvent.key === "Escape" && !keyEvent.defaultPrevented && this.ctrl?.hasPendingChanges(subject)) {
        // Escape never throws changes away by itself: it asks. An Escape something in the panel
        // already used is left alone. Taken, always: the browser would otherwise cancel the
        // modal question in the same key press, and a phone's sheet would close under it.
        keyEvent.preventDefault();
        this.askDiscard(subject);
      }
    });
  }
}
