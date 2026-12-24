/**
 * The inspector's formulas: the Logic tab's rules and a field's own formula boxes. Which rules a
 * component offers, how each is drawn (its mode, its "Reads as" line, its notes and examples),
 * what an edit writes, the checks redrawn live as the author types, and the CodeMirror editors
 * mounted over the boxes once their chunk is in. The inspector draws and binds these, handing
 * itself over as an {@link InspectorInternals}; the state they keep is the inspector's.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import { builderText, type BuilderTextOptions } from "../../logic/builder-texts.js";
import { treeViewLabels } from "../../tree-editor/nested-tree-view.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import {
  applicableRuleDescriptors,
  buildRuleEditorState,
  composeRuleSource,
  ruleRunControl,
  withRule,
  RULE_DESCRIPTOR_BY_KEY,
  type RuleDescriptor,
  type RuleEditorMode,
  type RuleKey
} from "../../property-editor/rules-model.js";
import type { Expression, RuleSource, RunScope } from "../../../core/expressions/expression.js";
import type { FormulaFunctionSignature } from "../../../core/expressions/formula-types.js";
import type { BuilderModeWays } from "../shell/builder-modes.js";
import { ruleExpression as ruleExpressionOf, ruleRun, ruleText } from "../../property-editor/rule-source.js";
import { formulaFieldsOf, type FormulaField } from "../../formula/formula-fields.js";
import { formulaEditorState, type FormulaEditorState } from "../../formula/formula-textarea.js";
import { loadFormulaEditor } from "../../formula/formula-editor-loader.js";
import type { CodeMirrorFormulaEditor } from "../../formula/formula-editor.js";
import {
  FORMULA_SNIPPETS,
  feelName,
  formulaFunctionRows,
  formulaSignatures,
  pluginSnippets,
  type FormulaFunctionRow
} from "../../formula/feel-functions.js";
import { printFormulaTokens } from "../../formula/feel-print.js";
import {
  ruleBoxDescription,
  ruleFeedbackHtml,
  type FormulaFieldView,
  type InspectorNoteView,
  type RuleHtmlOptions,
  type RuleReadsToken,
  type RuleView
} from "../builder-shared.js";
import { isEvaluableExpression } from "../../../core/expressions/condition-shape.js";
import { kernelFoldHoldsOwnAnswer } from "../../../core/state/submittable-fold.js";
import { holdsData } from "../../../core/tree/data-scope.js";
import { extractDependencies } from "../../../core/rules/dependencies/dependency-extractor.js";
import type { RulesWorkingState } from "./inspector-shared.js";
import type { InspectorInternals } from "./inspector-shared.js";
import { clashNotesOf, refreshFooterLive } from "./inspector-problems.js";
import { loadChunk } from "../../retrying-import.js";
import { attrSelector, cssAttrValue } from "../shared/selectors.js";
import { requiredRuleLine } from "../../property-editor/required-rule-model.js";
import { followRequiredRule, setOrRemove, type RequiredRuleView } from "../shared/inspector-fields.js";

/**
 * Why a "Required when" on `node` would never be enforced, or `undefined` where the
 * fold reads it. The fold reads the rule only on a component that holds an answer of its own —
 * none of the engine's groups, grids and static blocks (`kernelFoldHoldsOwnAnswer`), and none
 * of a plugin's display components, which the kernel cannot tell from a field except by the
 * `required` capability their definitions leave out (`typeOffersRequired`). Inside a repeating
 * section it is read for each row, `row.` naming that row. On any other node the rule is never
 * read, so the tab says so rather than "checked in the browser and by the server".
 */
function requiredWhenGap(
  controller: BuilderController,
  node: ComponentNode,
  _nodeId: string,
  words?: BuilderTextOptions
): string | undefined {
  if (!kernelFoldHoldsOwnAnswer(node) || !controller.typeOffersRequired(node.type)) {
    return builderText("gap.noAnswer", undefined, words);
  }
  return undefined;
}

/** How long a failed Logic model load is left alone before a rule draw asks again, unless another selection is opened. */
const LOGIC_MODEL_RETRY_MS = 30_000;

/** A `formula` control's rule key is this plus its property path, so it never collides with a rule's name. */
export const FIELD_FORMULA_PREFIX = "field:";

/** The formula editor over one rule's box, with the node it edits (see `mountFormulaEditors`). */
export interface MountedFormulaEditor {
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
export interface FormulaContext {
  fields: FormulaField[];
  /** The scope prefixes a formula may read besides fields; absent: all of them (a mode's rules read none). */
  scopes?: string[];
  functions: FormulaFunctionRow[];
  signatures: FormulaFunctionSignature[];
  /** The builder's words, for the editor, its problems and the "Reads as" line; the fields above are labelled in the form's preview language. */
  words: BuilderTextOptions;
}

/** The Logic workspace's model, which words a condition as a sentence; see {@link loadLogicModel}. */
export type LogicModelModule = typeof import("../../logic/logic-model.js");

const logicModelChunk = { fetch: () => import("../../logic/logic-model.js") };

/**
 * The "Reads as" sentence comes from the Logic workspace's model (`logic-model.ts`), which
 * carries the rule catalog and the diagnostics: it is loaded with the workspace, not with the
 * builder (check-bundles budgets datum-builder.js without it). The inspector asks for it the
 * first time it draws a rule and words the rule as the printed formula until it lands; a
 * rejected load is forgotten so the next rule drawn asks again.
 */
function loadLogicModel(): Promise<LogicModelModule> {
  return loadChunk(logicModelChunk);
}

/** A token of a rule's sentence or printed formula as the "Reads as" line draws it. */
function readsToken(kind: string, text: string): RuleReadsToken {
  if (kind === "field" || kind === "value") {
    return { kind, text };
  }
  return { kind: "word", text };
}

/**
 * The body of a Logic rule sentence for the inspector's "Reads as" line: what follows the
 * lead's target and the word after it ("Calculate [Fee] as …", "Start [Fee] at …"). The
 * sentence's lead is its template's text before the first slot, the target, and the text
 * between the target and the body; `undefined` when the sentence has no such shape.
 */
function valueSentenceBody(
  sentence: ReadonlyArray<{ kind: string; text: string; componentId?: string | undefined }>,
  nodeId: string
): typeof sentence | undefined {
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

/**
 * The rules a node of `nodeType` offers on the Rules tab, from the source or the engine's
 * own. Given the node, "Required when" is offered only where the fold reads it
 * ({@link requiredWhenGap}) — unless the node already carries one, which stays on the tab
 * under a note saying it is never enforced, so the author can see it and take it off.
 */
export function ruleDescriptorsFor(
  panel: InspectorInternals,
  nodeType: string,
  nodeId?: string
): readonly RuleDescriptor[] {
  if (panel.ruleSourceValue) {
    return panel.ruleSourceValue.descriptors(nodeType);
  }
  const controller = panel.ctrl;
  const node = controller && nodeId !== undefined ? controller.editedNode(nodeId) : undefined;
  if (!controller || !node || nodeId === undefined) {
    return applicableRuleDescriptors(nodeType);
  }
  const rules = controller.draftRules(nodeId);
  const read = requiredWhenGap(controller, node, nodeId, panel.wordsFor(undefined)) === undefined;
  const offersRequired = read || Boolean(rules?.requiredWhen);
  // A calculation or a default only on a node that holds data — or one it already
  // carries, which stays under a note saying it is never worked out, so it can be taken off.
  const offersValue = holdsData(node) || Boolean(rules?.value) || Boolean(rules?.defaultValue);
  // "Valid when" where the fold reads it, as for "Required when"; or one the node carries.
  const offersValid = read || Boolean(rules?.validWhen);
  // An option filter the component has as last applied stays listed once it is switched off in the
  // draft, so the focus on its Off button has somewhere to be and the formula can come back.
  const applied = controller.selectedNode();
  const holdsFilter = Boolean(rules?.filter) || (applied?.id === nodeId && Boolean(applied.rules?.filter));
  return applicableRuleDescriptors(nodeType, { offersRequired, holdsData: offersValue, offersValid, holdsFilter });
}

/** The descriptor behind a rule key on `nodeId`'s tab, wherever it came from. */
function ruleDescriptorFor(panel: InspectorInternals, nodeId: string, key: string): RuleDescriptor | undefined {
  if (key.startsWith(FIELD_FORMULA_PREFIX)) {
    return fieldFormulaDescriptors(panel, nodeId).find((entry) => entry.key === key);
  }
  const type = panel.ctrl?.editedNode(nodeId)?.type;
  return (
    (type !== undefined ? ruleDescriptorsFor(panel, type, nodeId).find((entry) => entry.key === key) : undefined) ??
    RULE_DESCRIPTOR_BY_KEY.get(key)
  );
}

/**
 * The formula boxes the Field tab itself draws (`formula` controls, such as a PDF area's
 * "Filled from" formula), each as a rule descriptor addressed by `field:<propertyPath>` and
 * written to that property: the Rules tab's editor, feedback and live draft seam serve them
 * unchanged. Empty for a node whose model has none.
 */
export function fieldFormulaDescriptors(panel: InspectorInternals, nodeId: string): readonly RuleDescriptor[] {
  const model = panel.modelOf(nodeId);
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
export function fieldFormulaViews(
  panel: InspectorInternals,
  controller: BuilderController,
  nodeId: string
): Map<string, FormulaFieldView> {
  const out = new Map<string, FormulaFieldView>();
  const descriptors = fieldFormulaDescriptors(panel, nodeId);
  if (descriptors.length === 0) {
    return out;
  }
  const working = panel.rules(nodeId);
  const context = formulaContext(panel, nodeId);
  for (const descriptor of descriptors) {
    working.modes.set(descriptor.key, "formula");
    const view = ruleView(panel, controller, nodeId, descriptor, working, context);
    const path = descriptor.target!.propertyPath;
    out.set(path, {
      key: descriptor.key,
      view,
      options: fieldFormulaOptions(panel, controller, nodeId, descriptor, view, context)
    });
  }
  return out;
}

/** What a field formula's feedback is drawn with: its problem, the tree owner's notes for the property, the editor's state. */
function fieldFormulaOptions(
  panel: InspectorInternals,
  controller: BuilderController,
  nodeId: string,
  descriptor: RuleDescriptor,
  view: RuleView,
  context: FormulaContext
): RuleHtmlOptions {
  const path = descriptor.target!.propertyPath;
  const notes = controller
    .notesOf(nodeId)
    .filter((note) => note.target === path)
    .map((note) => ({ message: note.message, ...(note.severity !== undefined ? { severity: note.severity } : {}) }));
  return {
    error: ruleSaveProblems(panel, controller, nodeId).get(descriptor.key) ?? view.problem,
    notes: notes.length > 0 ? notes : undefined,
    openInLogic: false,
    editorFailed: panel.formulaEditorLoad === "failed",
    words: context.words
  };
}

/** The mode's ways out of `nodeId` (a journey's step), which its Logic tab lists. */
export function waysOf(panel: InspectorInternals, nodeId: string | undefined): BuilderModeWays | undefined {
  return nodeId !== undefined ? panel.ruleSourceValue?.ways?.(nodeId) : undefined;
}

// --- the Logic tab's formula editors -----------------------------------------------------

/** Takes down every formula editor: the panel draws no body, or has left the page. */
export function unmountFormulaEditors(panel: InspectorInternals): void {
  const current = [...panel.formulaEditors.values()];
  panel.formulaEditors.clear();
  for (const entry of current) {
    entry.editor.destroy();
  }
}

/**
 * Lifts the formula editors out ahead of a repaint, without taking them down, with whether
 * each had focus and the node it edited, so the paint can put the same editors back (see
 * {@link mountFormulaEditors}).
 */
export function liftFormulaEditors(panel: InspectorInternals): Map<string, LiftedFormulaEditor> {
  const lifted = new Map<string, LiftedFormulaEditor>();
  const active = panel.root.activeElement;
  for (const [key, entry] of panel.formulaEditors) {
    lifted.set(key, { ...entry, hadFocus: entry.editor.hasFocus || (active !== null && entry.host.contains(active)) });
  }
  panel.formulaEditors.clear();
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
export function mountFormulaEditors(
  panel: InspectorInternals,
  nodeId: string | undefined,
  lifted: Map<string, LiftedFormulaEditor>
): void {
  const boxes = [...panel.root.querySelectorAll<HTMLTextAreaElement>("textarea[data-rule-formula]")];
  const context = boxes.length > 0 ? formulaContext(panel, nodeId) : undefined;
  for (const box of boxes) {
    const key = box.dataset.rule ?? "";
    const previous = lifted.get(key);
    lifted.delete(key);
    if (!previous && panel.formulaEditors.has(key)) {
      // Mounted already (the chunk landed between paints): nothing to do.
      continue;
    }
    if (previous && previous.nodeId === nodeId && context) {
      box.insertAdjacentElement("afterend", previous.host);
      box.hidden = true;
      previous.editor.setText(box.value);
      previous.editor.setFields(context.fields);
      describeFormulaEditor(box, previous.editor);
      panel.formulaEditors.set(key, { editor: previous.editor, host: previous.host, nodeId, key });
      if (previous.hadFocus) {
        previous.editor.focus();
      }
      continue;
    }
    previous?.editor.destroy();
    if (context) {
      mountFormulaEditor(panel, box, nodeId, key, context);
    }
  }
  for (const stale of lifted.values()) {
    stale.editor.destroy();
  }
}

/** A fresh editor over `box`, when the chunk is loaded; else the chunk is asked for, and the box stays the textarea meanwhile. */
function mountFormulaEditor(
  panel: InspectorInternals,
  box: HTMLTextAreaElement,
  nodeId: string | undefined,
  key: string,
  context: FormulaContext
): void {
  if (panel.formulaEditorLoad !== "ready" || !panel.formulaModule) {
    ensureFormulaEditorModule(panel);
    return;
  }
  const host = box.ownerDocument.createElement("div");
  host.className = "rule-formula-editor";
  host.dataset.ruleFormulaEditor = key;
  box.insertAdjacentElement("afterend", host);
  const hadFocus = panel.root.activeElement === box;
  const caret = box.selectionStart;
  const functions = context.functions;
  const editor = panel.formulaModule.mountFormulaEditor(host, {
    text: box.value,
    label: box.getAttribute("aria-label") ?? key,
    fields: context.fields,
    ...(context.scopes !== undefined ? { scopes: context.scopes } : {}),
    functions,
    signatures: context.signatures,
    // A value rule's box is multiline; every other box holds a condition, which the editor warns about when it is provably no yes-or-no.
    ...(box.dataset.ruleMultiline !== undefined ? { multiline: true } : { condition: true }),
    ...context.words,
    ...(panel.formulaReferenceHref !== undefined ? { referenceHref: panel.formulaReferenceHref } : {}),
    snippets: [...FORMULA_SNIPPETS, ...pluginSnippets(functions)],
    // Every edit goes to the draft (or the working copy), never through a paint of this
    // panel's own: the draft's change repaints it, and the editor is lifted across.
    onChange: (text) => {
      box.value = text;
      if (nodeId !== undefined) {
        applyFormulaEdit(panel, nodeId, key, text);
      }
    },
    // Leaving the box (blur, Enter on a single line): the canvas and the rest catch up.
    onCommit: () => {
      if (nodeId !== undefined) {
        // Left by a press: once it is over, as a plain box (see pressListeners).
        panel.afterPress(() => commitFormulaEdit(panel, nodeId, key));
      }
    }
  });
  box.hidden = true;
  describeFormulaEditor(box, editor);
  panel.formulaEditors.set(key, { editor, host, nodeId, key });
  if (hadFocus) {
    editor.focus(caret);
  }
}

/** The editor says what its textarea says: whether the text parses, and the notes and problem that describe it. */
function describeFormulaEditor(box: HTMLTextAreaElement, editor: CodeMirrorFormulaEditor): void {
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
function ensureFormulaEditorModule(panel: InspectorInternals): void {
  if (panel.formulaEditorLoad !== "idle") {
    return;
  }
  panel.formulaEditorLoad = "loading";
  loadFormulaEditor().then(
    (module) => {
      panel.formulaModule = module;
      panel.formulaEditorLoad = "ready";
      try {
        if (panel.isConnected) {
          mountFormulaEditors(panel, panel.subjectId(), new Map());
        }
      } catch (cause) {
        formulaEditorFailed(panel, cause);
      }
    },
    (cause: unknown) => formulaEditorFailed(panel, cause)
  );
}

/** The editor's chunk did not load (or would not mount): the textareas stay, each with Retry, and the host hears it. */
function formulaEditorFailed(panel: InspectorInternals, cause: unknown): void {
  panel.formulaEditorLoad = "failed";
  panel.paint();
  panel.dispatchEvent(
    new CustomEvent("datum-error", {
      bubbles: true,
      composed: true,
      detail: { code: "file.unavailable", message: panel.words.text("shell.load.failed.formula"), cause }
    })
  );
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
function formulaContext(panel: InspectorInternals, nodeId: string | undefined): FormulaContext {
  const memo = panel.formulaContextMemo;
  if (memo && memo.nodeId === nodeId) {
    return memo.context;
  }
  const controller = panel.ctrl;
  const registry = panel.formulaFunctionsValue;
  const functions = formulaFunctionRows(registry);
  const signatures = formulaSignatures(registry);
  const locale = controller?.currentLocale() ?? "en";
  let fields: FormulaField[] = [];
  const source = panel.ruleSourceValue;
  if (controller && nodeId !== undefined) {
    if (source?.formulaFields) {
      fields = source.formulaFields(nodeId);
    } else if (source?.fieldOptions) {
      fields = source
        .fieldOptions(nodeId)
        .map((choice) => ({ path: choice.value, label: choice.label, kind: "other", options: [] }));
    } else {
      const labels = treeViewLabels(controller.treeView());
      fields = formulaFieldsOf(controller.snapshot(), {
        labelOf: (componentId) => labels.get(componentId),
        locale,
        kinds: controller.definitionKinds(controller.openedKinds?.())
      });
    }
  }
  const context: FormulaContext = {
    fields,
    functions,
    signatures,
    words: panel.wordsFor(undefined),
    ...(source ? { scopes: [] } : {})
  };
  panel.formulaContextMemo = { nodeId, context };
  return context;
}

/**
 * The parse and the problems of `text` for a rule on `nodeId`, as the editor's lint words them;
 * `condition` for a rule that holds only for a yes-or-no, as the box is mounted for one.
 */
function analyseFormula(
  panel: InspectorInternals,
  nodeId: string,
  text: string,
  condition = false
): FormulaEditorState {
  const context = formulaContext(panel, nodeId);
  return formulaEditorState(text, {
    fields: context.fields,
    signatures: context.signatures,
    scopes: context.scopes,
    ...context.words,
    condition
  });
}

/** The tab's view of every rule: the draft's rule with the working copy laid over it, its problems, its words. */
export function rulesTabOptions(
  panel: InspectorInternals,
  controller: BuilderController,
  nodeId: string,
  componentType: string
) {
  const working = panel.rules(nodeId);
  const context = formulaContext(panel, nodeId);
  // Only the rules that can take effect on this component (the form root gets the three
  // that cascade; a mode's node the ones its source offers); a rule authored under any
  // other key is left exactly as it is.
  const states: RuleView[] = ruleDescriptorsFor(panel, componentType, nodeId).map((descriptor) =>
    ruleView(panel, controller, nodeId, descriptor, working, context)
  );
  const source = panel.ruleSourceValue;
  // Asked on every paint when the mode words it per node (a layout's place in the order).
  const note = typeof source?.note === "function" ? source.note(nodeId) : source?.note;
  const notes = ruleNotes(panel, controller, nodeId);
  const ways = waysOf(panel, nodeId);
  return {
    ...(ways ? { ways } : {}),
    states,
    openRules: working.open,
    errors: ruleSaveProblems(panel, controller, nodeId),
    ...(notes.size > 0 ? { notes } : {}),
    ...(note !== undefined ? { note } : {}),
    // The Logic workspace lists the form's own rules; a mode's live on its documents.
    openInLogic: source === undefined && panel.primaryValue,
    editorFailed: panel.formulaEditorLoad === "failed",
    words: context.words
  };
}

/** One rule as the tab draws it: the draft's rule under the working copy, its problem, its warnings, its words, its examples. */
function ruleView(
  panel: InspectorInternals,
  controller: BuilderController,
  nodeId: string,
  descriptor: RuleDescriptor,
  working: RulesWorkingState,
  context: FormulaContext
): RuleView {
  const key = descriptor.key;
  const source = ruleSourceOf(panel, nodeId, descriptor);
  const built = buildRuleEditorState(descriptor, source, { mode: working.modes.get(key) });
  const state = built;
  const run = working.runs.get(key) ?? state.run;
  if (state.mode !== "formula") {
    return { ...state, run, runControl: ruleRunControl(descriptor) };
  }
  // Said under the box whenever the text does not parse, the author's own typing (a Save
  // problem, see ruleSaveProblems) and a formula stored unparseable elsewhere alike.
  const analysis = analyseFormula(panel, nodeId, state.text, descriptor.kind === "condition");
  const parseProblem = analysis.problems.find((problem) => problem.kind === "parse");
  const expression = analysis.parsed.ok ? analysis.parsed.expression : undefined;
  return {
    ...state,
    run,
    problem: state.text.trim() !== "" ? parseProblem?.message : undefined,
    runControl: ruleRunControl(descriptor),
    warnings: analysis.problems.filter((problem) => problem.kind !== "parse").map((problem) => problem.message),
    ...(expression ? { reads: ruleReads(panel, controller, nodeId, descriptor, expression, context) } : {}),
    // An example reads some other field: one that reads the rule's own is no place to start.
    examples: ruleExamples(
      descriptor,
      context.fields.filter((field) => field.componentId !== nodeId)
    )
  };
}

/**
 * The rules of `nodeId` whose draft differs from what the form holds and whose formula does
 * not parse, by rule key: what holds Save back. Read with the functions the host
 * wired, so a call to a plugin function is no problem here; the controller's own reading
 * (`problemsOf`, which knows the built-ins only) is laid over it, since it is what refuses
 * `commitDraft` and the leave guard's Save. Blank text is no rule, not a problem.
 */
export function ruleParseProblems(panel: InspectorInternals, nodeId: string): Map<string, string> {
  const controller = panel.ctrl;
  const out = new Map<string, string>();
  const type = controller?.editedNode(nodeId)?.type;
  if (!controller || type === undefined) {
    return out;
  }
  for (const descriptor of [...ruleDescriptorsFor(panel, type, nodeId), ...fieldFormulaDescriptors(panel, nodeId)]) {
    const drafted = ruleSourceOf(panel, nodeId, descriptor);
    if (JSON.stringify(drafted ?? null) === JSON.stringify(committedRuleSourceOf(panel, nodeId, descriptor) ?? null)) {
      continue;
    }
    const text = ruleText(drafted);
    if (text === undefined || text.trim() === "") {
      continue;
    }
    const problem = analyseFormula(panel, nodeId, text).problems.find((entry) => entry.kind === "parse");
    if (problem) {
      out.set(descriptor.key, problem.message);
    }
  }
  return out;
}

/** {@link ruleParseProblems} with the controller's reading of `rules:<key>` laid over it: the tab's `errors`. */
function ruleSaveProblems(
  panel: InspectorInternals,
  controller: BuilderController,
  nodeId: string
): Map<string, string> {
  const errors = ruleParseProblems(panel, nodeId);
  const fieldKeys = new Map(
    fieldFormulaDescriptors(panel, nodeId).map((descriptor) => [descriptor.target!.propertyPath, descriptor.key])
  );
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
export function ruleNotes(
  panel: InspectorInternals,
  controller: BuilderController,
  nodeId: string
): Map<string, InspectorNoteView[]> {
  const source = panel.ruleSourceValue;
  const notes = new Map<string, InspectorNoteView[]>();
  for (const note of controller.notesOf(nodeId)) {
    if (note.target?.startsWith("rules:")) {
      const key = note.target.slice("rules:".length);
      notes.set(key, [
        ...(notes.get(key) ?? []),
        { message: note.message, ...(note.severity !== undefined ? { severity: note.severity } : {}) }
      ]);
    }
  }
  // The engine's own notes under "Required when", so the tab never promises a
  // check that is not made: a rule the fold never reads, and one a server cannot read (it
  // has no host context; the browser holds the field to it). A form with a journey gets the
  // second from the journey diagnostics too (`rule.reads-host`); this note covers every form.
  const requiredWhen = source === undefined ? ruleExpression(panel, nodeId, "requiredWhen") : undefined;
  if (requiredWhen) {
    const node = controller.editedNode(nodeId);
    const gap = node ? requiredWhenGap(controller, node, nodeId) : undefined;
    const hostPath = isEvaluableExpression(requiredWhen)
      ? [...extractDependencies(requiredWhen)].find((path) => path.startsWith("host."))
      : undefined;
    const own: InspectorNoteView[] = [];
    if (gap !== undefined) {
      own.push({ message: gap, severity: "warning" });
    } else if (hostPath !== undefined) {
      own.push({
        message: panel.words.text("rules.note.browserOnly", { path: hostPath }),
        severity: "warning"
      });
    }
    if (own.length > 0) {
      notes.set("requiredWhen", [...(notes.get("requiredWhen") ?? []), ...own]);
    }
  }
  // "Valid when" is read where "Required when" is: one the fold never reads says so.
  if (source === undefined && ruleExpression(panel, nodeId, "validWhen")) {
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
      if (ruleExpression(panel, nodeId, key)) {
        notes.set(key, [
          ...(notes.get(key) ?? []),
          { message: panel.words.text("rules.note.neverWorked"), severity: "warning" }
        ]);
      }
    }
  }
  // Where the rule clashes with a setting (an "Enabled when" over a Disabled tick): advice, in its quiet look.
  for (const note of clashNotesOf(panel, nodeId)) {
    if (note.fieldId.startsWith("rules:")) {
      const key = note.fieldId.slice("rules:".length);
      notes.set(key, [...(notes.get(key) ?? []), { message: note.message, severity: "info" }]);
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
export function refreshRuleLive(panel: InspectorInternals, nodeId: string, key: string): void {
  const controller = panel.ctrl;
  const descriptor = ruleDescriptorFor(panel, nodeId, key);
  if (!controller || !descriptor || panel.subjectId() !== nodeId) {
    return;
  }
  const quoted = cssAttrValue(key);
  const context = formulaContext(panel, nodeId);
  const view = ruleView(panel, controller, nodeId, descriptor, panel.rules(nodeId), context);
  const options: RuleHtmlOptions = key.startsWith(FIELD_FORMULA_PREFIX)
    ? fieldFormulaOptions(panel, controller, nodeId, descriptor, view, context)
    : {
        error: ruleSaveProblems(panel, controller, nodeId).get(key) ?? view.problem,
        notes: ruleNotes(panel, controller, nodeId).get(key),
        openInLogic: panel.ruleSourceValue === undefined && panel.primaryValue,
        editorFailed: panel.formulaEditorLoad === "failed",
        words: context.words
      };
  const feedback = panel.root.querySelector<HTMLElement>(`[data-rule-feedback="${quoted}"]`);
  if (feedback) {
    feedback.innerHTML = ruleFeedbackHtml(view, options);
  }
  // The line under Required, drawn beside the rule in the filter's results, follows it as typed.
  if (key === "requiredWhen") {
    refreshRequiredRuleLive(panel, nodeId);
  }
  const box = panel.root.querySelector<HTMLTextAreaElement>(`textarea[data-rule-formula][data-rule="${quoted}"]`);
  if (box) {
    const description = ruleBoxDescription(key, options);
    setOrRemove(box, "aria-invalid", description.invalid ? "true" : undefined);
    setOrRemove(box, "aria-describedby", description.describedBy);
    const mounted = panel.formulaEditors.get(key);
    if (mounted) {
      describeFormulaEditor(box, mounted.editor);
    }
  }
  refreshFooterLive(panel, nodeId);
}

/**
 * After a discard, puts each formula box that still shows text typed live back to what the paint
 * wrote, with the editor over it and what the rule says under it. A keystroke in a formula box
 * paints nothing (refreshRuleLive), so the discard repaints markup equal to the last written and
 * writeMarkup skips the DOM: the box, its editor and its notes (a clash note the typing took away)
 * would keep the discarded text's. The markup's text is the painted rule, which the draft holds again.
 */
export function syncRulesToPainted(panel: InspectorInternals): void {
  const nodeId = panel.subjectId();
  if (nodeId === undefined) {
    return;
  }
  for (const box of panel.root.querySelectorAll<HTMLTextAreaElement>("textarea[data-rule-formula]")) {
    const painted = box.defaultValue;
    const key = box.dataset.rule ?? "";
    const editor = panel.formulaEditors.get(key)?.editor;
    // The editor over the box is what the author typed in; a paint between can leave the hidden box
    // at the painted text while the editor still shows the discarded one, so both are compared.
    if (box.value === painted && (editor === undefined || editor.getText() === painted)) {
      continue;
    }
    box.value = painted;
    editor?.setText(painted);
    refreshRuleLive(panel, nodeId, key);
  }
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
function ruleReads(
  panel: InspectorInternals,
  controller: BuilderController,
  nodeId: string,
  descriptor: RuleDescriptor,
  expression: Expression,
  context: FormulaContext
): RuleReadsToken[] {
  const fieldOf = (path: string): FormulaField | undefined => context.fields.find((field) => field.path === path);
  const labelOf = (path: string): string | undefined => fieldOf(path)?.label;
  const optionLabelOf = (path: string, value: string): string | undefined =>
    fieldOf(path)?.options.find((option) => option.value === value)?.label;
  const logic = descriptor.key.startsWith(FIELD_FORMULA_PREFIX) ? undefined : logicModelNow(panel);
  if (logic) {
    const sentence =
      descriptor.kind === "condition"
        ? logic.conditionSentence(expression, { root: controller.snapshot(), ...context.words, labelOf })
        : valueSentenceBody(
            logic.formRuleSentence(
              controller.snapshot(),
              { componentId: nodeId, ruleKey: descriptor.key, expression },
              { ...context.words, labelOf }
            ),
            nodeId
          );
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
function logicModelNow(panel: InspectorInternals): LogicModelModule | undefined {
  if (panel.logicModel) {
    return panel.logicModel;
  }
  const failed = panel.logicModelFailed;
  // A load that failed is not asked for again on every rule draw or live refresh (each
  // keystroke in a rule): only when another selection is opened, or after a 30 s back-off.
  if (failed && failed.subject === panel.subjectId() && Date.now() - failed.at < LOGIC_MODEL_RETRY_MS) {
    return undefined;
  }
  if (!panel.logicModelAsked) {
    panel.logicModelAsked = true;
    loadLogicModel().then(
      (module) => {
        panel.logicModel = module;
        panel.logicModelFailed = undefined;
        panel.logicModelReported = false;
        const nodeId = panel.subjectId();
        if (!panel.isConnected || nodeId === undefined) {
          return;
        }
        for (const feedback of panel.root.querySelectorAll<HTMLElement>("[data-rule-feedback]")) {
          refreshRuleLive(panel, nodeId, feedback.dataset.ruleFeedback ?? "");
        }
        refreshRequiredRuleLive(panel, nodeId);
      },
      (cause: unknown) => {
        panel.logicModelAsked = false;
        panel.logicModelFailed = { at: Date.now(), subject: panel.subjectId() };
        // The rules stay worded as printed formulas; the host hears once per burst.
        if (!panel.logicModelReported) {
          panel.logicModelReported = true;
          panel.dispatchEvent(
            new CustomEvent("datum-error", {
              bubbles: true,
              composed: true,
              detail: { code: "file.unavailable", message: panel.words.text("shell.load.failed.reads"), cause }
            })
          );
        }
      }
    );
  }
  return undefined;
}

/**
 * The line under Required on `nodeId`, where the panel offers its "Required when" rule on the Logic
 * tab (the form's own rules: a mode's are not the Logic workspace's), else `undefined`. The rule as
 * drafted, in the sentence the Logic workspace lists it with (`formRuleSentence`, in the builder's
 * words and with the form's translations, as that workspace words it) once the Logic model has
 * landed; until then, and for a formula it cannot word, "Has a rule" (`requiredRuleLine`).
 */
export function requiredRuleView(
  panel: InspectorInternals,
  controller: BuilderController,
  nodeId: string
): RequiredRuleView | undefined {
  const node = controller.editedNode(nodeId);
  if (panel.ruleSourceValue !== undefined || !panel.primaryValue || !panel.subjectHasRules() || !node) {
    return undefined;
  }
  const descriptor = ruleDescriptorsFor(panel, node.type, nodeId).find((entry) => entry.key === "requiredWhen");
  if (!descriptor) {
    return undefined;
  }
  const state = buildRuleEditorState(descriptor, ruleSourceOf(panel, nodeId, descriptor));
  const ticked = (node.configuration as Record<string, unknown> | undefined)?.required;
  if (state.text.trim() === "") {
    return { line: requiredRuleLine({ text: state.text, ticked, expression: undefined }) };
  }
  const parsed = analyseFormula(panel, nodeId, state.text, true).parsed;
  const logic = logicModelNow(panel);
  const words = panel.wordsFor(undefined);
  const signatures = formulaContext(panel, nodeId).signatures;
  return {
    line: requiredRuleLine({
      text: state.text,
      ticked,
      expression: parsed.ok ? parsed.expression : undefined,
      sentenceOf: logic
        ? (expression) =>
            logic.formRuleSentence(
              controller.snapshot(),
              { componentId: nodeId, ruleKey: descriptor.key, expression, run: state.run },
              {
                ...words,
                translations: controller.translations(),
                translationCatalog: controller.translationCatalog(),
                signatures
              }
            )
        : undefined
    })
  };
}

/**
 * The line under Required put in step in place, without a paint (the Logic model landed, or the
 * rule was typed in the filter's results): what it says and whether the box is described by it.
 * The panel's last markup then no longer says what is shown, so the next paint writes it all.
 */
export function refreshRequiredRuleLive(panel: InspectorInternals, nodeId: string): void {
  const controller = panel.ctrl;
  if (!controller || panel.subjectId() !== nodeId) {
    return;
  }
  const view = requiredRuleView(panel, controller, nodeId);
  if (view && followRequiredRule(panel.root, view.line, panel.wordsFor(undefined))) {
    panel.forgetMarkup();
  }
}

/** Three formulas to try over the form's own fields, for an empty box (drawn as "Try one" chips). */
function ruleExamples(descriptor: RuleDescriptor, fields: readonly FormulaField[]): string[] {
  const choice = fields.find(
    (field) => (field.kind === "choice" || field.kind === "flags" || field.kind === "list") && field.options.length > 0
  );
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

// --- rules editing ----------------------------------------------------

/**
 * The expression a rule holds in the draft: `rules[key]`, or, for a mode's descriptor with a
 * target, that property of the configuration — never `rules`, which the canvas
 * would evaluate against the node itself.
 */
function ruleExpression(
  panel: InspectorInternals,
  nodeId: string,
  rule: string | RuleDescriptor
): Expression | undefined {
  const controller = panel.ctrl;
  const descriptor = typeof rule === "string" ? ruleDescriptorFor(panel, nodeId, rule) : rule;
  if (!controller || !descriptor) {
    return undefined;
  }
  // A rule calling one of the host's plugin functions is read as the formula editor reads it.
  const signatures = formulaSignatures(panel.formulaFunctionsValue);
  if (descriptor.target) {
    return ruleExpressionOf(controller.draftProperty(nodeId, descriptor.target.propertyPath) ?? undefined, signatures);
  }
  return ruleExpressionOf(controller.draftRules(nodeId)?.[descriptor.key as RuleKey], signatures);
}

/** A rule as the draft stores it (a formula string, or the object form), or `undefined` for none. */
function ruleSourceOf(panel: InspectorInternals, nodeId: string, descriptor: RuleDescriptor): unknown {
  const controller = panel.ctrl;
  if (!controller) {
    return undefined;
  }
  if (descriptor.target) {
    return controller.draftProperty(nodeId, descriptor.target.propertyPath) ?? undefined;
  }
  return controller.draftRules(nodeId)?.[descriptor.key as RuleKey];
}

/**
 * Whether a rule is set, as "Show set only" lists it: on (written as a formula, in the draft or
 * in what the author switched on), and whether the draft holds a change to it not yet applied.
 */
export function ruleSetState(
  panel: InspectorInternals,
  nodeId: string,
  descriptor: RuleDescriptor
): { set: boolean; notApplied: boolean } {
  const source = ruleSourceOf(panel, nodeId, descriptor);
  const working = panel.rules(nodeId);
  const on = buildRuleEditorState(descriptor, source, { mode: working.modes.get(descriptor.key) }).mode !== "off";
  return {
    set: on,
    notApplied:
      JSON.stringify(source ?? null) !== JSON.stringify(committedRuleSourceOf(panel, nodeId, descriptor) ?? null)
  };
}

/** A rule as the form holds it, the draft set aside: what the draft is compared with to know a rule changed. */
function committedRuleSourceOf(panel: InspectorInternals, nodeId: string, descriptor: RuleDescriptor): unknown {
  const controller = panel.ctrl;
  if (!controller) {
    return undefined;
  }
  if (descriptor.target) {
    return controller.getProperty(nodeId, descriptor.target.propertyPath) ?? undefined;
  }
  return controller.snapshotNode(nodeId)?.rules?.[descriptor.key as RuleKey];
}

/**
 * Writes one rule into the draft, leaving every other rule on the node untouched: into
 * `rules`, or its target property. `live` marks a keystroke's write (see {@link applyFormulaEdit}).
 */
function writeRule(
  panel: InspectorInternals,
  nodeId: string,
  key: string,
  source: RuleSource | undefined,
  meta: { live?: boolean } = {}
): void {
  const controller = panel.ctrl;
  if (!controller) {
    return;
  }
  const target = ruleDescriptorFor(panel, nodeId, key)?.target;
  if (target) {
    controller.setDraftProperty(nodeId, target.propertyPath, source, meta);
    return;
  }
  controller.setDraftRules(nodeId, withRule(controller.draftRules(nodeId), key as RuleKey, source), meta);
}

/** Where the rule runs as the author has it: the choice made over an empty box, else what the draft says. */
function runFor(panel: InspectorInternals, nodeId: string, key: string): RunScope {
  const chosen = panel.rules(nodeId).runs.get(key);
  if (chosen !== undefined) {
    return chosen;
  }
  const descriptor = ruleDescriptorFor(panel, nodeId, key);
  return descriptor ? ruleRun(ruleSourceOf(panel, nodeId, descriptor)) : "both";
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
function applyFormulaEdit(panel: InspectorInternals, nodeId: string, key: string, text: string): void {
  const working = panel.rules(nodeId);
  const descriptor = ruleDescriptorFor(panel, nodeId, key);
  if (!descriptor) {
    return;
  }
  working.modes.set(key, "formula");
  const next = composeRuleSource(text, runFor(panel, nodeId, key));
  if (next !== undefined) {
    working.runs.delete(key);
  }
  const existing = ruleSourceOf(panel, nodeId, descriptor);
  if (JSON.stringify(next ?? null) === JSON.stringify(existing ?? null)) {
    // The draft already says this (the box was set to what it held): nothing to write.
    return;
  }
  panel.liveRuleWrite = { nodeId, key };
  panel.liveRulePending = { nodeId, key };
  try {
    writeRule(panel, nodeId, key, next, { live: true });
  } finally {
    panel.liveRuleWrite = undefined;
  }
}

/**
 * The author left a rule's box (blur, Enter on a single line, a "Try one" chip): the draft
 * written live is written once more, plainly, so the canvas and every other listener catch
 * up with one change. Nothing to do when no live write is outstanding for that rule.
 */
export function commitFormulaEdit(panel: InspectorInternals, nodeId: string, key: string): void {
  const pending = panel.liveRulePending;
  if (!pending || pending.nodeId !== nodeId || pending.key !== key) {
    return;
  }
  panel.liveRulePending = undefined;
  const descriptor = ruleDescriptorFor(panel, nodeId, key);
  if (!descriptor || !panel.ctrl) {
    return;
  }
  writeRule(panel, nodeId, key, ruleSourceOf(panel, nodeId, descriptor) as RuleSource | undefined);
}

/** The text a rule's box holds now: the draft's rule as the tab opens it. */
function formulaTextOf(panel: InspectorInternals, nodeId: string, key: string): string {
  const descriptor = ruleDescriptorFor(panel, nodeId, key);
  return descriptor ? buildRuleEditorState(descriptor, ruleSourceOf(panel, nodeId, descriptor)).text : "";
}

/** Handles a click inside the Logic tab. Returns false when the click was not ours. */
export function handleRulesClick(panel: InspectorInternals, target: Element, nodeId: string): boolean {
  const modeButton = target.closest<HTMLElement>("[data-rule-mode]");
  if (modeButton) {
    const key = modeButton.dataset.rule ?? "";
    const mode = modeButton.dataset.ruleMode as RuleEditorMode;
    const working = panel.rules(nodeId);
    working.modes.set(key, mode);
    working.open.add(key);
    if (mode === "off") {
      // Switching a rule off clears it, run scope and all.
      working.runs.delete(key);
      writeRule(panel, nodeId, key, undefined);
    }
    panel.paint();
    return true;
  }

  const runButton = target.closest<HTMLElement>("[data-rule-run]");
  if (runButton) {
    const key = runButton.dataset.rule ?? "";
    const run = runButton.dataset.ruleRun as RunScope;
    const working = panel.rules(nodeId);
    const descriptor = ruleDescriptorFor(panel, nodeId, key);
    const next = descriptor ? composeRuleSource(formulaTextOf(panel, nodeId, key), run) : undefined;
    panel.liveRulePending = undefined;
    if (next !== undefined) {
      // The formula carries its scope: a rule that runs on both sides stays as it was written.
      working.runs.delete(key);
      writeRule(panel, nodeId, key, next);
    } else {
      working.runs.set(key, run);
    }
    panel.paint();
    return true;
  }
  return handleFormulaFeedbackClick(panel, target, nodeId);
}

/**
 * Handles a click in the feedback under a formula box: a "Try one" chip, or Retry after the
 * formula editor failed to load. The Rules tab's rules and a Field-tab formula (a PDF template
 * area's) draw the same feedback, so this runs on every tab. Returns false when the click was not ours.
 */
export function handleFormulaFeedbackClick(panel: InspectorInternals, target: Element, nodeId: string): boolean {
  const tryButton = target.closest<HTMLElement>("[data-rule-try]");
  if (tryButton) {
    const key = tryButton.dataset.rule ?? "";
    const example = tryButton.dataset.ruleTry ?? "";
    applyFormulaEdit(panel, nodeId, key, example);
    // The write is live, which paints nothing, so the box (and the editor over it) is set
    // here: the formula is what the author sees next, not only what the draft holds.
    const box = panel.root.querySelector<HTMLTextAreaElement>(
      `textarea[data-rule-formula]${attrSelector("data-rule", key)}`
    );
    const editor = panel.formulaEditors.get(key);
    if (box) {
      box.value = example;
    }
    editor?.editor.setText(example);
    // A click, not a keystroke: the canvas catches up now.
    commitFormulaEdit(panel, nodeId, key);
    if (editor) {
      editor.editor.focus();
    } else {
      box?.focus();
    }
    return true;
  }

  const retryButton = target.closest<HTMLElement>("[data-rule-editor-retry]");
  if (retryButton) {
    panel.formulaEditorLoad = "idle";
    ensureFormulaEditorModule(panel);
    panel.paint();
    return true;
  }
  return false;
}

/** Handles input inside the Logic tab. Returns false when the event was not ours. */
export function handleRulesEdit(panel: InspectorInternals, target: HTMLElement, nodeId: string): boolean {
  const key = target.dataset.rule;
  if (!key || target.dataset.ruleFormula === undefined) {
    return false;
  }
  applyFormulaEdit(panel, nodeId, key, (target as HTMLTextAreaElement).value);
  return true;
}
