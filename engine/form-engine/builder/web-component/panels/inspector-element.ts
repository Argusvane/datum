/**
 * The inspector: the properties panel (`<datum-builder-properties>`) with its Field, Style and
 * Logic tabs, the JSON view, the options and messages editors and the unsaved-changes prompt,
 * and the module-level helpers only it reads. The Form panel extends it in a file of its own.
 */
import { BuilderController, type BuilderChangeEvent, type BuilderChangeReason } from "../../controller/builder-controller.js";
import { BuilderWords, builderText, type BuilderTextCatalog, type BuilderTextKey, type BuilderTextOptions } from "../../logic/builder-texts.js";
import { kernelRegexRisky } from "../../../core/expressions/compile.js";
import { resolveLocalizedText } from "../../../core/localization/localized-text.js";
import { supportedLocaleCodes } from "../../../core/localization/supported-locales.js";
import {
  INLINE_OPTIONS_PROPERTY,
  MAX_IMPORTED_OPTIONS,
  MAX_IMPORTED_OPTIONS_BYTES,
  parseInlineOptions,
  type InlineOption
} from "../../../core/schema/inline-options.js";
import { base64ToBytes, matchesAccept, readAcceptTokens, type Base64FileAttachment } from "../../../core/schema/file-upload.js";
import { readIccColorSpace } from "../../../core/schema/pdf-layout.js";
import { embeddedBytesProblem, type DefinitionBudget } from "../../definition-budget.js";
import { encodeBase64 } from "../../../render/core/file-storage.js";
import { rootStyleMarkup } from "../../../render/web-component/root-styles.js";
import type { NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import {
  applicableRuleDescriptors,
  buildRuleEditorState,
  composeRuleSource,
  parseExpressionJson,
  ruleRunControl,
  withRule,
  RULE_DESCRIPTOR_BY_KEY,
  type RuleDescriptor,
  type RuleEditorMode,
  type RuleKey
} from "../../property-editor/rules-model.js";
import type { Expression, RuleSource, RunScope } from "../../../core/expressions/expression.js";
import type { FormulaFunctionSignature } from "../../../core/expressions/formula-types.js";
import type { BuilderFormSettingReadOnlyRow, BuilderFormSettingRow, BuilderInspectorAction, BuilderModeChoice, BuilderModeFinding, BuilderModeRules, BuilderModeWays, BuilderOpenModeDetail } from "../builder-modes.js";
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
  type InspectorField,
  type InspectorModel,
  type InspectorNotice
} from "../../property-editor/inspector-model.js";
import { ruleExpression as ruleExpressionOf, ruleRun, ruleText } from "../../property-editor/rule-source.js";
import { cssClassTokens } from "../../property-editor/css-classes.js";
import { formulaFieldsOf, type FormulaField } from "../../formula/formula-fields.js";
import { formulaEditorState, type FormulaEditorState } from "../../formula/formula-textarea.js";
import { loadFormulaEditor, type FormulaEditorModule } from "../../formula/formula-editor-loader.js";
import type { CodeMirrorFormulaEditor } from "../../formula/formula-editor.js";
import { FORMULA_SNIPPETS, feelName, formulaFunctionRows, formulaSignatures, pluginSnippets, type FormulaFunctionRow } from "../../formula/feel-functions.js";
import { printFormulaTokens } from "../../formula/feel-print.js";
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
  optionsRowHasText,
  OPTIONS_EDITOR_STYLES,
  type TranslationCoverageEntry,
  translationCoverageOf,
  type OptionsEditorFrame,
  type OptionsEditorRow,
  type OptionsEditorSuggestionGroup,
  type OptionsEditorView,
  inspectorFooterHtml,
  problemCountText,
  problemText,
  propertiesPanelHtml,
  ruleBoxDescription,
  ruleFeedbackHtml,
  esc,
  type FormulaFieldView,
  type InspectorNoteView,
  type RuleHtmlOptions,
  type RuleReadsToken,
  type RuleView,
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
import { applyDialogFrame, beginDialogDrag, captureDialogFrame, openDialogModally } from "../dialog-frame.js";
import { isEvaluableExpression } from "../../../core/expressions/condition-shape.js";
import { kernelFoldHoldsOwnAnswer } from "../../../core/state/submittable-fold.js";
import { DATA_KEY_PROPERTY, holdsData } from "../../../core/tree/data-scope.js";
import { extractDependencies } from "../../../rules/dependencies/dependency-extractor.js";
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
 * Why a "Required when" on `node` would never be enforced, or `undefined` where the
 * fold reads it. The fold reads the rule only on a component that holds an answer of its own —
 * none of the engine's groups, grids and static blocks (`kernelFoldHoldsOwnAnswer`), and none
 * of a plugin's display components, which the kernel cannot tell from a field except by the
 * `required` capability their definitions leave out (`typeOffersRequired`) — and outside a
 * repeating section, whose rows neither side folds one by one. On any other node the rule is
 * never read, so the tab says so rather than "checked in the browser and by the server".
 */
function requiredWhenGap(controller: BuilderController, node: ComponentNode, nodeId: string, words?: BuilderTextOptions): string | undefined {
  if (!kernelFoldHoldsOwnAnswer(node) || !controller.typeOffersRequired(node.type)) {
    return builderText("gap.noAnswer", undefined, words);
  }
  if (insideRepeatingSection(controller.snapshot(), nodeId)) {
    return builderText("gap.repeating", undefined, words);
  }
  return undefined;
}

/** Whether the component `id` sits under a repeating section (an ancestor with a `collection`), as the fold's `kernelFoldInSection` reads it. */
function insideRepeatingSection(root: ComponentNode, id: string): boolean {
  const walk = (node: ComponentNode, ancestorsHaveCollection: boolean): boolean | undefined => {
    const childrenInSection = ancestorsHaveCollection || node.collection !== undefined;
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        if (child.id === id) {
          return childrenInSection;
        }
        const found = walk(child, childrenInSection);
        if (found !== undefined) {
          return found;
        }
      }
    }
    return undefined;
  };
  return walk(root, false) === true;
}

/** How long a failed Logic model load is left alone before a rule draw asks again, unless another selection is opened. */
const LOGIC_MODEL_RETRY_MS = 30_000;

/**
 * Addresses the focused control across a panel repaint (see `captureFocus`). Every property
 * and rule edit repaints the whole panel, which would otherwise drop focus after a single
 * character and make a text box impossible to type into.
 */
interface FocusedControl {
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
interface RulesWorkingState {
  nodeId: string;
  /** Keyed by rule: a `RuleKey`, or a builder mode's own descriptor key. */
  modes: Map<string, RuleEditorMode>;
  /** A run scope chosen while the box is empty, carried into the formula once there is one. */
  runs: Map<string, RunScope>;
  open: Set<string>;
}

/** A `formula` control's rule key is this plus its property path, so it never collides with a rule's name. */
const FIELD_FORMULA_PREFIX = "field:";

/** The formula editor over one rule's box, with the node it edits (see `mountFormulaEditors`). */
interface MountedFormulaEditor {
  editor: CodeMirrorFormulaEditor;
  host: HTMLElement;
  nodeId: string | undefined;
  key: string;
}

/** A formula editor lifted out of the markup a paint is about to replace. */
interface LiftedFormulaEditor extends MountedFormulaEditor {
  hadFocus: boolean;
}

/** What a formula on the node being edited may read and call: the editor's lists, the parser's signatures. */
interface FormulaContext {
  fields: FormulaField[];
  /** The scope prefixes a formula may read besides fields; absent: all of them (a mode's rules read none). */
  scopes?: string[];
  functions: FormulaFunctionRow[];
  signatures: FormulaFunctionSignature[];
  locale: string;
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

/** The Logic workspace's model, which words a condition as a sentence; see {@link loadLogicModel}. */
type LogicModelModule = typeof import("../../logic/logic-model.js");

let logicModelLoad: Promise<LogicModelModule> | undefined;

/**
 * The "Reads as" sentence comes from the Logic workspace's model (`logic-model.ts`), which
 * carries the rule catalog and the diagnostics: it is loaded with the workspace, not with the
 * builder (check-bundles budgets datum-builder.js without it). The inspector asks for it the
 * first time it draws a rule and words the rule as the printed formula until it lands; a
 * rejected load is forgotten so the next rule drawn asks again.
 */
function loadLogicModel(): Promise<LogicModelModule> {
  if (!logicModelLoad) {
    const next = import("../../logic/logic-model.js");
    next.catch(() => {
      if (logicModelLoad === next) {
        logicModelLoad = undefined;
      }
    });
    logicModelLoad = next;
  }
  return logicModelLoad;
}

/** The committed node `id` under `root`, walking every slot. */
function findComponentNode(root: ComponentNode, id: string): ComponentNode | undefined {
  if (root.id === id) {
    return root;
  }
  for (const slot of Object.values(root.children ?? {})) {
    for (const child of slot) {
      const found = findComponentNode(child, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

/** A token of a rule's sentence or printed formula as the "Reads as" line draws it. */
function readsToken(kind: string, text: string): RuleReadsToken {
  return { kind: kind === "field" ? "field" : kind === "value" ? "value" : "word", text };
}

/**
 * The body of a Logic rule sentence for the inspector's "Reads as" line: what follows the
 * lead's target and the word after it ("Calculate [Fee] as …", "Start [Fee] at …"). The
 * sentence's lead is its template's text before the first slot, the target, and the text
 * between the target and the body; `undefined` when the sentence has no such shape.
 */
function valueSentenceBody(sentence: ReadonlyArray<{ kind: string; text: string; componentId?: string | undefined }>, nodeId: string): typeof sentence | undefined {
  const target = sentence.findIndex((token) => token.kind === "field" && token.componentId === nodeId);
  if (target < 0) {
    return undefined;
  }
  const connective = sentence.findIndex((token, index) => index > target && token.kind === "word");
  if (connective < 0 || connective === sentence.length - 1) {
    return undefined;
  }
  return sentence.slice(connective + 1);
}

/** A component's label as the panel names it: the string it stores, "" when it is not text. */
function labelText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** A `messages` map as the panel reads it: only the entries whose text is a string, by code. */
function authoredMessages(value: unknown): Record<string, string> {
  const messages: Record<string, string> = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [code, text] of Object.entries(value)) {
      if (code.trim().length > 0 && typeof text === "string") {
        // Defined, not assigned: a code named `__proto__` is an entry, not a prototype.
        Object.defineProperty(messages, code, { value: text, enumerable: true, writable: true, configurable: true });
      }
    }
  }
  return messages;
}

/** A value as JSON with object keys sorted and `undefined` members left out: equal configurations compare equal. */
function sameConfigurationValue(left: unknown, right: unknown): boolean {
  const canonical = (value: unknown): string =>
    JSON.stringify(value ?? null, (_key, entry: unknown) =>
      typeof entry === "object" && entry !== null && !Array.isArray(entry)
        ? Object.fromEntries(
            Object.keys(entry)
              .sort()
              .filter((key) => (entry as Record<string, unknown>)[key] !== undefined)
              .map((key) => [key, (entry as Record<string, unknown>)[key]])
          )
        : entry
    );
  return canonical(left) === canonical(right);
}

/**
 * A stored key for a pasted option: its label in lower case, letters and digits
 * with `_` between them, accents dropped; `option` when nothing is left. Unique against
 * `taken`, which it joins.
 */
function optionKeyFromLabel(label: string, taken: Set<string>): string {
  const base =
    label
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40)
      .replace(/_+$/, "") || "option";
  let key = base;
  for (let n = 2; taken.has(key); n += 1) {
    key = `${base}_${n}`;
  }
  taken.add(key);
  return key;
}

/**
 * How many changes the options dialog holds since it opened: rows whose text
 * changed, plus rows added or removed (a key renamed counts once), plus a half-typed add row;
 * a list only reordered is one change.
 */
function optionsDialogChangeCount(editor: OptionsEditorView & { opened: readonly OptionsEditorRow[] }): number {
  const print = (row: OptionsEditorRow): string => JSON.stringify([row.label, row.description ?? ""]);
  const before = new Map(editor.opened.map((row) => [row.value.trim(), print(row)]));
  const after = new Map(editor.rows.map((row) => [row.value.trim(), print(row)]));
  let changed = 0;
  let added = 0;
  for (const [key, text] of after) {
    const was = before.get(key);
    if (was === undefined) {
      added += 1;
    } else if (was !== text) {
      changed += 1;
    }
  }
  const removed = [...before.keys()].filter((key) => !after.has(key)).length;
  let count = changed + Math.max(added, removed);
  if (
    count === 0 &&
    (editor.rows.length !== editor.opened.length || editor.rows.some((row, index) => row.value.trim() !== editor.opened[index]?.value.trim()))
  ) {
    count = 1;
  }
  return count + (editor.newValue.trim().length > 0 || editor.newLabel.trim().length > 0 ? 1 : 0);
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
    if (this.subjectId() !== componentId || this.optionsEditor) {
      return false;
    }
    const offered = this.ctrl?.inspectorModel(componentId)?.sections.some((section) => section.fields.some((field) => field.propertyPath === path && field.control === "options"));
    if (!offered) {
      return false;
    }
    this.startOptionsEditor(path);
    return this.optionsEditor !== undefined;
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
  /**
   * The formula editors over the Logic tab's boxes while they are on screen, by rule key. Every
   * paint replaces the panel's markup, so they are lifted out before a paint and put back after
   * it (see {@link mountFormulaEditors}), the way the JSON view's editor is: the same editor,
   * so the caret, the undo and the suggestions stay while the same node stays in view.
   */
  private formulaEditors = new Map<string, MountedFormulaEditor>();
  /** The formula editor's chunk: fetched on the first box drawn, kept once it lands, retried on request. */
  private formulaEditorLoad: "idle" | "loading" | "ready" | "failed" = "idle";
  private formulaModule: FormulaEditorModule | undefined;
  /** The plugin functions a host wired, for the editor's lists and the parser; see {@link formulaFunctions}. */
  private formulaFunctionsValue: FormulaFunctionsSource | undefined;
  /** What a formula on the subject may read, computed once per paint (see {@link formulaContext}). */
  private formulaContextMemo: { nodeId: string | undefined; context: FormulaContext } | undefined;
  /**
   * The rule this panel is writing to the draft from a keystroke in its box, for the length of
   * that write: its own `change` arrives while it is set, and is refreshed in place rather than
   * painted (see {@link applyFormulaEdit} and {@link onControllerChange}).
   */
  private liveRuleWrite: { nodeId: string; key: string } | undefined;
  /** The subject whose plain box is being typed in: its keystrokes are live writes (see applyPropertyEdit). */
  private liveBoxWrite: { nodeId: string } | undefined;
  /** Set while a live keystroke is waiting for its plain change on focusout. */
  private liveBoxPending: { nodeId: string; path: string } | undefined;
  /** {@link subjectKey} without the dirty parts: a live write may move only those. */
  private subjectKeyClean: string | undefined;
  /** A rule written live whose plain `edit` the canvas is still owed; sent when the author leaves the box (see {@link commitFormulaEdit}). */
  private liveRulePending: { nodeId: string; key: string } | undefined;
  /**
   * A press anywhere on the page not yet released, and what waits for its end (see
   * {@link afterPress}). `dragging` once it became a drag, which ends on the drop instead.
   */
  private press: { dragging: boolean; queued: Array<() => void> } | undefined;
  /** The box the author last left in this panel, and whose it was: Keep editing goes back to it. */
  private leftBox: { nodeId: string; focus: FocusedControl } | undefined;
  /** The Logic workspace's model once its chunk has landed (see {@link loadLogicModel}); the printed formula stands in until then. */
  private logicModel: LogicModelModule | undefined;
  private logicModelAsked = false;
  /** When, and for which selection, the Logic model last failed to load: no refetch per keystroke. */
  private logicModelFailed: { at: number; subject: string | undefined } | undefined;
  /** Whether the host has heard of the failure since the last success (one datum-error per burst). */
  private logicModelReported = false;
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
  /**
   * The inline-options editor while it is open: the working copy of the selected component's
   * options (see `optionsEditorHtml`). Nothing reaches the form until Apply, which commits it
   *. `opened` is the rows as the dialog opened on them, what Escape counts changes
   * against.
   */
  private optionsEditor: (OptionsEditorView & { nodeId: string; opened: readonly OptionsEditorRow[] }) | undefined;
  /**
   * The question Escape puts over the options dialog when it holds changes: how
   * many, and the control the author was on, which Keep editing gives focus back to.
   */
  private optionsDiscard: { count: number; focus: FocusedControl | undefined } | undefined;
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

  /**
   * The rules a node of `nodeType` offers on the Rules tab, from the source or the engine's
   * own. Given the node, "Required when" is offered only where the fold reads it
   * ({@link requiredWhenGap}) — unless the node already carries one, which stays on the tab
   * under a note saying it is never enforced, so the author can see it and take it off.
   */
  private ruleDescriptorsFor(nodeType: string, nodeId?: string): readonly RuleDescriptor[] {
    if (this.ruleSourceValue) {
      return this.ruleSourceValue.descriptors(nodeType);
    }
    const controller = this.ctrl;
    const node = controller && nodeId !== undefined ? controller.editedNode(nodeId) : undefined;
    if (!controller || !node || nodeId === undefined) {
      return applicableRuleDescriptors(nodeType);
    }
    const rules = controller.draftRules(nodeId);
    const read = requiredWhenGap(controller, node, nodeId, this.wordsFor(undefined)) === undefined;
    const offersRequired = read || Boolean(rules?.requiredWhen);
    // A calculation or a default only on a node that holds data — or one it already
    // carries, which stays under a note saying it is never worked out, so it can be taken off.
    const offersValue = holdsData(node) || Boolean(rules?.value) || Boolean(rules?.defaultValue);
    // "Valid when" where the fold reads it, as for "Required when"; or one the node carries.
    const offersValid = read || Boolean(rules?.validWhen);
    return applicableRuleDescriptors(nodeType, { offersRequired, holdsData: offersValue, offersValid });
  }

  /** The descriptor behind a rule key on `nodeId`'s tab, wherever it came from. */
  private ruleDescriptorFor(nodeId: string, key: string): RuleDescriptor | undefined {
    if (key.startsWith(FIELD_FORMULA_PREFIX)) {
      return this.fieldFormulaDescriptors(nodeId).find((entry) => entry.key === key);
    }
    const type = this.ctrl?.editedNode(nodeId)?.type;
    return (type !== undefined ? this.ruleDescriptorsFor(type, nodeId).find((entry) => entry.key === key) : undefined) ?? RULE_DESCRIPTOR_BY_KEY.get(key);
  }

  /**
   * The formula boxes the Field tab itself draws (`formula` controls, such as a PDF area's
   * "Filled from" formula), each as a rule descriptor addressed by `field:<propertyPath>` and
   * written to that property: the Rules tab's editor, feedback and live draft seam serve them
   * unchanged. Empty for a node whose model has none.
   */
  private fieldFormulaDescriptors(nodeId: string): readonly RuleDescriptor[] {
    const model = this.ctrl?.inspectorModel(nodeId);
    const out: RuleDescriptor[] = [];
    for (const section of model?.sections ?? []) {
      for (const field of section.fields) {
        if (field.control === "formula") {
          out.push({
            key: `${FIELD_FORMULA_PREFIX}${field.propertyPath}`,
            label: field.label,
            description: field.description ?? "",
            kind: "value",
            target: { propertyPath: field.propertyPath }
          });
        }
      }
    }
    return out;
  }

  /** The `formula` controls of the Field tab as the markup draws them: the draft's rule under a forced formula mode. */
  private fieldFormulaViews(controller: BuilderController, nodeId: string): Map<string, FormulaFieldView> {
    const out = new Map<string, FormulaFieldView>();
    const descriptors = this.fieldFormulaDescriptors(nodeId);
    if (descriptors.length === 0) {
      return out;
    }
    const working = this.rules(nodeId);
    const context = this.formulaContext(nodeId);
    for (const descriptor of descriptors) {
      working.modes.set(descriptor.key, "formula");
      const view = this.ruleView(controller, nodeId, descriptor, working, context);
      const path = descriptor.target!.propertyPath;
      out.set(path, { key: descriptor.key, view, options: this.fieldFormulaOptions(controller, nodeId, descriptor, view, context) });
    }
    return out;
  }

  /** What a field formula's feedback is drawn with: its problem, the tree owner's notes for the property, the editor's state. */
  private fieldFormulaOptions(controller: BuilderController, nodeId: string, descriptor: RuleDescriptor, view: RuleView, context: FormulaContext): RuleHtmlOptions {
    const path = descriptor.target!.propertyPath;
    const notes = controller
      .notesOf(nodeId)
      .filter((note) => note.target === path)
      .map((note) => ({ message: note.message, ...(note.severity !== undefined ? { severity: note.severity } : {}) }));
    return {
      error: this.ruleSaveProblems(controller, nodeId).get(descriptor.key) ?? view.problem,
      notes: notes.length > 0 ? notes : undefined,
      openInLogic: false,
      editorFailed: this.formulaEditorLoad === "failed",
      words: this.wordsFor(context.locale)
    };
  }

  /** Whether this panel's subject has any rule to offer: the Rules tab is left out otherwise. */
  private subjectHasRules(): boolean {
    if (!this.showRulesTabValue) {
      return false;
    }
    const subjectId = this.subjectId();
    const type = this.ctrl?.editedNode(subjectId)?.type;
    return type === undefined || this.ruleDescriptorsFor(type, subjectId).length > 0 || this.waysOf(subjectId) !== undefined;
  }

  /** The mode's ways out of `nodeId` (a journey's step), which its Logic tab lists. */
  private waysOf(nodeId: string | undefined): BuilderModeWays | undefined {
    return nodeId !== undefined ? this.ruleSourceValue?.ways?.(nodeId) : undefined;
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
    this.unmountFormulaEditors();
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

  // --- the Logic tab's formula editors -----------------------------------------------------

  /** Takes down every formula editor: the panel draws no body, or has left the page. */
  private unmountFormulaEditors(): void {
    const current = [...this.formulaEditors.values()];
    this.formulaEditors.clear();
    for (const entry of current) {
      entry.editor.destroy();
    }
  }

  /**
   * Lifts the formula editors out ahead of a repaint, without taking them down, with whether
   * each had focus and the node it edited, so the paint can put the same editors back (see
   * {@link mountFormulaEditors}).
   */
  private liftFormulaEditors(): Map<string, LiftedFormulaEditor> {
    const lifted = new Map<string, LiftedFormulaEditor>();
    const active = this.root.activeElement;
    for (const [key, entry] of this.formulaEditors) {
      lifted.set(key, { ...entry, hadFocus: entry.editor.hasFocus || (active !== null && entry.host.contains(active)) });
    }
    this.formulaEditors.clear();
    return lifted;
  }

  /**
   * Puts a formula editor over every formula box the paint produced (`textarea[data-rule-formula]`).
   * The textarea stays in the DOM, hidden, so the text is still there for anything that reads
   * it from the markup and for a repaint to hand back; the editor takes its place on screen.
   * `lifted` are the editors the paint lifted out: on the same node and rule each goes back in,
   * its text set to what the box holds (a no-op when the author's typing is what repainted the
   * panel), with its focus. The rest are taken down, and fresh editors mount once the chunk is
   * loaded; before it lands, or if it never does, the textarea is the box.
   */
  private mountFormulaEditors(nodeId: string | undefined, lifted: Map<string, LiftedFormulaEditor>): void {
    const boxes = [...this.root.querySelectorAll<HTMLTextAreaElement>("textarea[data-rule-formula]")];
    const context = boxes.length > 0 ? this.formulaContext(nodeId) : undefined;
    for (const box of boxes) {
      const key = box.dataset.rule ?? "";
      const previous = lifted.get(key);
      lifted.delete(key);
      if (!previous && this.formulaEditors.has(key)) {
        // Mounted already (the chunk landed between paints): nothing to do.
        continue;
      }
      if (previous && previous.nodeId === nodeId && context) {
        box.insertAdjacentElement("afterend", previous.host);
        box.hidden = true;
        previous.editor.setText(box.value);
        previous.editor.setFields(context.fields);
        this.describeFormulaEditor(box, previous.editor);
        this.formulaEditors.set(key, { editor: previous.editor, host: previous.host, nodeId, key });
        if (previous.hadFocus) {
          previous.editor.focus();
        }
        continue;
      }
      previous?.editor.destroy();
      if (context) {
        this.mountFormulaEditor(box, nodeId, key, context);
      }
    }
    for (const stale of lifted.values()) {
      stale.editor.destroy();
    }
  }

  /** A fresh editor over `box`, when the chunk is loaded; else the chunk is asked for, and the box stays the textarea meanwhile. */
  private mountFormulaEditor(box: HTMLTextAreaElement, nodeId: string | undefined, key: string, context: FormulaContext): void {
    if (this.formulaEditorLoad !== "ready" || !this.formulaModule) {
      this.ensureFormulaEditorModule();
      return;
    }
    const host = box.ownerDocument.createElement("div");
    host.className = "rule-formula-editor";
    host.dataset.ruleFormulaEditor = key;
    box.insertAdjacentElement("afterend", host);
    const hadFocus = this.root.activeElement === box;
    const caret = box.selectionStart;
    const functions = context.functions;
    const editor = this.formulaModule.mountFormulaEditor(host, {
      text: box.value,
      label: box.getAttribute("aria-label") ?? key,
      fields: context.fields,
      ...(context.scopes !== undefined ? { scopes: context.scopes } : {}),
      functions,
      signatures: context.signatures,
      // A value rule's box is multiline; every other box holds a condition, which the editor warns about when it is provably no yes-or-no.
      ...(box.dataset.ruleMultiline !== undefined ? { multiline: true } : { condition: true }),
      locale: context.locale,
      ...(this.formulaReferenceHref !== undefined ? { referenceHref: this.formulaReferenceHref } : {}),
      snippets: [...FORMULA_SNIPPETS, ...pluginSnippets(functions)],
      // Every edit goes to the draft (or the working copy), never through a paint of this
      // panel's own: the draft's change repaints it, and the editor is lifted across.
      onChange: (text) => {
        box.value = text;
        if (nodeId !== undefined) {
          this.applyFormulaEdit(nodeId, key, text);
        }
      },
      // Leaving the box (blur, Enter on a single line): the canvas and the rest catch up.
      onCommit: () => {
        if (nodeId !== undefined) {
          // Left by a press: once it is over, as a plain box (see pressListeners).
          this.afterPress(() => this.commitFormulaEdit(nodeId, key));
        }
      }
    });
    box.hidden = true;
    this.describeFormulaEditor(box, editor);
    this.formulaEditors.set(key, { editor, host, nodeId, key });
    if (hadFocus) {
      editor.focus(caret);
    }
  }

  /** The editor says what its textarea says: whether the text parses, and the notes and problem that describe it. */
  private describeFormulaEditor(box: HTMLTextAreaElement, editor: CodeMirrorFormulaEditor): void {
    for (const name of ["aria-invalid", "aria-describedby"]) {
      const value = box.getAttribute(name);
      if (value === null) {
        editor.contentDom.removeAttribute(name);
      } else {
        editor.contentDom.setAttribute(name, value);
      }
    }
  }

  /**
   * Fetches the editor's chunk once; when it lands, the boxes on screen get their editors
   * (a paint is not needed: the textareas are where they were). A failed fetch is said under
   * each box with a Retry, which asks again (the loader forgets a rejected load).
   */
  private ensureFormulaEditorModule(): void {
    if (this.formulaEditorLoad !== "idle") {
      return;
    }
    this.formulaEditorLoad = "loading";
    loadFormulaEditor().then(
      (module) => {
        this.formulaModule = module;
        this.formulaEditorLoad = "ready";
        try {
          if (this.isConnected) {
            this.mountFormulaEditors(this.subjectId(), new Map());
          }
        } catch (cause) {
          this.formulaEditorFailed(cause);
        }
      },
      (cause: unknown) => this.formulaEditorFailed(cause)
    );
  }

  /** The editor's chunk did not load (or would not mount): the textareas stay, each with Retry, and the host hears it. */
  private formulaEditorFailed(cause: unknown): void {
    this.formulaEditorLoad = "failed";
    this.paint();
    this.dispatchEvent(new CustomEvent("datum-error", { bubbles: true, composed: true, detail: { code: "file.unavailable", message: this.words.text("shell.load.failed.formula"), cause } }));
  }

  /**
   * What a formula on `nodeId` may read and call: the fields the mode names
   * (`BuilderModeRules.formulaFields`, else its `fieldOptions` as fields of no particular
   * kind), or every data-holding leaf of the form, labelled as the outline labels them; the
   * built-ins and the plugin functions the host wired; the parser's signatures for them.
   * Computed once per paint. The node itself is one of the fields: a rule may read its own
   * field (`end_date >= start_date` on the end date, `email2 = email` on a confirmation), and
   * left out, the field was flagged as unknown and its quick fix renamed it to a neighbour.
   */
  private formulaContext(nodeId: string | undefined): FormulaContext {
    const memo = this.formulaContextMemo;
    if (memo && memo.nodeId === nodeId) {
      return memo.context;
    }
    const controller = this.ctrl;
    const registry = this.formulaFunctionsValue;
    const functions = formulaFunctionRows(registry);
    const signatures = formulaSignatures(registry);
    const locale = controller?.currentLocale() ?? "en";
    let fields: FormulaField[] = [];
    const source = this.ruleSourceValue;
    if (controller && nodeId !== undefined) {
      if (source?.formulaFields) {
        fields = source.formulaFields(nodeId);
      } else if (source?.fieldOptions) {
        fields = source.fieldOptions(nodeId).map((choice) => ({ path: choice.value, label: choice.label, kind: "other", options: [] }));
      } else {
        const labels = new Map<string, string>();
        const walk = (entry: NestedTreeNodeView): void => {
          labels.set(entry.id, entry.label);
          for (const slot of entry.slots) {
            for (const child of slot.children) {
              walk(child);
            }
          }
        };
        walk(controller.treeView());
        fields = formulaFieldsOf(controller.snapshot(), { labelOf: (componentId) => labels.get(componentId), locale });
      }
    }
    const context: FormulaContext = { fields, functions, signatures, locale, ...(source ? { scopes: [] } : {}) };
    this.formulaContextMemo = { nodeId, context };
    return context;
  }

  /**
   * The parse and the problems of `text` for a rule on `nodeId`, as the editor's lint words them;
   * `condition` for a rule that holds only for a yes-or-no, as the box is mounted for one.
   */
  private analyseFormula(nodeId: string, text: string, condition = false): FormulaEditorState {
    const context = this.formulaContext(nodeId);
    return formulaEditorState(text, {
      fields: context.fields,
      signatures: context.signatures,
      scopes: context.scopes,
      locale: context.locale,
      condition
    });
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
      const live = this.liveRuleWrite;
      if (event?.live && live && live.nodeId === this.subjectId()) {
        // This panel's own keystroke in a formula box (see applyFormulaEdit): the draft now
        // holds the text. What the rule says about it and the footer are refreshed in place;
        // the box and the editor over it are not touched, and nothing is painted. The next
        // change is compared against the state this one left.
        this.subjectKey = key;
        this.refreshRuleLive(live.nodeId, live.key);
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
      this.unmountJsonViewer();
      this.unmountFormulaEditors();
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
      this.unmountFormulaEditors();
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
    this.captureOptionsFrame();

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
            const count = tab.id === "rules" ? (this.waysOf(committedId)?.rows.filter((way) => way.open).length ?? this.ruleCount(node)) : 0;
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
              ? { rules: this.rulesTabOptions(controller, committedId, node.type) }
              : {}),
            // The Field tab's own formula boxes (a `formula` control), drawn with the Rules tab's feedback.
            ...(committedId && controller && node && this.tab !== "rules" ? { formulas: this.fieldFormulaViews(controller, committedId) } : {}),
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
        ${this.optionsEditor ? optionsEditorHtml({ ...this.optionsEditor, words: this.wordsFor(undefined) }) + this.optionsDiscardHtml() : ""}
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
    const formulaLifted = this.liftFormulaEditors();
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
    this.mountFormulaEditors(node?.id, formulaLifted);
    this.openPrompt();
    this.openOptionsEditor();
  }

  // --- inline options editor ------------------------------------------------

  /**
   * Shows the keyed-text dialog that is up — the options editor —
   * modally, like the prompts (see {@link openPrompt}): the dialog is a fresh element after
   * every repaint, so this runs after each one. Escape — the browser's close request — is
   * Cancel.
   */
  private openOptionsEditor(): void {
    const dialog = this.root.querySelector<HTMLDialogElement>("dialog[data-options-dialog]");
    if (!dialog) {
      return;
    }
    applyDialogFrame(dialog, this.optionsEditor?.frame);
    // Focus goes to the key box.
    openDialogModally(
      dialog,
      this.root,
      "[data-options-new='value']",
      () => this.escapeActiveDialog()
    );
    // The discard question, over the options dialog (shown after it, so it is the top one).
    const discard = this.root.querySelector<HTMLDialogElement>("dialog[data-options-discard-prompt]");
    if (!discard) {
      return;
    }
    if (typeof discard.showModal === "function") {
      if (!discard.open) {
        showBuilderModal(discard);
      }
    } else {
      discard.setAttribute("open", "");
    }
    // Escape here is Keep editing: a second Escape never discards.
    discard.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.keepEditingOptions();
    });
    if (!discard.contains(this.root.activeElement)) {
      discard.querySelector<HTMLElement>("[autofocus]")?.focus();
    }
  }

  /**
   * The options dialog's discard question, in the same modal `<dialog>` as the
   * panel's other confirmations; `""` when it is not asked. Focus lands on Keep editing.
   */
  private optionsDiscardHtml(): string {
    const pending = this.optionsDiscard;
    if (!pending || !this.optionsEditor) {
      return "";
    }
    return `<dialog class="db-confirm" role="alertdialog" aria-labelledby="options-discard-title" aria-describedby="options-discard-body" data-options-discard-prompt>
        <h4 id="options-discard-title">${esc(this.words.plural("optionsEditor.discard.title", pending.count))}</h4>
        <p id="options-discard-body">${esc(this.words.text("optionsEditor.discard.body"))}</p>
        <div class="db-confirm-actions">
          <button type="button" class="btn" data-options-discard-keep autofocus>${esc(this.words.text("optionsEditor.discard.keep"))}</button>
          <button type="button" class="btn danger" data-options-discard-confirm>${esc(this.words.text("common.discard"))}</button>
        </div>
      </dialog>`;
  }

  /**
   * Escape on a keyed-text dialog. The options dialog with changes asks first:
   * Escape is the easiest key to press by accident, and it took every typed row with it.
   * Nothing changed: it closes, as Cancel does.
   */
  private escapeActiveDialog(): void {
    const editor = this.optionsEditor;
    if (!editor) {
      this.closeActiveDialog();
      return;
    }
    if (this.optionsDiscard) {
      this.keepEditingOptions();
      return;
    }
    const count = optionsDialogChangeCount(editor);
    if (count === 0) {
      this.closeOptionsEditor();
      return;
    }
    this.captureOptionsFrame();
    this.optionsDiscard = { count, focus: this.captureFocus() };
    this.paint();
  }

  /** Keep editing: the question goes, and focus goes back to the control the author was on. */
  private keepEditingOptions(): void {
    const pending = this.optionsDiscard;
    if (!pending) {
      return;
    }
    this.optionsDiscard = undefined;
    this.paint();
    this.restoreFocus(pending.focus);
  }

  /** The keyed-text dialog that is up, for its frame (drag, resize, maximize). */
  private activeDialog(): { maximized: boolean; frame?: OptionsEditorFrame | undefined } | undefined {
    return this.optionsEditor;
  }

  private closeActiveDialog(): void {
    if (this.optionsEditor) {
      this.closeOptionsEditor();
    }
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

  /** Opens the editor on the inspected component's drafted options for `path`. */
  private startOptionsEditor(path: string): void {
    const controller = this.ctrl;
    const nodeId = this.subjectId();
    if (!controller || !nodeId) {
      return;
    }
    const field = controller
      .inspectorModel(nodeId)
      ?.sections.flatMap((section) => section.fields)
      .find((candidate) => candidate.propertyPath === path);
    const options = parseInlineOptions(controller.draftProperty(nodeId, path));
    const label = labelText(controller.draftProperty(nodeId, "label"));
    const rows = options.map(DatumBuilderPropertiesElement.optionRow);
    this.optionsDiscard = undefined;
    this.optionsEditor = {
      nodeId,
      path,
      title: this.words.text("optionsEditor.titleOptions", { name: label && label.length > 0 ? label : nodeId }),
      rows,
      opened: structuredClone(rows),
      newValue: "",
      newLabel: "",
      error: undefined,
      sourceId: field?.optionsEditor?.sourceId,
      // The Description columns open by themselves when an option already has one.
      showDescriptions: options.some((option) => option.description !== undefined),
      maximized: false
    };
    this.paint();
  }

  /** One inline option as the editor works on it: its label and description, in the default language. */
  private static optionRow(option: InlineOption): OptionsEditorRow {
    const row: OptionsEditorRow = { value: option.value, label: option.label };
    if (option.description !== undefined) {
      row.description = option.description;
    }
    return row;
  }

  /**
   * Opens the same editor on the inspected component's drafted validation messages for
   * `path`: one row per code, the message as its text. On the form root the
   * messages are the form's defaults; on a field, that field's own wording.
   */
  private startMessagesEditor(path: string): void {
    const controller = this.ctrl;
    const nodeId = this.subjectId();
    if (!controller || !nodeId) {
      return;
    }
    const field = controller
      .inspectorModel(nodeId)
      ?.sections.flatMap((section) => section.fields)
      .find((candidate) => candidate.propertyPath === path);
    const catalog = authoredMessages(controller.draftProperty(nodeId, path));
    const isRoot = nodeId === controller.rootId();
    const label = isRoot ? undefined : labelText(controller.draftProperty(nodeId, "label"));
    // Every code the component's checks raise is a row (the whole form's on the root), in
    // the order the constraints declare them, whether or not it has wording yet; what the
    // author added beyond those follows. A known code carries its meaning beside it.
    const editorModel = field?.messagesEditor;
    const meanings = new Map(
      [...(editorModel?.usedCodes ?? []), ...(editorModel?.engineCodes ?? []), ...(editorModel?.hostCodes ?? [])].map((entry) => [entry.code, entry.label])
    );
    const rowFor = (code: string, seeded: boolean): OptionsEditorRow => {
      const row: OptionsEditorRow = { value: code, label: catalog[code] ?? "" };
      const meaning = meanings.get(code);
      if (meaning !== undefined) {
        row.meaning = meaning;
      }
      if (seeded) {
        row.seeded = true;
      }
      // The page's own wording, if it words this code: the cells' placeholders, and what
      // "Use default" copies in.
      const pageText = editorModel?.defaults[code];
      if (pageText !== undefined) {
        // The page's catalog is host data: its wording in the form's language is the fallback shown.
        row.fallback = { default: resolveLocalizedText(pageText, controller.currentLocale()) ?? "" };
      }
      return row;
    };
    const seededCodes = (editorModel?.usedCodes ?? []).map((entry) => entry.code);
    const rows = [
      ...seededCodes.map((code) => rowFor(code, true)),
      ...Object.keys(catalog)
        .filter((code) => !seededCodes.includes(code))
        .map((code) => rowFor(code, false))
    ];
    this.optionsDiscard = undefined;
    this.optionsEditor = {
      nodeId,
      kind: "messages",
      path,
      title: this.words.text("optionsEditor.titleMessages", {
        name: isRoot ? this.words.text("shell.panel.form.short") : label && label.length > 0 ? label : nodeId
      }),
      rows,
      opened: structuredClone(rows),
      newValue: "",
      newLabel: "",
      error: undefined,
      sourceId: undefined,
      suggestions: DatumBuilderPropertiesElement.messageCodeGroups(field?.messagesEditor, this.wordsFor(undefined)),
      maximized: false
    };
    this.paint();
  }

  /**
   * The code chips the messages editor offers: the codes beyond what the
   * component's own checks raise — those are rows already. On the form, the engine's other
   * codes and the page's, in view; on a field, all of them behind a "more" disclosure.
   */
  private static messageCodeGroups(
    editor: InspectorField["messagesEditor"] | undefined,
    words?: BuilderTextOptions
  ): OptionsEditorSuggestionGroup[] {
    if (!editor) {
      return [];
    }
    const chips = (codes: ReadonlyArray<{ code: string; label: string; parameters: readonly string[] }>) =>
      codes.map((entry) => ({ value: entry.code, label: entry.label, parameters: entry.parameters }));
    if (editor.scope === "form") {
      return [
        { title: builderText("optionsEditor.group.engine", undefined, words), suggestions: chips(editor.engineCodes) },
        { title: builderText("optionsEditor.group.page", undefined, words), suggestions: chips(editor.hostCodes) }
      ];
    }
    return [{ title: builderText("optionsEditor.group.other", undefined, words), suggestions: chips([...editor.engineCodes, ...editor.hostCodes]), collapsed: true }];
  }

  /** Which button opened an options or messages editor. */
  private static optionsOpener(editor: { kind?: string | undefined; path: string }): { attribute: "data-options-edit" | "data-messages-edit"; path: string } {
    return { attribute: editor.kind === "messages" ? "data-messages-edit" : "data-options-edit", path: editor.path };
  }

  /**
   * Focus back on the button that opened the editor, so a keyboard user is not dropped at the
   * top of the panel. That very button (its own attribute and path), not the first opener in
   * the panel.
   * The panel keeps its scroll across the repaint; focus must not move it either.
   */
  private focusEditorOpener(opener: { attribute: "data-options-edit" | "data-messages-edit"; path?: string | undefined }): void {
    const target = [...this.root.querySelectorAll<HTMLElement>(`[${opener.attribute}]`)].find(
      (button) => opener.path === undefined || button.getAttribute(opener.attribute) === opener.path
    );
    target?.focus({ preventScroll: true });
  }

  private closeOptionsEditor(): void {
    const editor = this.optionsEditor;
    if (!editor) {
      return;
    }
    this.optionsEditor = undefined;
    this.optionsDiscard = undefined;
    this.paint();
    this.focusEditorOpener(DatumBuilderPropertiesElement.optionsOpener(editor));
  }

  /**
   * Rows as the schema stores validation messages: a map from code to its default-language
   * text. `undefined` for no rows, so an emptied editor leaves no `messages: {}` behind.
   */
  private static messagesToSchema(rows: readonly OptionsEditorRow[]): Record<string, string> | undefined {
    // A raised code listed without wording is not an entry: the page's or engine's text applies.
    const worded = rows.filter((row) => optionsRowHasText(row));
    if (worded.length === 0) {
      return undefined;
    }
    const catalog: Record<string, string> = {};
    for (const row of worded) {
      // Defined, not assigned: a code named `__proto__` is an entry, not a prototype.
      Object.defineProperty(catalog, row.value.trim(), { value: row.label.trim(), enumerable: true, writable: true, configurable: true });
    }
    return catalog;
  }

  /** Why the message rows cannot be applied as they stand, or `undefined` when they can. */
  private static messagesProblem(rows: readonly OptionsEditorRow[], words?: BuilderTextOptions): string | undefined {
    const seen = new Set<string>();
    for (const [index, row] of rows.entries()) {
      const code = row.value.trim();
      if (code.length === 0) {
        return builderText("optionsEditor.err.messageNoCode", { n: index + 1 }, words);
      }
      if (seen.has(code)) {
        return builderText("optionsEditor.err.codeDup", { code }, words);
      }
      // A raised code may sit blank (the default wording applies); a code the author added must say something.
      if (row.label.trim().length === 0 && !row.seeded) {
        return builderText("optionsEditor.err.messageEmpty", { code }, words);
      }
      seen.add(code);
    }
    return undefined;
  }

  /**
   * Rows as the schema stores them: strings in the default language; a description
   * is written only where the row has one.
   */
  private static optionsToSchema(rows: readonly OptionsEditorRow[]): InlineOption[] {
    return rows.map((row) => {
      const description = row.description?.trim() ?? "";
      return { value: row.value.trim(), label: row.label.trim() || row.value.trim(), ...(description.length > 0 ? { description } : {}) };
    });
  }

  /** Why the rows cannot be applied as they stand, or `undefined` when they can. */
  private static optionsProblem(rows: readonly OptionsEditorRow[], words?: BuilderTextOptions): string | undefined {
    const seen = new Set<string>();
    for (const [index, row] of rows.entries()) {
      const key = row.value.trim();
      if (key.length === 0) {
        return builderText("optionsEditor.err.optionNoKey", { n: index + 1 }, words);
      }
      if (seen.has(key)) {
        return builderText("optionsEditor.err.keyDup", { key }, words);
      }
      seen.add(key);
    }
    return undefined;
  }

  private addOptionRow(): void {
    const editor = this.optionsEditor;
    if (!editor) {
      return;
    }
    const messages = editor.kind === "messages";
    const key = editor.newValue.trim();
    if (key.length === 0) {
      editor.error = this.words.text(messages ? "optionsEditor.err.enterCode" : "optionsEditor.err.enterKey");
      this.paint();
      return;
    }
    if (editor.rows.some((row) => row.value.trim() === key)) {
      editor.error = messages ? this.words.text("optionsEditor.err.codeHasMessage", { code: key }) : this.words.text("optionsEditor.err.keyExists", { key });
      this.paint();
      return;
    }
    editor.rows.push({ value: key, label: editor.newLabel.trim() });
    editor.newValue = "";
    editor.newLabel = "";
    editor.error = undefined;
    this.paint();
    // The next option is usually typed straight after this one.
    this.root.querySelector<HTMLElement>("[data-options-new='value']")?.focus();
  }

  private applyOptionsEditor(): void {
    const editor = this.optionsEditor;
    const controller = this.ctrl;
    if (!editor || !controller) {
      return;
    }
    const messages = editor.kind === "messages";
    // A half-typed add row is not dropped without a word.
    const unfinished = this.takePendingOptionRow(editor);
    if (unfinished) {
      editor.error = unfinished.message;
      this.captureOptionsFrame();
      this.paint();
      // Focus the box the problem is in: a clashing or missing key (a message's code) is in the
      // key box, the rest in the label box.
      this.root.querySelector<HTMLElement>(`[data-options-new='${unfinished.box}']`)?.focus();
      return;
    }
    const problem = messages
      ? DatumBuilderPropertiesElement.messagesProblem(editor.rows, this.wordsFor(undefined))
      : DatumBuilderPropertiesElement.optionsProblem(editor.rows, this.wordsFor(undefined));
    if (problem) {
      editor.error = problem;
      this.paint();
      return;
    }
    const { nodeId, path, rows } = editor;
    this.optionsEditor = undefined;
    this.optionsDiscard = undefined;
    // Straight into the form, one undo step: the dialog's Apply is the commit, not
    // a second draft the panel's Apply must then save.
    this.commitDialogEdits(controller, nodeId, [
      {
        path,
        value: messages ? DatumBuilderPropertiesElement.messagesToSchema(rows) : DatumBuilderPropertiesElement.optionsToSchema(rows)
      }
    ]);
    this.paint();
    this.focusEditorOpener(DatumBuilderPropertiesElement.optionsOpener(editor));
  }

  /**
   * The add row as Apply finds it: nothing typed, nothing to do; a label, a row
   * (under its key, or one made from the label); a key with no label, the reason it is not
   * applied. A key some row already has is refused as Add refuses it. In the messages editor a
   * row needs both: a code and its message are a row, and either one alone is the reason it is
   * not applied (a code is never made from the message).
   */
  private takePendingOptionRow(editor: OptionsEditorView): { message: string; box: "value" | "label" } | undefined {
    const key = editor.newValue.trim();
    const label = editor.newLabel.trim();
    if (key.length === 0 && label.length === 0) {
      return undefined;
    }
    if (editor.kind === "messages") {
      if (key.length === 0) {
        return { message: this.words.text("optionsEditor.err.enterCode"), box: "value" };
      }
      if (editor.rows.some((row) => row.value.trim() === key)) {
        return { message: this.words.text("optionsEditor.err.codeHasMessage", { code: key }), box: "value" };
      }
      if (label.length === 0) {
        return { message: this.words.text("optionsEditor.err.messageEmpty", { code: key }), box: "label" };
      }
      editor.rows.push({ value: key, label });
      editor.newValue = "";
      editor.newLabel = "";
      return undefined;
    }
    if (label.length === 0) {
      return { message: this.words.text("optionsEditor.err.rowUnfinished", { n: editor.rows.length + 1 }), box: "label" };
    }
    const taken = new Set(editor.rows.map((row) => row.value.trim()));
    if (key.length > 0 && taken.has(key)) {
      return { message: this.words.text("optionsEditor.err.keyExists", { key }), box: "value" };
    }
    editor.rows.push({ value: key.length > 0 ? key : optionKeyFromLabel(label, taken), label });
    editor.newValue = "";
    editor.newLabel = "";
    return undefined;
  }

  /**
   * One option per line of a pasted list, each under a key made from its label,
   * after the row it was pasted into, or at the end from the add row. The dialog's working
   * copy only: Apply is still what writes them.
   */
  private pasteOptionList(lines: readonly string[], after: number | undefined): void {
    const editor = this.optionsEditor;
    if (!editor) {
      return;
    }
    if (after === undefined) {
      // The pasted lines are the add row's content now; a key typed there would be left with no label.
      editor.newValue = "";
      editor.newLabel = "";
    }
    if (editor.rows.length + lines.length > MAX_IMPORTED_OPTIONS) {
      editor.error = this.words.text("optionsEditor.err.tooMany", { max: MAX_IMPORTED_OPTIONS });
      this.paint();
      return;
    }
    const taken = new Set([...editor.rows.map((row) => row.value.trim()), editor.newValue.trim()].filter((key) => key.length > 0));
    const pasted: OptionsEditorRow[] = lines.map((label) => ({ value: optionKeyFromLabel(label, taken), label }));
    const at = after === undefined ? editor.rows.length : Math.min(after + 1, editor.rows.length);
    editor.rows.splice(at, 0, ...pasted);
    editor.error = undefined;
    this.captureOptionsFrame();
    this.paint();
    this.root.querySelector<HTMLElement>(`[data-option-row="${at + pasted.length - 1}"][data-option-part="label"]`)?.focus();
  }

  /**
   * A keyed-text dialog's Apply: every value straight to the tree as one undo step,
   * the open draft kept in step by `setProperties`, so the panel shows no "Not applied" for it
   * and a later Apply of the panel cannot write the old value back. A value the tree already
   * holds is only set in the draft (no empty undo step). A text inside a list (a header or
   * footer part, `chrome.header.0.text`) is committed only while that part is the same in the
   * draft and the form; a part the draft added or moved stays a draft edit, applied with it.
   */
  private commitDialogEdits(controller: BuilderController, nodeId: string, edits: ReadonlyArray<{ path: string; value: unknown }>): void {
    const commits: Array<{ componentId: string; propertyPath: string; value: unknown }> = [];
    const drafted: Array<{ path: string; value: unknown }> = [];
    for (const edit of edits) {
      if (!DatumBuilderPropertiesElement.commitsStraight(controller, nodeId, edit.path)) {
        drafted.push(edit);
      } else if (!sameConfigurationValue(edit.value, controller.getProperty(nodeId, edit.path))) {
        commits.push({ componentId: nodeId, propertyPath: edit.path, value: edit.value });
      } else if (!sameConfigurationValue(edit.value, controller.draftProperty(nodeId, edit.path))) {
        drafted.push(edit);
      }
    }
    controller.setProperties(commits);
    for (const edit of drafted) {
      controller.setDraftProperty(nodeId, edit.path, edit.value);
    }
  }

  /** Whether a dialog's value at `path` can go to the tree on its own (see {@link commitDialogEdits}). */
  private static commitsStraight(controller: BuilderController, nodeId: string, path: string): boolean {
    const segments = path.split(".");
    if (!segments.some((segment) => /^\d+$/.test(segment))) {
      return true;
    }
    // The part the text belongs to, whole (its text included): the same in the form and in the
    // draft, the write lands on what the author sees whatever the list's order; else not.
    const parent = segments.slice(0, -1).join(".");
    const committed = controller.getProperty(nodeId, parent);
    const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
    return isObject(committed) && sameConfigurationValue(committed, controller.draftProperty(nodeId, parent));
  }

  /** The working copy in the schema's own shape, whichever list the dialog is editing. */
  private editorToSchema(editor: OptionsEditorView): unknown {
    return editor.kind === "messages"
      ? (DatumBuilderPropertiesElement.messagesToSchema(editor.rows) ?? {})
      : DatumBuilderPropertiesElement.optionsToSchema(editor.rows);
  }

  /** Hands the working copy to the browser as an options.json download — the schema's own shape. */
  private exportOptions(): void {
    const editor = this.optionsEditor;
    if (!editor) {
      return;
    }
    if (typeof URL.createObjectURL !== "function") {
      editor.error = this.words.text("optionsEditor.err.downloads");
      this.paint();
      return;
    }
    const json = JSON.stringify(this.editorToSchema(editor), null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = editor.kind === "messages" ? "messages.json" : "options.json";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  /** Replaces the working copy with an uploaded options document (nothing is applied until Apply). */
  private importOptions(files: FileList | null): void {
    const editor = this.optionsEditor;
    const file = files?.[0];
    if (!editor || !file) {
      return;
    }
    const tooLarge = (): void => {
      const current = this.optionsEditor;
      if (current) {
        current.error = this.words.text("optionsEditor.err.tooLarge", { file: file.name, max: MAX_IMPORTED_OPTIONS });
        this.paint();
      }
    };
    // Refused by size before it is read: nothing is parsed or drawn for a file past the cap.
    if (file.size > MAX_IMPORTED_OPTIONS_BYTES) {
      tooLarge();
      return;
    }
    // FileReader rather than Blob.text(): same result, but also works under jsdom.
    const reader = new FileReader();
    reader.onload = () => {
      const current = this.optionsEditor;
      if (!current) {
        return;
      }
      if (String(reader.result).length > MAX_IMPORTED_OPTIONS_BYTES) {
        tooLarge();
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(reader.result));
      } catch {
        current.error = this.words.text("optionsEditor.err.notJson", { file: file.name });
        this.paint();
        return;
      }
      const count = Array.isArray(parsed) ? parsed.length : parsed && typeof parsed === "object" ? Object.keys(parsed).length : 0;
      if (count > MAX_IMPORTED_OPTIONS) {
        tooLarge();
        return;
      }
      if (current.kind === "messages") {
        // The schema's own shape: a map from code to text. An empty map clears the list.
        const catalog = authoredMessages(parsed);
        const isMap = !!parsed && typeof parsed === "object" && !Array.isArray(parsed);
        if (!isMap || (Object.keys(parsed as object).length > 0 && Object.keys(catalog).length === 0)) {
          current.error = this.words.text("optionsEditor.err.notMessages", { file: file.name });
          this.paint();
          return;
        }
        current.rows = Object.entries(catalog).map(([code, text]) => ({ value: code, label: text }));
        current.error = undefined;
        this.paint();
        return;
      }
      const options = parseInlineOptions(parsed);
      if (!Array.isArray(parsed) || (parsed.length > 0 && options.length === 0)) {
        current.error = this.words.text("optionsEditor.err.notOptions", { file: file.name });
        this.paint();
        return;
      }
      current.rows = options.map(DatumBuilderPropertiesElement.optionRow);
      current.showDescriptions = current.showDescriptions || options.some((option) => option.description !== undefined);
      current.error = undefined;
      this.paint();
    };
    reader.onerror = () => {
      const current = this.optionsEditor;
      if (current) {
        current.error = this.words.text("optionsEditor.err.unreadable", { file: file.name });
        this.paint();
      }
    };
    reader.readAsText(file);
  }

  /**
   * Remembers where the dialog is and how big it is — once the author has moved it (inline
   * `left`/`top`) or resized it from the corner (the browser writes inline `width`/`height`) —
   * so the repaint that follows a row edit draws it back in the same place.
   */
  private captureOptionsFrame(): void {
    captureDialogFrame(this.root.querySelector<HTMLDialogElement>("dialog[data-options-dialog]"), this.activeDialog());
  }

  /** Dragging the title bar moves the dialog; its buttons keep their own click behaviour. */
  private beginOptionsDrag(event: PointerEvent, handle: HTMLElement): void {
    beginDialogDrag(event, handle, handle.closest<HTMLDialogElement>("dialog[data-options-dialog]"), this.activeDialog(), () =>
      this.captureOptionsFrame()
    );
  }

  /** Full viewport, and back to wherever (and however large) the dialog was before. */
  private toggleOptionsMaximized(): void {
    const editor = this.activeDialog();
    if (!editor) {
      return;
    }
    if (!editor.maximized) {
      this.captureOptionsFrame();
    }
    editor.maximized = !editor.maximized;
    this.paint();
  }

  /** Routes a click inside the options editor; `true` when it was one. */
  private handleOptionsClick(target: Element): boolean {
    if (!this.optionsEditor) {
      return false;
    }
    // The discard question is modal over the dialog: its two answers are the only clicks.
    if (this.optionsDiscard) {
      if (target.closest?.("[data-options-discard-confirm]")) {
        this.closeOptionsEditor();
      } else if (target.closest?.("[data-options-discard-keep]")) {
        this.keepEditingOptions();
      }
      return true;
    }
    if (target.closest?.("[data-options-close]") || target.closest?.("[data-options-cancel]")) {
      this.closeOptionsEditor();
      return true;
    }
    if (target.closest?.("[data-options-apply]")) {
      this.applyOptionsEditor();
      return true;
    }
    if (target.closest?.("[data-options-add]")) {
      this.addOptionRow();
      return true;
    }
    const suggested = target.closest<HTMLButtonElement>("[data-options-suggest]");
    if (suggested) {
      if (!suggested.disabled) {
        // The key goes into the add row; the text is still the author's to write.
        this.optionsEditor.newValue = suggested.dataset.optionsSuggest ?? "";
        this.optionsEditor.error = undefined;
        this.paint();
        this.root.querySelector<HTMLElement>("[data-options-new='label']")?.focus();
      }
      return true;
    }
    if (target.closest?.("[data-options-export]")) {
      this.exportOptions();
      return true;
    }
    if (target.closest?.("[data-options-import]")) {
      this.root.querySelector<HTMLInputElement>("[data-options-file]")?.click();
      return true;
    }
    if (target.closest?.("[data-options-maximize]")) {
      this.toggleOptionsMaximized();
      return true;
    }
    if (target.closest?.("[data-options-descriptions]")) {
      // The columns come and go; what was typed in them stays on the rows either way.
      this.captureOptionsFrame();
      this.optionsEditor.showDescriptions = !this.optionsEditor.showDescriptions;
      this.paint();
      this.root.querySelector<HTMLElement>("[data-options-descriptions]")?.focus();
      return true;
    }
    const remove = target.closest<HTMLElement>("[data-options-remove]")?.dataset.optionsRemove;
    if (remove !== undefined) {
      this.optionsEditor.rows.splice(Number(remove), 1);
      this.optionsEditor.error = undefined;
      this.paint();
      return true;
    }
    // The page's wording copied into the row, to edit from rather than retype.
    const useDefault = target.closest<HTMLElement>("[data-options-default]")?.dataset.optionsDefault;
    if (useDefault !== undefined) {
      const row = this.optionsEditor.rows[Number(useDefault)];
      if (row?.fallback) {
        row.label = row.fallback.default;
      }
      this.optionsEditor.error = undefined;
      this.paint();
      this.root.querySelector<HTMLElement>(`[data-option-row="${useDefault}"][data-option-part="label"]`)?.focus();
      return true;
    }
    // A raised code's row stays; only its wording goes.
    const clear = target.closest<HTMLElement>("[data-options-clear]")?.dataset.optionsClear;
    if (clear !== undefined) {
      const row = this.optionsEditor.rows[Number(clear)];
      if (row) {
        row.label = "";
      }
      this.optionsEditor.error = undefined;
      this.paint();
      this.root.querySelector<HTMLElement>(`[data-option-row="${clear}"][data-option-part="label"]`)?.focus();
      return true;
    }
    const move = target.closest<HTMLElement>("[data-options-move]")?.dataset.optionsMove;
    if (move !== undefined) {
      const [from, delta] = move.split(":").map(Number);
      const to = (from ?? 0) + (delta ?? 0);
      const rows = this.optionsEditor.rows;
      if (from !== undefined && to >= 0 && to < rows.length) {
        const [row] = rows.splice(from, 1);
        if (row) {
          rows.splice(to, 0, row);
        }
        this.paint();
        // Focus follows the row: the same control at its new index — or, at the end of the
        // list where that one is disabled, the row's other move button.
        (
          this.root.querySelector<HTMLElement>(`[data-options-move="${to}:${delta}"]:not([disabled])`) ??
          this.root.querySelector<HTMLElement>(`[data-options-move="${to}:${-(delta ?? 0)}"]:not([disabled])`) ??
          this.root.querySelector<HTMLElement>(`[data-options-remove="${to}"]`)
        )?.focus();
      }
      return true;
    }
    // Any other click inside the dialog (a cell, the hint) is the dialog's own.
    return !!target.closest?.("dialog[data-options-dialog]");
  }

  /** Typing in the options editor edits the working copy in place — no repaint, so the caret stays. */
  private handleOptionsInput(target: HTMLInputElement): boolean {
    const editor = this.optionsEditor;
    if (!editor) {
      return false;
    }
    const newPart = target.dataset.optionsNew;
    if (newPart === "value" || newPart === "label") {
      editor[newPart === "value" ? "newValue" : "newLabel"] = target.value;
      return true;
    }
    const index = target.dataset.optionRow;
    const part = target.dataset.optionPart;
    const row = index !== undefined ? editor.rows[Number(index)] : undefined;
    if (!row || !part) {
      return false;
    }
    if (part === "value") {
      row.value = target.value;
    } else if (part === "label") {
      row.label = target.value;
    } else if (part === "description") {
      row.description = target.value;
    }
    return true;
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
    if (model && (this.subjectHasRules() || this.fieldFormulaDescriptors(nodeId).length > 0)) {
      // A rule the draft changed whose formula does not parse, read with the functions
      // the host wired; the controller reports the same for `rules[key]`, and wins on a shared target.
      for (const [key, message] of this.ruleParseProblems(nodeId)) {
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
      const descriptor = model ? this.ruleDescriptorsFor(model.nodeType).find((entry) => entry.key === key) : undefined;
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
        this.formulaEditors.get(rule)?.editor.contentDom ??
        this.root.querySelector<HTMLElement>(`textarea[data-rule-formula][data-rule="${key}"]`) ??
        this.root.querySelector<HTMLElement>(`details[data-rule-section="${key}"] button[data-rule-mode]`)
      );
    }
    const path = quote(target);
    // A formula drawn in the Field tab is addressed by its property: the editor over it, else its textarea.
    const formula = this.formulaEditors.get(`${FIELD_FORMULA_PREFIX}${target}`)?.editor.contentDom ?? this.root.querySelector<HTMLElement>(`textarea[data-rule-formula][data-rule="${quote(`${FIELD_FORMULA_PREFIX}${target}`)}"]`);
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

  /** The tab's view of every rule: the draft's rule with the working copy laid over it, its problems, its words. */
  private rulesTabOptions(controller: BuilderController, nodeId: string, componentType: string) {
    const working = this.rules(nodeId);
    const context = this.formulaContext(nodeId);
    const words = this.wordsFor(context.locale);
    // Only the rules that can take effect on this component (the form root gets the three
    // that cascade; a mode's node the ones its source offers); a rule authored under any
    // other key is left exactly as it is.
    const states: RuleView[] = this.ruleDescriptorsFor(componentType, nodeId).map((descriptor) => this.ruleView(controller, nodeId, descriptor, working, context));
    const source = this.ruleSourceValue;
    // Asked on every paint when the mode words it per node (a layout's place in the order).
    const note = typeof source?.note === "function" ? source.note(nodeId) : source?.note;
    const notes = this.ruleNotes(controller, nodeId);
    const ways = this.waysOf(nodeId);
    return {
      ...(ways ? { ways } : {}),
      states,
      openRules: working.open,
      errors: this.ruleSaveProblems(controller, nodeId),
      ...(notes.size > 0 ? { notes } : {}),
      ...(note !== undefined ? { note } : {}),
      // The Logic workspace lists the form's own rules; a mode's live on its documents.
      openInLogic: source === undefined && this.primaryValue,
      editorFailed: this.formulaEditorLoad === "failed",
      words
    };
  }

  /** One rule as the tab draws it: the draft's rule under the working copy, its problem, its warnings, its words, its examples. */
  private ruleView(controller: BuilderController, nodeId: string, descriptor: RuleDescriptor, working: RulesWorkingState, context: FormulaContext): RuleView {
    const key = descriptor.key;
    const source = this.ruleSourceOf(nodeId, descriptor);
    const built = buildRuleEditorState(descriptor, source, { mode: working.modes.get(key) });
    const state = built;
    const run = working.runs.get(key) ?? state.run;
    if (state.mode !== "formula") {
      return { ...state, run, runControl: ruleRunControl(descriptor) };
    }
    // Said under the box whenever the text does not parse, the author's own typing (a Save
    // problem, see ruleSaveProblems) and a formula stored unparseable elsewhere alike.
    const analysis = this.analyseFormula(nodeId, state.text, descriptor.kind === "condition");
    const parseProblem = analysis.problems.find((problem) => problem.kind === "parse");
    const expression = analysis.parsed.ok ? analysis.parsed.expression : undefined;
    return {
      ...state,
      run,
      problem: state.text.trim() !== "" ? parseProblem?.message : undefined,
      runControl: ruleRunControl(descriptor),
      warnings: analysis.problems.filter((problem) => problem.kind !== "parse").map((problem) => problem.message),
      ...(expression ? { reads: this.ruleReads(controller, nodeId, descriptor, expression, context) } : {}),
      // An example reads some other field: one that reads the rule's own is no place to start.
      examples: this.ruleExamples(descriptor, context.fields.filter((field) => field.componentId !== nodeId))
    };
  }

  /**
   * The rules of `nodeId` whose draft differs from what the form holds and whose formula does
   * not parse, by rule key: what holds Save back. Read with the functions the host
   * wired, so a call to a plugin function is no problem here; the controller's own reading
   * (`problemsOf`, which knows the built-ins only) is laid over it, since it is what refuses
   * `commitDraft` and the leave guard's Save. Blank text is no rule, not a problem.
   */
  private ruleParseProblems(nodeId: string): Map<string, string> {
    const controller = this.ctrl;
    const out = new Map<string, string>();
    const type = controller?.editedNode(nodeId)?.type;
    if (!controller || type === undefined) {
      return out;
    }
    for (const descriptor of [...this.ruleDescriptorsFor(type, nodeId), ...this.fieldFormulaDescriptors(nodeId)]) {
      const drafted = this.ruleSourceOf(nodeId, descriptor);
      if (JSON.stringify(drafted ?? null) === JSON.stringify(this.committedRuleSourceOf(nodeId, descriptor) ?? null)) {
        continue;
      }
      const text = ruleText(drafted);
      if (text === undefined || text.trim() === "") {
        continue;
      }
      const problem = this.analyseFormula(nodeId, text).problems.find((entry) => entry.kind === "parse");
      if (problem) {
        out.set(descriptor.key, problem.message);
      }
    }
    return out;
  }

  /** {@link ruleParseProblems} with the controller's reading of `rules:<key>` laid over it: the tab's `errors`. */
  private ruleSaveProblems(controller: BuilderController, nodeId: string): Map<string, string> {
    const errors = this.ruleParseProblems(nodeId);
    const fieldKeys = new Map(this.fieldFormulaDescriptors(nodeId).map((descriptor) => [descriptor.target!.propertyPath, descriptor.key]));
    for (const problem of controller.problemsOf(nodeId)) {
      if (problem.target.startsWith("rules:")) {
        errors.set(problem.target.slice("rules:".length), problem.message);
      } else if (fieldKeys.has(problem.target)) {
        errors.set(fieldKeys.get(problem.target)!, problem.message);
      }
    }
    return errors;
  }

  /** The notes under each rule: the tree owner's (a journey route's condition) and the engine's own. */
  private ruleNotes(controller: BuilderController, nodeId: string): Map<string, InspectorNoteView[]> {
    const source = this.ruleSourceValue;
    const notes = new Map<string, InspectorNoteView[]>();
    for (const note of controller.notesOf(nodeId)) {
      if (note.target?.startsWith("rules:")) {
        const key = note.target.slice("rules:".length);
        notes.set(key, [...(notes.get(key) ?? []), { message: note.message, ...(note.severity !== undefined ? { severity: note.severity } : {}) }]);
      }
    }
    // The engine's own notes under "Required when", so the tab never promises a
    // check that is not made: a rule the fold never reads, and one a server cannot read (it
    // has no host context; the browser holds the field to it). A form with a journey gets the
    // second from the journey diagnostics too (`rule.reads-host`); this note covers every form.
    const requiredWhen = source === undefined ? this.ruleExpression(nodeId, "requiredWhen") : undefined;
    if (requiredWhen) {
      const node = controller.editedNode(nodeId);
      const gap = node ? requiredWhenGap(controller, node, nodeId) : undefined;
      const hostPath = isEvaluableExpression(requiredWhen) ? [...extractDependencies(requiredWhen)].find((path) => path.startsWith("host.")) : undefined;
      const own: InspectorNoteView[] = [];
      if (gap !== undefined) {
        own.push({ message: gap, severity: "warning" });
      } else if (hostPath !== undefined) {
        own.push({
          message: this.words.text("rules.note.browserOnly", { path: hostPath }),
          severity: "warning"
        });
      }
      if (own.length > 0) {
        notes.set("requiredWhen", [...(notes.get("requiredWhen") ?? []), ...own]);
      }
    }
    // "Valid when" is read where "Required when" is: one the fold never reads says so.
    if (source === undefined && this.ruleExpression(nodeId, "validWhen")) {
      const node = controller.editedNode(nodeId);
      const gap = node ? requiredWhenGap(controller, node, nodeId) : undefined;
      if (gap !== undefined) {
        notes.set("validWhen", [...(notes.get("validWhen") ?? []), { message: gap, severity: "warning" }]);
      }
    }
    // The same for a calculation or a default on a node that holds no data: it has no
    // key of its own, so neither the browser nor a server works it out.
    const edited = source === undefined ? controller.editedNode(nodeId) : undefined;
    if (edited !== undefined && !holdsData(edited)) {
      for (const key of ["value", "defaultValue"] as const) {
        if (this.ruleExpression(nodeId, key)) {
          notes.set(key, [
            ...(notes.get(key) ?? []),
            { message: this.words.text("rules.note.neverWorked"), severity: "warning" }
          ]);
        }
      }
    }
    return notes;
  }

  /**
   * Refreshes what one rule says about its text, in place, after a keystroke wrote the draft
   * (see {@link applyFormulaEdit}): the block under the box (problem line, warnings, "Reads
   * as", the chips over an empty box), how the box describes itself, and the footer (the
   * summary above Save, and whether there is anything to apply). The box and the
   * editor over it are left exactly where they are; nothing else in the panel moved.
   */
  private refreshRuleLive(nodeId: string, key: string): void {
    const controller = this.ctrl;
    const descriptor = this.ruleDescriptorFor(nodeId, key);
    if (!controller || !descriptor || this.subjectId() !== nodeId) {
      return;
    }
    const quoted = key.replace(/["\\]/g, "\\$&");
    const context = this.formulaContext(nodeId);
    const view = this.ruleView(controller, nodeId, descriptor, this.rules(nodeId), context);
    const options: RuleHtmlOptions = key.startsWith(FIELD_FORMULA_PREFIX)
      ? this.fieldFormulaOptions(controller, nodeId, descriptor, view, context)
      : {
          error: this.ruleSaveProblems(controller, nodeId).get(key) ?? view.problem,
          notes: this.ruleNotes(controller, nodeId).get(key),
          openInLogic: this.ruleSourceValue === undefined && this.primaryValue,
          editorFailed: this.formulaEditorLoad === "failed",
          words: this.wordsFor(context.locale)
        };
    const feedback = this.root.querySelector<HTMLElement>(`[data-rule-feedback="${quoted}"]`);
    if (feedback) {
      feedback.innerHTML = ruleFeedbackHtml(view, options);
    }
    const box = this.root.querySelector<HTMLTextAreaElement>(`textarea[data-rule-formula][data-rule="${quoted}"]`);
    if (box) {
      const description = ruleBoxDescription(key, options);
      if (description.invalid) {
        box.setAttribute("aria-invalid", "true");
      } else {
        box.removeAttribute("aria-invalid");
      }
      if (description.describedBy) {
        box.setAttribute("aria-describedby", description.describedBy);
      } else {
        box.removeAttribute("aria-describedby");
      }
      const mounted = this.formulaEditors.get(key);
      if (mounted) {
        this.describeFormulaEditor(box, mounted.editor);
      }
    }
    this.refreshFooterLive(nodeId);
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

  /**
   * The rule in words for the "Reads as" line, worded as the Logic workspace words the same
   * rule, without its lead ("Show Email when", "Calculate Fee as"): a condition as the Logic
   * list's sentence (fields as chips, option labels as pills); a value rule as the Logic list's
   * body, so an `if` reads as its cases ("250 when Employees is more than 10, otherwise 120")
   * and a literal as its value. A shape the list has no words for (a bare expression such as
   * `employees * 2`, or a case whose result is one) is the printed formula with labels, as is
   * every rule until the list's chunk has landed.
   */
  private ruleReads(controller: BuilderController, nodeId: string, descriptor: RuleDescriptor, expression: Expression, context: FormulaContext): RuleReadsToken[] {
    const fieldOf = (path: string): FormulaField | undefined => context.fields.find((field) => field.path === path);
    const labelOf = (path: string): string | undefined => fieldOf(path)?.label;
    const optionLabelOf = (path: string, value: string): string | undefined => fieldOf(path)?.options.find((option) => option.value === value)?.label;
    const logic = descriptor.key.startsWith(FIELD_FORMULA_PREFIX) ? undefined : this.logicModelNow();
    if (logic) {
      const sentence =
        descriptor.kind === "condition"
          ? logic.conditionSentence(expression, { root: controller.snapshot(), locale: context.locale, labelOf })
          : valueSentenceBody(logic.formRuleSentence(controller.snapshot(), { componentId: nodeId, ruleKey: descriptor.key, expression }, { locale: context.locale, labelOf }), nodeId);
      if (sentence && !sentence.some((token) => token.kind === "expression")) {
        return sentence.map((token) => readsToken(token.kind, token.text.trim())).filter((token) => token.text !== "");
      }
    }
    return printFormulaTokens(expression, { labelOf, optionLabelOf })
      .map((token) => readsToken(token.kind, token.kind === "value" ? (token.value ?? token.text) : token.text.trim()))
      .filter((token) => token.text !== "");
  }

  /**
   * The Logic workspace's model when its chunk has landed; otherwise asks for it (once per
   * attempt) and answers nothing, so the caller words the rule as the printed formula. When it
   * lands, the rules on screen are re-worded in place (no paint: the author may be typing).
   */
  private logicModelNow(): LogicModelModule | undefined {
    if (this.logicModel) {
      return this.logicModel;
    }
    const failed = this.logicModelFailed;
    // A load that failed is not asked for again on every rule draw or live refresh (each
    // keystroke in a rule): only when another selection is opened, or after a 30 s back-off.
    if (failed && failed.subject === this.subjectId() && Date.now() - failed.at < LOGIC_MODEL_RETRY_MS) {
      return undefined;
    }
    if (!this.logicModelAsked) {
      this.logicModelAsked = true;
      loadLogicModel().then(
        (module) => {
          this.logicModel = module;
          this.logicModelFailed = undefined;
          this.logicModelReported = false;
          const nodeId = this.subjectId();
          if (!this.isConnected || nodeId === undefined) {
            return;
          }
          for (const feedback of this.root.querySelectorAll<HTMLElement>("[data-rule-feedback]")) {
            this.refreshRuleLive(nodeId, feedback.dataset.ruleFeedback ?? "");
          }
        },
        (cause: unknown) => {
          this.logicModelAsked = false;
          this.logicModelFailed = { at: Date.now(), subject: this.subjectId() };
          // The rules stay worded as printed formulas; the host hears once per burst.
          if (!this.logicModelReported) {
            this.logicModelReported = true;
            this.dispatchEvent(new CustomEvent("datum-error", { bubbles: true, composed: true, detail: { code: "file.unavailable", message: this.words.text("shell.load.failed.reads"), cause } }));
          }
        }
      );
    }
    return undefined;
  }

  /** Three formulas to try over the form's own fields, for an empty box (drawn as "Try one" chips). */
  private ruleExamples(descriptor: RuleDescriptor, fields: readonly FormulaField[]): string[] {
    const choice = fields.find((field) => (field.kind === "choice" || field.kind === "flags" || field.kind === "list") && field.options.length > 0);
    const text = fields.find((field) => field.kind === "text" || field.kind === "other");
    const number = fields.find((field) => field.kind === "number");
    const date = fields.find((field) => field.kind === "date");
    const boolean = fields.find((field) => field.kind === "boolean");
    const examples: string[] = [];
    if (descriptor.kind === "condition") {
      if (choice) {
        examples.push(`${feelName(choice.path)} = ${JSON.stringify(choice.options[0]?.value ?? "")}`);
      }
      if (text) {
        examples.push(`not(empty(${feelName(text.path)}))`);
      }
      if (number) {
        examples.push(`${feelName(number.path)} > 10`);
      }
      if (boolean && examples.length < 3) {
        examples.push(`${feelName(boolean.path)} = true`);
      }
      if (date && examples.length < 3) {
        examples.push(`${feelName(date.path)} < today()`);
      }
    } else {
      const numbers = fields.filter((field) => field.kind === "number");
      if (numbers.length >= 2) {
        examples.push(`${feelName(numbers[0]!.path)} + ${feelName(numbers[1]!.path)}`);
      } else if (number) {
        examples.push(`${feelName(number.path)} * 1.13`);
      }
      if (text) {
        examples.push(`coalesce(${feelName(text.path)}, "")`);
      }
      if (choice) {
        examples.push(`if ${feelName(choice.path)} = ${JSON.stringify(choice.options[0]?.value ?? "")} then 1 else 0`);
      } else if (boolean) {
        examples.push(`if ${feelName(boolean.path)} then "yes" else "no"`);
      }
      if (examples.length < 3) {
        examples.push("today()");
      }
    }
    return examples.slice(0, 3);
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

  // --- rules editing ----------------------------------------------------

  /**
   * The expression a rule holds in the draft: `rules[key]`, or, for a mode's descriptor with a
   * target, that property of the configuration — never `rules`, which the canvas
   * would evaluate against the node itself.
   */
  private ruleExpression(nodeId: string, rule: string | RuleDescriptor): Expression | undefined {
    const controller = this.ctrl;
    const descriptor = typeof rule === "string" ? this.ruleDescriptorFor(nodeId, rule) : rule;
    if (!controller || !descriptor) {
      return undefined;
    }
    // A rule calling one of the host's plugin functions is read as the formula editor reads it.
    const signatures = formulaSignatures(this.formulaFunctionsValue);
    if (descriptor.target) {
      return ruleExpressionOf(controller.draftProperty(nodeId, descriptor.target.propertyPath) ?? undefined, signatures);
    }
    return ruleExpressionOf(controller.draftRules(nodeId)?.[descriptor.key as RuleKey], signatures);
  }

  /** A rule as the draft stores it (a formula string, or the object form), or `undefined` for none. */
  private ruleSourceOf(nodeId: string, descriptor: RuleDescriptor): unknown {
    const controller = this.ctrl;
    if (!controller) {
      return undefined;
    }
    if (descriptor.target) {
      return controller.draftProperty(nodeId, descriptor.target.propertyPath) ?? undefined;
    }
    return controller.draftRules(nodeId)?.[descriptor.key as RuleKey];
  }

  /** A rule as the form holds it, the draft set aside: what the draft is compared with to know a rule changed. */
  private committedRuleSourceOf(nodeId: string, descriptor: RuleDescriptor): unknown {
    const controller = this.ctrl;
    if (!controller) {
      return undefined;
    }
    if (descriptor.target) {
      return controller.getProperty(nodeId, descriptor.target.propertyPath) ?? undefined;
    }
    return findComponentNode(controller.snapshot(), nodeId)?.rules?.[descriptor.key as RuleKey];
  }

  /**
   * Writes one rule into the draft, leaving every other rule on the node untouched: into
   * `rules`, or its target property. `live` marks a keystroke's write (see {@link applyFormulaEdit}).
   */
  private writeRule(nodeId: string, key: string, source: RuleSource | undefined, meta: { live?: boolean } = {}): void {
    const controller = this.ctrl;
    if (!controller) {
      return;
    }
    const target = this.ruleDescriptorFor(nodeId, key)?.target;
    if (target) {
      controller.setDraftProperty(nodeId, target.propertyPath, source, meta);
      return;
    }
    controller.setDraftRules(nodeId, withRule(controller.draftRules(nodeId), key as RuleKey, source), meta);
  }

  /** Where the rule runs as the author has it: the choice made over an empty box, else what the draft says. */
  private runFor(nodeId: string, key: string): RunScope {
    const chosen = this.rules(nodeId).runs.get(key);
    if (chosen !== undefined) {
      return chosen;
    }
    const descriptor = this.ruleDescriptorFor(nodeId, key);
    return descriptor ? ruleRun(this.ruleSourceOf(nodeId, descriptor)) : "both";
  }

  /**
   * A keystroke in a rule's box. The text goes to the draft as typed, parseable or not: as the
   * formula string (or the object form, for a run scope other than both) (`composeRuleSource`).
   * The draft therefore always equals the box, and a text that does not parse is a problem the
   * controller reports (`problemsOf`) to Save, the leave guard and any `commitDraft`.
   * The write is `live`: this panel refreshes the rule's feedback and the footer in place when
   * its own change comes back ({@link onControllerChange}), the canvas waits, and nothing is
   * painted; {@link commitFormulaEdit} sends the plain change when the author leaves the box.
   */
  private applyFormulaEdit(nodeId: string, key: string, text: string): void {
    const working = this.rules(nodeId);
    const descriptor = this.ruleDescriptorFor(nodeId, key);
    if (!descriptor) {
      return;
    }
    working.modes.set(key, "formula");
    const next = composeRuleSource(text, this.runFor(nodeId, key));
    if (next !== undefined) {
      working.runs.delete(key);
    }
    const existing = this.ruleSourceOf(nodeId, descriptor);
    if (JSON.stringify(next ?? null) === JSON.stringify(existing ?? null)) {
      // The draft already says this (the box was set to what it held): nothing to write.
      return;
    }
    this.liveRuleWrite = { nodeId, key };
    this.liveRulePending = { nodeId, key };
    try {
      this.writeRule(nodeId, key, next, { live: true });
    } finally {
      this.liveRuleWrite = undefined;
    }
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

  /**
   * The author left a rule's box (blur, Enter on a single line, a "Try one" chip): the draft
   * written live is written once more, plainly, so the canvas and every other listener catch
   * up with one change. Nothing to do when no live write is outstanding for that rule.
   */
  private commitFormulaEdit(nodeId: string, key: string): void {
    const pending = this.liveRulePending;
    if (!pending || pending.nodeId !== nodeId || pending.key !== key) {
      return;
    }
    this.liveRulePending = undefined;
    const descriptor = this.ruleDescriptorFor(nodeId, key);
    if (!descriptor || !this.ctrl) {
      return;
    }
    this.writeRule(nodeId, key, this.ruleSourceOf(nodeId, descriptor) as RuleSource | undefined);
  }

  /** The text a rule's box holds now: the draft's rule as the tab opens it. */
  private formulaTextOf(nodeId: string, key: string): string {
    const descriptor = this.ruleDescriptorFor(nodeId, key);
    return descriptor ? buildRuleEditorState(descriptor, this.ruleSourceOf(nodeId, descriptor)).text : "";
  }

  /** Handles a click inside the Logic tab. Returns false when the click was not ours. */
  private handleRulesClick(target: Element, nodeId: string): boolean {
    const modeButton = target.closest<HTMLElement>("[data-rule-mode]");
    if (modeButton) {
      const key = modeButton.dataset.rule ?? "";
      const mode = modeButton.dataset.ruleMode as RuleEditorMode;
      const working = this.rules(nodeId);
      working.modes.set(key, mode);
      working.open.add(key);
      if (mode === "off") {
        // Switching a rule off clears it, run scope and all.
        working.runs.delete(key);
        this.writeRule(nodeId, key, undefined);
      }
      this.paint();
      return true;
    }

    const runButton = target.closest<HTMLElement>("[data-rule-run]");
    if (runButton) {
      const key = runButton.dataset.rule ?? "";
      const run = runButton.dataset.ruleRun as RunScope;
      const working = this.rules(nodeId);
      const descriptor = this.ruleDescriptorFor(nodeId, key);
      const next = descriptor ? composeRuleSource(this.formulaTextOf(nodeId, key), run) : undefined;
      this.liveRulePending = undefined;
      if (next !== undefined) {
        // The formula carries its scope: a rule that runs on both sides stays as it was written.
        working.runs.delete(key);
        this.writeRule(nodeId, key, next);
      } else {
        working.runs.set(key, run);
      }
      this.paint();
      return true;
    }
    return this.handleFormulaFeedbackClick(target, nodeId);
  }

  /**
   * Handles a click in the feedback under a formula box: a "Try one" chip, or Retry after the
   * formula editor failed to load. The Rules tab's rules and a Field-tab formula (a PDF template
   * area's) draw the same feedback, so this runs on every tab. Returns false when the click was not ours.
   */
  private handleFormulaFeedbackClick(target: Element, nodeId: string): boolean {
    const tryButton = target.closest<HTMLElement>("[data-rule-try]");
    if (tryButton) {
      const key = tryButton.dataset.rule ?? "";
      const example = tryButton.dataset.ruleTry ?? "";
      this.applyFormulaEdit(nodeId, key, example);
      // The write is live, which paints nothing, so the box (and the editor over it) is set
      // here: the formula is what the author sees next, not only what the draft holds.
      const box = this.root.querySelector<HTMLTextAreaElement>(`textarea[data-rule-formula][data-rule="${key.replace(/["\\]/g, "\\$&")}"]`);
      const editor = this.formulaEditors.get(key);
      if (box) {
        box.value = example;
      }
      editor?.editor.setText(example);
      // A click, not a keystroke: the canvas catches up now.
      this.commitFormulaEdit(nodeId, key);
      if (editor) {
        editor.editor.focus();
      } else {
        box?.focus();
      }
      return true;
    }

    const retryButton = target.closest<HTMLElement>("[data-rule-editor-retry]");
    if (retryButton) {
      this.formulaEditorLoad = "idle";
      this.ensureFormulaEditorModule();
      this.paint();
      return true;
    }
    return false;
  }

  /** Handles input inside the Logic tab. Returns false when the event was not ours. */
  private handleRulesEdit(target: HTMLElement, nodeId: string): boolean {
    const key = target.dataset.rule;
    if (!key || target.dataset.ruleFormula === undefined) {
      return false;
    }
    this.applyFormulaEdit(nodeId, key, (target as HTMLTextAreaElement).value);
    return true;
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
      if (this.optionsEditor && target instanceof HTMLInputElement) {
        this.handleOptionsInput(target);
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
      this.pasteOptionList(lines, inAddRow ? undefined : Number(row));
    });
    this.root.addEventListener("change", (event) => {
      const target = event.target as Element;
      // A mode's root choice commits as it is made: the mode reports it, and the panel repaints.
      if (target instanceof HTMLSelectElement && target.dataset.modeChoice !== undefined) {
        this.modeChoicesValue.find((choice) => choice.id === target.dataset.modeChoice)?.choose(target.value);
        return;
      }
      if (this.optionsEditor && target instanceof HTMLInputElement && target.dataset.optionsFile !== undefined) {
        this.importOptions(target.files);
        // Reset so choosing the same file again still fires a change event.
        target.value = "";
      }
    });
    this.root.addEventListener("pointerdown", (event) => {
      const handle = (event.target as Element | null)?.closest?.<HTMLElement>("[data-options-drag]");
      if (handle) {
        this.beginOptionsDrag(event as PointerEvent, handle);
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
      if (this.handleOptionsClick(target)) {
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
        this.startOptionsEditor(editOptions);
        return;
      }
      const editMessages = target.closest<HTMLElement>("[data-messages-edit]")?.dataset.messagesEdit;
      if (editMessages) {
        this.startMessagesEditor(editMessages);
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
        const ways = this.waysOf(nodeId);
        if (way === "new") {
          ways?.newRule?.run();
        } else {
          ways?.rows[Number(way)]?.open?.();
        }
        return;
      }

      if (nodeId && (this.tab === "rules" ? this.handleRulesClick(target, nodeId) : this.handleFormulaFeedbackClick(target, nodeId))) {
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
          this.handleRulesEdit(target, nodeId);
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
        this.afterPress(() => this.commitFormulaEdit(nodeId, key));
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
      if (this.optionsEditor) {
        const inAddRow = (keyEvent.target as HTMLElement | null)?.dataset?.optionsNew !== undefined;
        if (keyEvent.key === "Enter" && inAddRow && !this.optionsDiscard) {
          keyEvent.preventDefault();
          this.addOptionRow();
        } else if (keyEvent.key === "Escape") {
          // With changes, Escape asks before it discards them; over that question, it keeps editing.
          keyEvent.preventDefault();
          this.escapeActiveDialog();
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
