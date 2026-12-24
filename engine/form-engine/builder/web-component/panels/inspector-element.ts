/**
 * The inspector: the properties panel (`<datum-builder-properties>`) with its Field, Style and
 * Logic tabs and the unsaved-changes prompt. The element draws the panel, keeps its working
 * copies for the component it edits and binds its listeners. What it delegates sits beside it:
 * the formulas (inspector-rules.ts), the options dialog (inspector-options-dialog.ts), the larger
 * text editor (inspector-text-dialog.ts), the JSON view (inspector-json.ts), the problems and the
 * footer (inspector-problems.ts), a mode's parts (inspector-mode-parts.ts), the Field tab's file
 * and value map edits (inspector-field-edits.ts), focus across a repaint (inspector-focus.ts), and
 * the listeners: its keys (inspector-keys.ts), its clicks (inspector-clicks.ts) and its edits
 * (inspector-edits.ts). The Form panel extends it in a file of its own.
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
import type {
  BuilderFormSettingReadOnlyRow,
  BuilderFormSettingRow,
  BuilderInspectorAction,
  BuilderModeChoice,
  BuilderModeFinding,
  BuilderModeRules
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
  hasStyleSections,
  hiddenPartChoices,
  sectionDrawn,
  sectionSummaryHtml,
  STYLE_SECTION_IDS,
  styleOptionRows,
  problemCountText,
  problemText,
  propertiesPanelHtml,
  type InspectorTab
} from "../shared/properties-panel.js";
import { builderTokens, OPTIONS_ROW_STYLES, PROPERTIES_STYLES, INSPECTOR_STUB_STYLES } from "../shared/styles.js";
import {
  hasHelpToggle,
  type TranslationCoverageEntry,
  translationCoverageOf,
  translationPointerText
} from "../shared/inspector-fields.js";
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
import { ANY_MENU_ITEM, menuItemsOf } from "../shared/menu-keys.js";
import {
  discardAsksAbout,
  discardQuestion,
  discardStands,
  focusAfterAnswer,
  type DiscardQuestion
} from "../shared/discard-question.js";
import { showBuilderModal } from "../shared/modal-place.js";
import { findTreeNode, describeDelete, describeUnsavedChanges, type FormulaFunctionsSource } from "./panel-shared.js";
import { BuilderPanelElement, PANEL_TITLE_STYLES } from "./panel-element.js";
import { loadedDialogs, openDialog } from "./inspector-dialogs-loader.js";
import { syncOpenLarger, textEditorStands } from "./inspector-open-larger.js";
import {
  type TextEditorView,
  deleteConfirmHtml,
  discardChangesPromptHtml,
  unsavedChangesPromptHtml,
  esc,
  type OptionsEditorRow,
  type OptionsEditorView
} from "../shared/markup.js";
import {
  fieldFormulaViews,
  liftFormulaEditors,
  mountFormulaEditors,
  refreshRuleLive,
  requiredRuleView,
  ruleDescriptorsFor,
  ruleSetState,
  rulesTabOptions,
  syncRulesToPainted,
  unmountFormulaEditors,
  waysOf,
  type FormulaContext,
  type LogicModelModule,
  type MountedFormulaEditor
} from "./inspector-rules.js";
import {
  type ExpressionWorkingState,
  emptyExpressionState,
  type RulesWorkingState,
  emptyRulesState,
  type InspectorInternals
} from "./inspector-shared.js";
import { captureFocus, restoreFocus, syncBoxesToPainted, type FocusedControl } from "./inspector-focus.js";
import {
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
  MODE_FINDINGS_STYLES
} from "./inspector-mode-parts.js";
import { fileErrors } from "./inspector-field-edits.js";
import {
  applyBlockersOf,
  clashNotesOf,
  footerHtml,
  localProblems,
  onPhone,
  panelProblems,
  problemElement,
  refreshFooterLive,
  riskyPatternOf,
  subjectDeletable,
  warningsOf
} from "./inspector-problems.js";
import type { Ticket } from "../../held.js";
import { bindEdits } from "./inspector-edits.js";
import { bindClicks } from "./inspector-clicks.js";
import { bindKeys } from "./inspector-keys.js";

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

/** Every control the panel draws, to give focus to. */
const PANEL_CONTROLS = 'input:not([type="hidden"]), select, textarea, button';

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
  /** Whether a row of the subject, on any tab, has a "?": without one, showing all help shows nothing. */
  hasHelp: boolean;
}

/** What the panel shows, by name (see `sheetTitle`): a component's name, and its type's ("Text"; empty for the root panel). */
export interface InspectorSheetTitle {
  readonly name: string;
  readonly type: string;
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
  /** The phone tier is the shell's to say: on a phone Delete moves into the ⋯ menu and the footer shows only when needed. */
  static override get observedAttributes(): string[] {
    return [...BuilderPanelElement.observedAttributes, "data-phone"];
  }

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
    if (this.covered) {
      this.leaveView();
    }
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
  /**
   * Focus the first control of the open tab that can be used as it is drawn (Enter on the canvas),
   * or, with every section folded (Logic with no rule set), the first section's heading, which
   * Enter opens. Whether one took it.
   */
  public focusFirstField(): boolean {
    // The JSON view's editor stands in for the textarea it hides.
    if (this.tab === "json" && this.jsonViewer) {
      this.jsonViewer.viewer.focus();
      return true;
    }
    const body = this.root.querySelector(".inspector-body");
    const target =
      this.usableControls(body, `${PANEL_CONTROLS}, [tabindex="0"]`)[0] ?? body?.querySelector<HTMLElement>("summary");
    target?.focus();
    return target !== undefined && target !== null;
  }

  /** What `selector` finds in `body` that can be used now: not disabled, no "?" toggle, nothing the filter hides or a folded section holds. */
  private usableControls(body: Element | null, selector: string): HTMLElement[] {
    return [...(body?.querySelectorAll<HTMLElement>(selector) ?? [])].filter(
      (control) =>
        !(control as HTMLInputElement).disabled &&
        control.dataset.helpToggle === undefined &&
        !control.closest("[hidden], details:not([open])")
    );
  }

  /**
   * Opens the options editor for `path` on `componentId` when that is what this panel inspects
   * (the canvas's "No options yet"), as the row's Edit options button does. The editor is a lazy
   * chunk, so the first open waits for it: resolves to whether it opened, once it has or has not.
   */
  public editOptions(componentId: string, path: string = INLINE_OPTIONS_PROPERTY): Promise<boolean> {
    if (this.subjectId() !== componentId || this.optionsEditor || this.textEditor) {
      return Promise.resolve(false);
    }
    const offered = this.ctrl
      ?.inspectorModel(componentId)
      ?.sections.some((section) =>
        section.fields.some((field) => field.propertyPath === path && field.control === "options")
      );
    if (!offered) {
      return Promise.resolve(false);
    }
    // Read through the view startOptionsEditor writes through: it may open nothing.
    return openDialog(this.internals, (dialogs) => dialogs.startOptionsEditor(this.internals, path));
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
    const next = this.usableControls(body, PANEL_CONTROLS).find(
      (control) => label.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING
    );
    (next ?? label).focus();
  }

  /** Whether the Rules tab is offered; see {@link showRulesTab}. */
  private showRulesTabValue = true;
  /** What the panel edits; see {@link subject}. */
  protected subjectValue: InspectorSubject = "selection";
  /** What the root panel's heading says it is editing; see {@link settingsLabel}. */
  private settingsLabelValue: string | undefined;
  /** What the panel shows, by name; see {@link sheetTitle}. */
  private sheetTitleValue: InspectorSheetTitle | undefined;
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
   * The question Escape put over this panel's unapplied changes, while it is up (see
   * `DiscardQuestion`). Dropped once the draft is gone or what it was asked on moves.
   */
  private pendingDiscard: DiscardQuestion<FocusedControl> | undefined;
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
    // It says who draws the prompt: with none up, there is nothing to draw differently.
    if (this.ctrl?.unsavedChangesPrompt()) {
      this.paint();
    }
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
      // Closed in place too: the paint writes nothing when its markup is what it last wrote.
      this.inspectorMenuOpen = false;
      this.syncInspectorMenu();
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

  /** Properties whose "?" description the author expanded one at a time, by property path. */
  private openHelp = new Set<string>();
  /** "Show all help": every row's help is open, but for those closed by their own "?" since ({@link closedHelp}). */
  private allHelp = false;
  /** While {@link allHelp} is on, the rows whose help the author closed, by property path. */
  private closedHelp = new Set<string>();
  /** The value maps the author showed whole, by property path; forgotten when the panel's subject changes. */
  private openValueMaps = new Set<string>();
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
  // The options and messages dialog (inspector-options-dialog.ts, in the dialogs' lazy chunk).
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
   * The larger editor of one of the selected component's texts while it is open: the text as typed
   * so far, and as it `opened`, which Cancel and Escape read for a change. Nothing reaches the draft
   * until Done. `held` is what it was opened on, as the options dialog's is; `place` is the box's
   * caret and scroll, kept across a repaint.
   */
  private textEditor:
    | (TextEditorView & {
        nodeId: string;
        opened: string;
        held: Ticket;
        place?: { start: number; end: number; scrollTop: number };
      })
    | undefined;
  /**
   * The question Escape puts over the options dialog, or the larger text editor, when it holds
   * changes: how many, and the control the author was on, which Keep editing gives focus back to.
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
  /** The subject's inspector model, composed once per paint (see {@link modelOf}). */
  private paintModel:
    { controller: BuilderController; id: string | undefined; model: InspectorModel | undefined } | undefined;
  /** Whether a paint is under way, so {@link paintModel} may be kept for the rest of it. */
  private keepPaintModel = false;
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

  /** The words options: the builder's own locale and catalog when the host set them, else English. */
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
   * The controller's inspector model of `id`. A paint reads it for the tabs, the body, the index
   * and the Field tab's formulas, so it is composed once per paint and kept until the paint
   * ends; outside a paint, and in a paint that another paint broke into (a write under it), it
   * is composed afresh every time.
   */
  private modelOf(id: string | undefined): InspectorModel | undefined {
    const controller = this.ctrl;
    if (!controller) {
      return undefined;
    }
    const kept = this.paintModel;
    if (kept && kept.controller === controller && kept.id === id) {
      return kept.model;
    }
    const model = controller.inspectorModel(id);
    if (this.keepPaintModel) {
      this.paintModel = { controller, id, model };
    }
    return model;
  }

  /** Runs `paint` with {@link modelOf} kept for its length. */
  private keepingModel(paint: () => void): void {
    this.paintModel = undefined;
    this.keepPaintModel = true;
    try {
      paint();
    } finally {
      this.keepPaintModel = false;
      this.paintModel = undefined;
    }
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
    const shown = this.shownModel(drawnModel(this.modelOf(id)));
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
    const hasHelp =
      input !== undefined &&
      (input.about.length > 0 || input.model?.sections.some((section) => section.fields.some(hasHelpToggle)) === true);
    const searching = offered && isInspectorQuery(this.propertyFilter);
    if (!offered || !this.setOnlyValue) {
      return {
        offered,
        found: searching ? searchInspector(entries, this.propertyFilter) : undefined,
        setOnly: undefined,
        entries,
        hasHelp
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
      entries,
      hasHelp
    };
  }

  /**
   * The filter box, and the line under it that says what it found, with Clear. The line is one
   * `role="status"`, kept on the page while the box is, so what it says as the text changes is read
   * out; it is empty, with Clear hidden, while the filter searches nothing.
   */
  private filterHtml(find: InspectorFindState, more = ""): string {
    if (!find.offered) {
      return "";
    }
    const searching = isInspectorQuery(this.propertyFilter);
    return `<div class="inspector-filter">
          <div class="inspector-find-box">
            <input type="search" data-property-filter placeholder="${esc(this.words.text("inspector.filter.placeholder"))}"
              aria-label="${esc(this.words.text("inspector.filter.label"))}" value="${esc(this.propertyFilter)}" />
            <button type="button" class="inspector-set-only" data-inspector-set-only aria-pressed="${this.setOnlyValue}">${esc(this.words.text("inspector.setOnly.toggle"))}</button>${more}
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
   * The same component under a new ID (its own Apply renamed it) keeps it. The ⋯ menu acts on the
   * subject it was opened for, so any change of subject closes it.
   */
  private followFilterSubject(controller: BuilderController | undefined, id: string | undefined): void {
    const typedFor = this.filterSubject;
    this.filterSubject = { controller, id };
    if (!typedFor || (typedFor.controller === controller && typedFor.id === id)) {
      return;
    }
    this.inspectorMenuOpen = false;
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
      // A long value map shows its first rows again.
      this.openValueMaps.clear();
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
   * What the panel shows, by name: the component's name as the outline gives it and its type's,
   * as the head over the tabs draws them (the root panel: its heading). A phone's shell draws it
   * in the settings sheet's handle row, which names the sheet, so the head there leaves it out.
   * `undefined` while there is nothing to show. A change raises `builder-sheet-title`: a paint's,
   * and on a phone a rename typed in a box (no paint) too; on a computer that waits for the next paint.
   */
  public get sheetTitle(): InspectorSheetTitle | undefined {
    return this.sheetTitleValue;
  }

  private noteSheetTitle(title: InspectorSheetTitle | undefined): void {
    const was = this.sheetTitleValue;
    if (was?.name === title?.name && was?.type === title?.type) {
      return;
    }
    this.sheetTitleValue = title;
    this.dispatchEvent(new CustomEvent("builder-sheet-title", { bubbles: true, composed: true }));
  }

  /** The title of the component `id` as it now stands, drafts included: for a rename typed with no paint. */
  private sheetTitleOf(id: string): InspectorSheetTitle | undefined {
    const node = this.ctrl?.editedNode(id);
    return node && this.ctrl
      ? { name: this.nodeLabel(node, this.ctrl.treeView()), type: this.typeLabel(node.type) }
      : undefined;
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
      hasStyleSections(drawnModel(this.modelOf(subjectId)));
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

  /** The ⋯ menu's items, of any kind, that a key can land on. */
  private inspectorMenuItems(): HTMLElement[] {
    return menuItemsOf(this.root.querySelector("[data-inspector-menu]"), ANY_MENU_ITEM);
  }

  /** Opens the ⋯ menu, focus on its first item (or its last), or closes it. */
  private toggleInspectorMenu(focus: "first" | "last" = "first"): void {
    this.inspectorMenuOpen = !this.inspectorMenuOpen;
    this.syncInspectorMenu();
    if (this.inspectorMenuOpen) {
      this.inspectorMenuItems()
        .at(focus === "first" ? 0 : -1)
        ?.focus();
    }
  }

  private syncInspectorMenu(): void {
    this.root.querySelector<HTMLElement>("[data-inspector-menu]")?.toggleAttribute("hidden", !this.inspectorMenuOpen);
    this.root
      .querySelector<HTMLElement>("[data-inspector-more]")
      ?.setAttribute("aria-expanded", String(this.inspectorMenuOpen));
  }

  /**
   * The ⋯ with its menu, which is drawn while it has an item: the JSON view with the `json` feature,
   * Show all help, and on a phone, last and after a separator, the subject's Delete (`deletable`),
   * which leaves the footer there.
   */
  private moreMenuHtml(find: InspectorFindState, deletable: boolean): string {
    const items = [
      ...(this.inspectorFeaturesValue.json
        ? [
            `<button type="button" class="menu-item" role="menuitem" data-inspector-tab="json">${esc(this.words.text("inspector.editJson"))}</button>`
          ]
        : []),
      ...(find.offered && find.hasHelp
        ? [
            `<button type="button" class="menu-item" role="menuitemcheckbox" aria-checked="${this.allHelp}" data-inspector-all-help>${esc(this.words.text("inspector.allHelp.toggle"))}</button>`
          ]
        : [])
    ];
    if (deletable && onPhone(this.internals)) {
      // The one press here that takes something away: apart from the rest, by a separator when there is a rest.
      if (items.length > 0) {
        items.push(`<div class="inspector-menu-sep" role="separator"></div>`);
      }
      items.push(
        `<button type="button" class="menu-item danger" role="menuitem" data-inspector-delete>${esc(this.words.text("common.delete"))}</button>`
      );
    }
    if (items.length === 0) {
      return "";
    }
    return `<div class="inspector-more-anchor"><button type="button" class="inspector-tab inspector-more${this.tab === "json" ? " active" : ""}" data-inspector-more aria-haspopup="menu"
            aria-expanded="${this.inspectorMenuOpen}" aria-controls="inspector-menu" aria-label="${esc(this.words.text("inspector.more"))}" data-tip="${esc(this.words.text("inspector.more"))}">${MORE_GLYPH}</button>
          <div class="menu inspector-menu" id="inspector-menu" role="menu" data-inspector-menu${this.inspectorMenuOpen ? "" : " hidden"}>
            ${items.join("\n            ")}
          </div></div>`;
  }

  // --- help --------------------------------------------------------------------

  /** Whether a row's help is open: its own "?" decides, over "Show all help". */
  private helpIsOpen(path: string): boolean {
    return this.allHelp ? !this.closedHelp.has(path) : this.openHelp.has(path);
  }

  /** Keeps what a row's "?" did to its help for the next paint. */
  private noteHelp(path: string, open: boolean): void {
    // With all help on, what is kept is what was closed; else what was opened.
    const kept = this.allHelp ? this.closedHelp : this.openHelp;
    if (open === this.allHelp) {
      kept.delete(path);
    } else {
      kept.add(path);
    }
  }

  /**
   * "Show all help" on or off, from its item in the ⋯ menu or from Hide. Either way the rows opened
   * or closed one at a time are forgotten: on, every row's help is open; off, every one is closed.
   * The row at the top of the view stays there, and focus goes to the ⋯, as the menu closes and the
   * line Hide was on goes (on a subject with no ⋯, to the open tab).
   */
  private setAllHelp(on: boolean): void {
    this.allHelp = on;
    this.openHelp.clear();
    this.closedHelp.clear();
    this.inspectorMenuOpen = false;
    this.syncInspectorMenu();
    const keepPlace = this.keepBodyPlace();
    this.paint();
    keepPlace();
    (
      this.root.querySelector<HTMLElement>("[data-inspector-more]") ??
      this.root.querySelector<HTMLElement>('[data-inspector-tab][aria-selected="true"]')
    )?.focus();
    const status = this.root.querySelector<HTMLElement>("[data-inspector-status]");
    if (status) {
      status.textContent = on ? this.words.text("inspector.allHelp.on") : "";
    }
  }

  /**
   * Takes note of the first row in view in a body that is scrolled; the function it returns, called
   * after a paint of the same rows at other heights, scrolls that row back to where it was.
   */
  private keepBodyPlace(): () => void {
    const rows = (): HTMLElement[] => [
      ...this.root.querySelectorAll<HTMLElement>(".inspector-body :is(.property-row, .rule)")
    ];
    const body = this.root.querySelector<HTMLElement>(".inspector-body");
    if (!body || body.scrollTop === 0) {
      return () => undefined;
    }
    const top = body.getBoundingClientRect().top;
    const before = rows();
    const at = before.findIndex((row) => row.getBoundingClientRect().bottom > top);
    const offset = before[at]?.getBoundingClientRect().top;
    return () => {
      const row = rows()[at];
      const painted = this.root.querySelector<HTMLElement>(".inspector-body");
      if (row && painted && offset !== undefined) {
        painted.scrollTop += row.getBoundingClientRect().top - offset;
      }
    };
  }

  /** The line at the top of the body while "Show all help" is on, with Hide: the way out without the menu. */
  private allHelpLineHtml(find: InspectorFindState | undefined): string {
    return this.allHelp && find?.hasHelp
      ? `<div class="inspector-all-help"><p id="inspector-all-help">${esc(this.words.text("inspector.allHelp.on"))}</p>
          <button type="button" class="link-btn" data-inspector-all-help-hide aria-describedby="inspector-all-help">${esc(this.words.text("inspector.allHelp.hide"))}</button></div>`
      : "";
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
      (event) => {
        this.press = { dragging: false, queued: this.press?.queued ?? [] };
        // A press inside the panel closes the ⋯ menu by its click, once the item pressed has run.
        if (this.inspectorMenuOpen && !event.composedPath().includes(this)) {
          this.inspectorMenuOpen = false;
          this.syncInspectorMenu();
        }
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
      // A clash of two settings: the note under their boxes comes and goes as one is typed.
      clashNotesOf(this.internals, id),
      controller.cssClassWarningOf(id),
      // The head names the component in the language the form is shown in.
      controller.currentLocale(),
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
    if (this.covered) {
      // Reading how it is drawn would have the canvas draw what it missed: read by the paint to come.
      this.owePaint();
      return;
    }
    if (this.drawingKey() !== this.paintedDrawingKey) {
      this.paint();
    }
  }

  /**
   * The Form panel edits the root whatever is selected, so a selection repaints it only when it
   * took something the panel draws with it: a click-away held behind the root's draft, whose
   * prompt is in {@link subjectStateKeys}. The inspector's subject is the selection itself.
   */
  protected override onSelectionChange(): void {
    if (this.subjectValue === "root") {
      const key = this.subjectStateKeys()?.full;
      if (key !== undefined && key === this.subjectKey) {
        return;
      }
    }
    this.paint();
  }

  protected override onControllerChange(reason: BuilderChangeReason, event?: BuilderChangeEvent): void {
    // A `select` change follows every selection, which this panel has painted already, and
    // comes alone when a click-away is held or a prompt answered: the prompt is in the key, so
    // only a change to what this panel draws repaints it.
    if (reason === "edit" || reason === "select") {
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
        // A phone's handle row names the component: a rename typed in Label shows there as it is typed.
        if (onPhone(this.internals)) {
          this.noteSheetTitle(this.sheetTitleOf(typing.nodeId));
        }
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
      if (this.covered) {
        // No paint follows to note it, and the next change is compared with this one all the same.
        this.subjectKey = key;
        this.subjectKeyClean = keys?.clean;
      }
    }
    this.paint();
  }

  /**
   * A subject left while the panel is covered is left all the same: what the panel keeps for one
   * subject (the filter's text, the scroll, the working copies of its rules and expressions, a
   * question about it) goes as a paint of the next one takes it, though the paint to come may be
   * of the subject drawn last.
   */
  protected override passedOver(): void {
    this.dropMovedDialogs();
    const id = this.subjectId();
    if (this.collapsed || (this.filterSubject?.controller === this.ctrl && this.filterSubject?.id === id)) {
      return;
    }
    this.followFilterSubject(this.ctrl, id);
    this.pendingDeleteId = undefined;
    this.pendingDiscard = undefined;
    if (id !== undefined) {
      this.expressions(id);
      if (this.subjectHasRules()) {
        this.rules(id);
      }
    }
    this.leaveView();
  }

  /** Another view stood here since the last paint, undrawn: the next one is drawn from its top, though it is of the view drawn last. */
  private leaveView(): void {
    this.paintedView = undefined;
    this.forgetMarkup();
  }

  /**
   * Closes what the panel has up over the page (an options, messages or larger text editor, the
   * delete question, Escape's) as the panel leaves the screen: a modal dialog in a panel that is
   * not drawn leaves the page inert with nothing to answer. An unsaved-changes prompt is the
   * controller's: what takes the panel's place draws it, and so does the panel's next paint.
   */
  public override closeDialogs(): void {
    this.optionsEditor = undefined;
    this.textEditor = undefined;
    this.optionsDiscard = undefined;
    this.pendingDeleteId = undefined;
    this.pendingDiscard = undefined;
    super.closeDialogs();
  }

  /** Drops a dialog that no longer stands on what it was opened on, its text with it. */
  private dropMovedDialogs(): void {
    if (this.optionsEditor && !this.optionsEditor.held()) {
      this.optionsEditor = undefined;
      this.optionsDiscard = undefined;
    }
    if (this.textEditor && !textEditorStands(this.internals)) {
      this.textEditor = undefined;
      this.optionsDiscard = undefined;
    }
  }

  /**
   * What the body is drawn from, read afresh from the controller: by {@link render} once per
   * paint, and by {@link paintBody}.
   */
  private bodyInputs(controller: BuilderController | undefined, committedId: string | undefined): InspectorBodyInputs {
    // The boxes the panel draws: the model without the settings the canvas's binding does not
    // draw. The complete model is what the checks read, as the agent does.
    const completeModel = this.modelOf(committedId);
    // The outline's view, built once for the head's name and Escape's question (a whole-tree build).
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
   * The markup inside `.inspector-body`: the open tab's content, with what a mode draws above it and,
   * over both, the line saying all help is on;
   * or, while the filter finds or "Show set only" lists (`find.found`), those rows from every tab,
   * the same block above them.
   */
  private bodyHtml(inputs: InspectorBodyInputs, find?: InspectorFindState): string {
    const { controller, committedId, model, node, isRoot, problems, hasRules, draftIdentity } = inputs;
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
    // The Logic tab's rules are built only when the tab or a search draws them. Their working
    // state follows the subject on every paint all the same: a visit to another component drops
    // the choices and open rules left on this one.
    let rules: ReturnType<typeof rulesTabOptions> | undefined;
    if (committedId && controller && node && hasRules) {
      if (this.tab === "rules" || found) {
        rules = rulesTabOptions(this.internals, controller, committedId, node.type);
      } else {
        this.rules(committedId);
      }
    }
    return `${this.allHelpLineHtml(find)}${findingsCardHtml(this.internals)}${choicesHtml(this.internals)}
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
                problems,
                idEditable: !!controller && !isRoot,
                idRow: this.idRowFor(controller, committedId),
                isRoot,
                openHelp: { has: (path) => this.helpIsOpen(path) },
                openLarger: true,
                openValueMaps: this.openValueMaps,
                collapsedSections: this.collapsedSections,
                openedSections: this.openedSections,
                // What each section of the open tab holds and has set, which it says while folded.
                ...(find && (this.tab === "properties" || this.tab === "style")
                  ? { sectionSummaries: this.sectionSummaries(find.entries, this.tab) }
                  : {}),
                // What the tree's owner notes about the component: advisory, beside the problems;
                // then the advice under Label, read with the box and never counted; then the notes
                // where two settings clash, in the quiet look of advice (a rule's own are drawn under
                // the rule, with the Logic tab's notes).
                notes: [
                  ...(controller?.notesOf(committedId) ?? []),
                  ...(committedId !== undefined
                    ? warningsOf(this.internals, committedId).map((warning) => ({
                        target: warning.fieldId,
                        message: warning.message,
                        severity: "warning" as const
                      }))
                    : []),
                  ...(committedId !== undefined
                    ? clashNotesOf(this.internals, committedId)
                        .filter((note) => !note.fieldId.startsWith("rules:"))
                        .map((note) => ({ target: note.fieldId, message: note.message, severity: "info" as const }))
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
                ...(rules ? { rules } : {}),
                // The line under Required while its "Required when" rule is on, with the way to the rule.
                ...(committedId && controller && node && hasRules
                  ? { requiredRule: requiredRuleView(this.internals, controller, committedId) }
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
                          (tab): tab is { id: InspectorEntryTab; label: string } => tab.id !== "json"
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
    this.keepingModel(() => this.draw());
  }

  private draw(): void {
    const isRootPanel = this.subjectValue === "root";
    this.paintedDrawingKey = this.drawingKey();
    const subjectKeys = this.subjectStateKeys();
    this.subjectKey = subjectKeys?.full;
    this.subjectKeyClean = subjectKeys?.clean;
    // What a formula may read is computed once per paint, over the tree as it now stands.
    this.formulaContextMemo = undefined;
    // Before the paints that draw no dialog (nothing selected, the panel folded): one that no longer
    // stands on what it was opened on goes there too, or selecting its component again would bring it back.
    this.dropMovedDialogs();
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
      this.noteSheetTitle(undefined);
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
      controller &&
      committedId !== undefined &&
      discardStands(asked, controller, committedId, !!(prompt || pending))
        ? {
            componentId: committedId,
            label: findTreeNode(treeView(), committedId)?.label ?? committedId,
            ...(isRoot ? { isRoot: true } : {})
          }
        : undefined;
    if (asked && !discarding) {
      this.pendingDiscard = undefined;
    }

    // A structural change to the options editor (a row added, removed or moved) repaints the
    // dialog; its geometry is read back first so a moved or resized window stays where it is.
    // The dialogs are a lazy chunk (inspector-dialogs-loader.ts): until it is in, none is up, and
    // their rules join the root's once it is.
    const dialogs = loadedDialogs();
    dialogs?.captureOptionsFrame(this.internals);

    // The ⋯ menu ends the name's row, so it is there whatever the body shows (the JSON view
    // included).
    const more = this.moreMenuHtml(find, subjectDeletable(this.internals, controller, node, isRoot));
    if (!more) {
      this.inspectorMenuOpen = false;
    }
    // Before the markup is compared with what is shown: a paint that draws the same markup (a
    // Discard back to it, an Undo) may still bring back a name the handle row took while typing.
    const title =
      node && !isRootPanel ? { name: this.nodeLabel(node, treeView()), type: this.typeLabel(node.type) } : undefined;
    this.noteSheetTitle(isRootPanel ? { name: this.settingsLabel, type: "" } : title);
    // The head names what the panel edits: the component's name and type with the ⋯ at the end, or
    // on the Form panel the form's settings. On a phone the settings sheet's handle row names the
    // component (the shell draws it from sheetTitle), so the head does not say it again: the ⋯ ends
    // the filter's row instead, or, with no filter drawn, keeps a row of its own.
    const nameInRow = !isRootPanel && onPhone(this.internals);
    // The filter searches every tab's rows: not drawn in the JSON view, which has none, nor
    // over a subject with too few rows to need one.
    const filter = this.filterHtml(find, nameInRow ? more : "");
    let head = "";
    if (isRootPanel) {
      head = `<div class="panel-head inspector-head"><h2 class="panel-title"><strong>${esc(this.settingsLabel)}</strong></h2>${more}</div>`;
    } else if (title && !nameInRow) {
      head = `<div class="inspector-title" data-inspector-title><strong title="${esc(title.name)}">${esc(title.name)}</strong><span>${esc(title.type)}</span>${more}</div>`;
    } else if (more && !(nameInRow && filter)) {
      head = `<div class="inspector-title">${more}</div>`;
    }

    // One Tab stop: the open tab, or the first while the JSON view, no tab of the list, is open.
    const tabs = this.inspectorTabs();
    const tabStop = (tabs.find((tab) => tab.id === this.tab) ?? tabs[0])?.id;

    const markup = `
      ${rootStyleMarkup(this.root, "panel", `${builderTokens()}${PROPERTIES_STYLES}${OPTIONS_ROW_STYLES}${dialogs?.OPTIONS_EDITOR_STYLES ?? ""}${PANEL_TITLE_STYLES}${this.modeActionsValue.length > 0 ? INSPECTOR_MODE_ACTION_STYLES : ""}${this.modeFindingsValue.length > 0 ? MODE_FINDINGS_STYLES : ""}${this.modeChoicesValue.length > 0 ? MODE_CHOICE_STYLES : ""}`)}
      <div class="panel">
        <div class="inspector-top">
        ${head}
        ${filter}
        <div class="inspector-tabs"${find.found ? " hidden" : ""}>
          <div class="inspector-tablist" role="tablist" aria-label="${esc(this.words.text("inspector.tabs"))}">
          ${tabs
            .map((tab) => {
              const count =
                tab.id === "rules"
                  ? (waysOf(this.internals, committedId)?.rows.filter((way) => way.open).length ?? this.ruleCount(node))
                  : 0;
              // The visible "Rules 2" (the space keeps the label and the badge two words, WCAG 2.5.3 Label in
              // Name; the tab is an inline-flex box, so it draws nothing) sits in order inside "Rules, 2 rules".
              const name = count > 0 ? this.words.plural("inspector.tabRules", count, { label: tab.label }) : tab.label;
              return `<button type="button" role="tab" class="inspector-tab ${this.tab === tab.id ? "active" : ""}" data-inspector-tab="${tab.id}" aria-selected="${this.tab === tab.id}" tabindex="${tab.id === tabStop ? 0 : -1}"${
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
        ${dialogs && this.optionsEditor ? dialogs.optionsEditorHtml({ ...this.optionsEditor, words: this.wordsFor(undefined) }) : ""}${dialogs && this.textEditor ? dialogs.textEditorHtml(this.textEditor, this.wordsFor(undefined)) : ""}${dialogs?.optionsDiscardHtml(this.internals) ?? ""}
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
    dialogs?.openOptionsEditor(this.internals);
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
    this.keepingModel(() => this.drawBody());
  }

  private drawBody(): void {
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

  /**
   * Cancel on the delete question: it goes, and focus goes back to Delete, or to the ⋯ whose menu
   * holds it (a phone). The dialog had focus, so the repaint has no control to put it back on.
   */
  private keepComponent(): void {
    this.pendingDeleteId = undefined;
    this.paint();
    const pressed = this.root.querySelector<HTMLElement>("[data-inspector-delete]");
    (pressed?.closest("[hidden]") ? this.root.querySelector<HTMLElement>("[data-inspector-more]") : pressed)?.focus();
  }

  /** Closes whichever prompt is up without acting on it: Escape, or a browser close request. */
  private dismissPrompt(): void {
    if (this.ctrl?.unsavedChangesPrompt()) {
      this.ctrl.answerUnsavedChangesPrompt("stay");
      // Escape is Keep editing: back to the box, not to nowhere.
      this.keepEditing();
    } else if (this.pendingDeleteId) {
      this.keepComponent();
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
    this.pendingDiscard = discardQuestion(
      nodeId,
      captureFocus(this.root),
      () => this.ctrl,
      () => this.subjectId()
    );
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
    if (discard && asked && discardAsksAbout(asked, this.subjectId())) {
      // As the footer's Discard does.
      this.discardSubjectDraft(asked.subjectId);
    } else {
      this.paint();
    }
    restoreFocus(this.root, asked?.focus);
    // A control with no key to be found by (a button), or one the discard took away (a rule the
    // draft had turned on): the panel's first tab, else its first control.
    focusAfterAnswer(this.root, () => this.focusFirstField());
  }

  /**
   * Throws the subject's draft away, for the footer's Discard and Escape's alike, and the working
   * copies made from it with it. A paint whose markup is the markup already on the page writes
   * nothing, so what was typed live (a box, a formula box) is put back to what the paint wrote.
   */
  private discardSubjectDraft(nodeId: string | undefined): void {
    this.forgetWorkingCopies();
    this.ctrl?.discardDraft(nodeId);
    this.paint();
    syncBoxesToPainted(this.root);
    syncRulesToPainted(this.internals);
  }

  /**
   * Drops what the tabs keep made from the draft, which goes with it: the Logic tab's rule state,
   * and the JSON view's and the expression boxes' text, which may hold what never reached the draft.
   */
  private forgetWorkingCopies(): void {
    this.rulesState = emptyRulesState("");
    this.jsonState = undefined;
    this.expressionState = emptyExpressionState("");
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
   * Opens a rule of the component this panel edits where it is edited, as a problem's link does:
   * the Logic tab (or the filter's results, where they show it), the rule open and its box in focus.
   */
  private goToRule(key: string): void {
    this.goToProblem(`rules:${key}`);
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
      hint.textContent = formulaErrorsHint(choice, this.wordsFor(undefined));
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
      syncOpenLarger(this.root);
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
    // No two of these listen for the same event, so their order here does not matter.
    bindEdits(this.internals);
    bindClicks(this.internals);
    bindKeys(this.internals);
  }
}
