/**
 * The inspector's formulas: the Logic tab's rules and a field's own formula boxes. Which rules a
 * component offers, how each is drawn (its mode, its "Reads as" line, its notes and examples),
 * what an edit writes, the checks redrawn live as the author types, and the CodeMirror editors
 * mounted over the boxes once their chunk is in. The inspector holds one of these and draws and
 * binds it; what it reads of the inspector is an {@link InspectorRulesHost}.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import { BuilderWords, builderText, type BuilderTextOptions } from "../../logic/builder-texts.js";
import type { NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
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
import type { BuilderModeRules, BuilderModeWays } from "../builder-modes.js";
import { ruleExpression as ruleExpressionOf, ruleRun, ruleText } from "../../property-editor/rule-source.js";
import { formulaFieldsOf, type FormulaField } from "../../formula/formula-fields.js";
import { formulaEditorState, type FormulaEditorState } from "../../formula/formula-textarea.js";
import { loadFormulaEditor, type FormulaEditorModule } from "../../formula/formula-editor-loader.js";
import type { CodeMirrorFormulaEditor } from "../../formula/formula-editor.js";
import { FORMULA_SNIPPETS, feelName, formulaFunctionRows, formulaSignatures, pluginSnippets, type FormulaFunctionRow } from "../../formula/feel-functions.js";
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
import { extractDependencies } from "../../../rules/dependencies/dependency-extractor.js";
import type { FormulaFunctionsSource } from "./panel-shared.js";
import type { DatumBuilderPropertiesElement } from "./inspector-element.js";
import type { RulesWorkingState } from "./inspector-shared.js";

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

/** A `formula` control's rule key is this plus its property path, so it never collides with a rule's name. */
export const FIELD_FORMULA_PREFIX = "field:";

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

/** What the formulas read of the inspector; see {@link InspectorRules}. */
export interface InspectorRulesHost {
  /** The inspector itself: the element events go out on, and its formula reference link. */
  readonly inspector: DatumBuilderPropertiesElement;
  readonly root: ShadowRoot;
  readonly ctrl: BuilderController | undefined;
  readonly words: BuilderWords;
  readonly primaryValue: boolean;
  readonly ruleSourceValue: BuilderModeRules | undefined;
  readonly formulaFunctionsValue: FormulaFunctionsSource | undefined;
  /** Where the editor's chunk stands: the inspector's, so its paint and its tests read it. */
  formulaEditorLoad: "idle" | "loading" | "ready" | "failed";
  wordsFor(fallbackLocale: string | undefined): BuilderTextOptions;
  subjectId(): string | undefined;
  rules(nodeId: string): RulesWorkingState;
  paint(): void;
  afterPress(run: () => void): void;
  refreshFooterLive(nodeId: string): void;
}

/** The formulas of one inspector; see the module's comment. */
export class InspectorRules {
  public constructor(private readonly host: InspectorRulesHost) {}

  /**
   * The formula editors over the Logic tab's boxes while they are on screen, by rule key. Every
   * paint replaces the panel's markup, so they are lifted out before a paint and put back after
   * it (see {@link mountFormulaEditors}), the way the JSON view's editor is: the same editor,
   * so the caret, the undo and the suggestions stay while the same node stays in view.
   */
  public formulaEditors = new Map<string, MountedFormulaEditor>();
  private formulaModule: FormulaEditorModule | undefined;
  /** What a formula on the subject may read, computed once per paint (see {@link formulaContext}). */
  public formulaContextMemo: { nodeId: string | undefined; context: FormulaContext } | undefined;
  /**
   * The rule this panel is writing to the draft from a keystroke in its box, for the length of
   * that write: its own `change` arrives while it is set, and is refreshed in place rather than
   * painted (see {@link applyFormulaEdit} and {@link onControllerChange}).
   */
  public liveRuleWrite: { nodeId: string; key: string } | undefined;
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
   * The rules a node of `nodeType` offers on the Rules tab, from the source or the engine's
   * own. Given the node, "Required when" is offered only where the fold reads it
   * ({@link requiredWhenGap}) — unless the node already carries one, which stays on the tab
   * under a note saying it is never enforced, so the author can see it and take it off.
   */
  public ruleDescriptorsFor(nodeType: string, nodeId?: string): readonly RuleDescriptor[] {
    if (this.host.ruleSourceValue) {
      return this.host.ruleSourceValue.descriptors(nodeType);
    }
    const controller = this.host.ctrl;
    const node = controller && nodeId !== undefined ? controller.editedNode(nodeId) : undefined;
    if (!controller || !node || nodeId === undefined) {
      return applicableRuleDescriptors(nodeType);
    }
    const rules = controller.draftRules(nodeId);
    const read = requiredWhenGap(controller, node, nodeId, this.host.wordsFor(undefined)) === undefined;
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
    const type = this.host.ctrl?.editedNode(nodeId)?.type;
    return (type !== undefined ? this.ruleDescriptorsFor(type, nodeId).find((entry) => entry.key === key) : undefined) ?? RULE_DESCRIPTOR_BY_KEY.get(key);
  }

  /**
   * The formula boxes the Field tab itself draws (`formula` controls, such as a PDF area's
   * "Filled from" formula), each as a rule descriptor addressed by `field:<propertyPath>` and
   * written to that property: the Rules tab's editor, feedback and live draft seam serve them
   * unchanged. Empty for a node whose model has none.
   */
  public fieldFormulaDescriptors(nodeId: string): readonly RuleDescriptor[] {
    const model = this.host.ctrl?.inspectorModel(nodeId);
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
  public fieldFormulaViews(controller: BuilderController, nodeId: string): Map<string, FormulaFieldView> {
    const out = new Map<string, FormulaFieldView>();
    const descriptors = this.fieldFormulaDescriptors(nodeId);
    if (descriptors.length === 0) {
      return out;
    }
    const working = this.host.rules(nodeId);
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
      editorFailed: this.host.formulaEditorLoad === "failed",
      words: this.host.wordsFor(context.locale)
    };
  }

  /** The mode's ways out of `nodeId` (a journey's step), which its Logic tab lists. */
  public waysOf(nodeId: string | undefined): BuilderModeWays | undefined {
    return nodeId !== undefined ? this.host.ruleSourceValue?.ways?.(nodeId) : undefined;
  }

  // --- the Logic tab's formula editors -----------------------------------------------------

  /** Takes down every formula editor: the panel draws no body, or has left the page. */
  public unmountFormulaEditors(): void {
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
  public liftFormulaEditors(): Map<string, LiftedFormulaEditor> {
    const lifted = new Map<string, LiftedFormulaEditor>();
    const active = this.host.root.activeElement;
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
  public mountFormulaEditors(nodeId: string | undefined, lifted: Map<string, LiftedFormulaEditor>): void {
    const boxes = [...this.host.root.querySelectorAll<HTMLTextAreaElement>("textarea[data-rule-formula]")];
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
    if (this.host.formulaEditorLoad !== "ready" || !this.formulaModule) {
      this.ensureFormulaEditorModule();
      return;
    }
    const host = box.ownerDocument.createElement("div");
    host.className = "rule-formula-editor";
    host.dataset.ruleFormulaEditor = key;
    box.insertAdjacentElement("afterend", host);
    const hadFocus = this.host.root.activeElement === box;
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
      ...(this.host.inspector.formulaReferenceHref !== undefined ? { referenceHref: this.host.inspector.formulaReferenceHref } : {}),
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
          this.host.afterPress(() => this.commitFormulaEdit(nodeId, key));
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
    if (this.host.formulaEditorLoad !== "idle") {
      return;
    }
    this.host.formulaEditorLoad = "loading";
    loadFormulaEditor().then(
      (module) => {
        this.formulaModule = module;
        this.host.formulaEditorLoad = "ready";
        try {
          if (this.host.inspector.isConnected) {
            this.mountFormulaEditors(this.host.subjectId(), new Map());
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
    this.host.formulaEditorLoad = "failed";
    this.host.paint();
    this.host.inspector.dispatchEvent(new CustomEvent("datum-error", { bubbles: true, composed: true, detail: { code: "file.unavailable", message: this.host.words.text("shell.load.failed.formula"), cause } }));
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
    const controller = this.host.ctrl;
    const registry = this.host.formulaFunctionsValue;
    const functions = formulaFunctionRows(registry);
    const signatures = formulaSignatures(registry);
    const locale = controller?.currentLocale() ?? "en";
    let fields: FormulaField[] = [];
    const source = this.host.ruleSourceValue;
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

  /** The tab's view of every rule: the draft's rule with the working copy laid over it, its problems, its words. */
  public rulesTabOptions(controller: BuilderController, nodeId: string, componentType: string) {
    const working = this.host.rules(nodeId);
    const context = this.formulaContext(nodeId);
    const words = this.host.wordsFor(context.locale);
    // Only the rules that can take effect on this component (the form root gets the three
    // that cascade; a mode's node the ones its source offers); a rule authored under any
    // other key is left exactly as it is.
    const states: RuleView[] = this.ruleDescriptorsFor(componentType, nodeId).map((descriptor) => this.ruleView(controller, nodeId, descriptor, working, context));
    const source = this.host.ruleSourceValue;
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
      openInLogic: source === undefined && this.host.primaryValue,
      editorFailed: this.host.formulaEditorLoad === "failed",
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
  public ruleParseProblems(nodeId: string): Map<string, string> {
    const controller = this.host.ctrl;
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
    const source = this.host.ruleSourceValue;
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
          message: this.host.words.text("rules.note.browserOnly", { path: hostPath }),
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
            { message: this.host.words.text("rules.note.neverWorked"), severity: "warning" }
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
  public refreshRuleLive(nodeId: string, key: string): void {
    const controller = this.host.ctrl;
    const descriptor = this.ruleDescriptorFor(nodeId, key);
    if (!controller || !descriptor || this.host.subjectId() !== nodeId) {
      return;
    }
    const quoted = key.replace(/["\\]/g, "\\$&");
    const context = this.formulaContext(nodeId);
    const view = this.ruleView(controller, nodeId, descriptor, this.host.rules(nodeId), context);
    const options: RuleHtmlOptions = key.startsWith(FIELD_FORMULA_PREFIX)
      ? this.fieldFormulaOptions(controller, nodeId, descriptor, view, context)
      : {
          error: this.ruleSaveProblems(controller, nodeId).get(key) ?? view.problem,
          notes: this.ruleNotes(controller, nodeId).get(key),
          openInLogic: this.host.ruleSourceValue === undefined && this.host.primaryValue,
          editorFailed: this.host.formulaEditorLoad === "failed",
          words: this.host.wordsFor(context.locale)
        };
    const feedback = this.host.root.querySelector<HTMLElement>(`[data-rule-feedback="${quoted}"]`);
    if (feedback) {
      feedback.innerHTML = ruleFeedbackHtml(view, options);
    }
    const box = this.host.root.querySelector<HTMLTextAreaElement>(`textarea[data-rule-formula][data-rule="${quoted}"]`);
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
    this.host.refreshFooterLive(nodeId);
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
    if (failed && failed.subject === this.host.subjectId() && Date.now() - failed.at < LOGIC_MODEL_RETRY_MS) {
      return undefined;
    }
    if (!this.logicModelAsked) {
      this.logicModelAsked = true;
      loadLogicModel().then(
        (module) => {
          this.logicModel = module;
          this.logicModelFailed = undefined;
          this.logicModelReported = false;
          const nodeId = this.host.subjectId();
          if (!this.host.inspector.isConnected || nodeId === undefined) {
            return;
          }
          for (const feedback of this.host.root.querySelectorAll<HTMLElement>("[data-rule-feedback]")) {
            this.refreshRuleLive(nodeId, feedback.dataset.ruleFeedback ?? "");
          }
        },
        (cause: unknown) => {
          this.logicModelAsked = false;
          this.logicModelFailed = { at: Date.now(), subject: this.host.subjectId() };
          // The rules stay worded as printed formulas; the host hears once per burst.
          if (!this.logicModelReported) {
            this.logicModelReported = true;
            this.host.inspector.dispatchEvent(new CustomEvent("datum-error", { bubbles: true, composed: true, detail: { code: "file.unavailable", message: this.host.words.text("shell.load.failed.reads"), cause } }));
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

  // --- rules editing ----------------------------------------------------

  /**
   * The expression a rule holds in the draft: `rules[key]`, or, for a mode's descriptor with a
   * target, that property of the configuration — never `rules`, which the canvas
   * would evaluate against the node itself.
   */
  private ruleExpression(nodeId: string, rule: string | RuleDescriptor): Expression | undefined {
    const controller = this.host.ctrl;
    const descriptor = typeof rule === "string" ? this.ruleDescriptorFor(nodeId, rule) : rule;
    if (!controller || !descriptor) {
      return undefined;
    }
    // A rule calling one of the host's plugin functions is read as the formula editor reads it.
    const signatures = formulaSignatures(this.host.formulaFunctionsValue);
    if (descriptor.target) {
      return ruleExpressionOf(controller.draftProperty(nodeId, descriptor.target.propertyPath) ?? undefined, signatures);
    }
    return ruleExpressionOf(controller.draftRules(nodeId)?.[descriptor.key as RuleKey], signatures);
  }

  /** A rule as the draft stores it (a formula string, or the object form), or `undefined` for none. */
  private ruleSourceOf(nodeId: string, descriptor: RuleDescriptor): unknown {
    const controller = this.host.ctrl;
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
    const controller = this.host.ctrl;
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
    const controller = this.host.ctrl;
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
    const chosen = this.host.rules(nodeId).runs.get(key);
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
    const working = this.host.rules(nodeId);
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
   * The author left a rule's box (blur, Enter on a single line, a "Try one" chip): the draft
   * written live is written once more, plainly, so the canvas and every other listener catch
   * up with one change. Nothing to do when no live write is outstanding for that rule.
   */
  public commitFormulaEdit(nodeId: string, key: string): void {
    const pending = this.liveRulePending;
    if (!pending || pending.nodeId !== nodeId || pending.key !== key) {
      return;
    }
    this.liveRulePending = undefined;
    const descriptor = this.ruleDescriptorFor(nodeId, key);
    if (!descriptor || !this.host.ctrl) {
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
  public handleRulesClick(target: Element, nodeId: string): boolean {
    const modeButton = target.closest<HTMLElement>("[data-rule-mode]");
    if (modeButton) {
      const key = modeButton.dataset.rule ?? "";
      const mode = modeButton.dataset.ruleMode as RuleEditorMode;
      const working = this.host.rules(nodeId);
      working.modes.set(key, mode);
      working.open.add(key);
      if (mode === "off") {
        // Switching a rule off clears it, run scope and all.
        working.runs.delete(key);
        this.writeRule(nodeId, key, undefined);
      }
      this.host.paint();
      return true;
    }

    const runButton = target.closest<HTMLElement>("[data-rule-run]");
    if (runButton) {
      const key = runButton.dataset.rule ?? "";
      const run = runButton.dataset.ruleRun as RunScope;
      const working = this.host.rules(nodeId);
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
      this.host.paint();
      return true;
    }
    return this.handleFormulaFeedbackClick(target, nodeId);
  }

  /**
   * Handles a click in the feedback under a formula box: a "Try one" chip, or Retry after the
   * formula editor failed to load. The Rules tab's rules and a Field-tab formula (a PDF template
   * area's) draw the same feedback, so this runs on every tab. Returns false when the click was not ours.
   */
  public handleFormulaFeedbackClick(target: Element, nodeId: string): boolean {
    const tryButton = target.closest<HTMLElement>("[data-rule-try]");
    if (tryButton) {
      const key = tryButton.dataset.rule ?? "";
      const example = tryButton.dataset.ruleTry ?? "";
      this.applyFormulaEdit(nodeId, key, example);
      // The write is live, which paints nothing, so the box (and the editor over it) is set
      // here: the formula is what the author sees next, not only what the draft holds.
      const box = this.host.root.querySelector<HTMLTextAreaElement>(`textarea[data-rule-formula][data-rule="${key.replace(/["\\]/g, "\\$&")}"]`);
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
      this.host.formulaEditorLoad = "idle";
      this.ensureFormulaEditorModule();
      this.host.paint();
      return true;
    }
    return false;
  }

  /** Handles input inside the Logic tab. Returns false when the event was not ours. */
  public handleRulesEdit(target: HTMLElement, nodeId: string): boolean {
    const key = target.dataset.rule;
    if (!key || target.dataset.ruleFormula === undefined) {
      return false;
    }
    this.applyFormulaEdit(nodeId, key, (target as HTMLTextAreaElement).value);
    return true;
  }

}
