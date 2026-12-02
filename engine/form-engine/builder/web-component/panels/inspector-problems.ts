/**
 * What holds a Save of the inspector's draft back, and the footer that says so: the controller's
 * problems for the component and what the panel itself could not read, in the order the boxes
 * are drawn, each named for the footer's list and found again in the markup; what keeps Apply
 * from taking the draft; and the footer redrawn alone after a live write. The inspector holds
 * one of these; what it reads of the inspector is an {@link InspectorProblemsHost}.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import { BuilderWords, builderText, type BuilderTextOptions } from "../../logic/builder-texts.js";
import { kernelRegexRisky } from "../../../core/expressions/compile.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import {
  applyBlockers,
  inspectorWarnings,
  type InspectorModel,
  type InspectorNotice
} from "../../property-editor/inspector-model.js";
import { inspectorFooterHtml } from "../builder-shared.js";
import { FIELD_FORMULA_PREFIX, type InspectorRules } from "./inspector-rules.js";
import type { ExpressionWorkingState } from "./inspector-shared.js";
import type { InspectorJson } from "./inspector-json.js";
import type { InspectorModeParts } from "./inspector-mode-parts.js";

/** What the problems and the footer read of the inspector; see {@link InspectorProblems}. */
export interface InspectorProblemsHost {
  readonly root: ShadowRoot;
  readonly ctrl: BuilderController | undefined;
  readonly words: BuilderWords;
  /** The helpers whose boxes have problems of their own: the formulas, the JSON view, the mode's buttons. */
  readonly rulesTab: InspectorRules;
  readonly jsonView: InspectorJson;
  readonly modeParts: InspectorModeParts;
  wordsFor(fallbackLocale: string | undefined): BuilderTextOptions;
  expressions(nodeId: string): ExpressionWorkingState;
  subjectHasRules(): boolean;
}

/** The problems and the footer of one inspector; see the module's comment. */
export class InspectorProblems {
  public constructor(private readonly host: InspectorProblemsHost) {}

  /** Whether the footer's list of problems is open (the count opens it when there are several). */
  public problemListOpen = false;

  /**
   * What holds a Save of `nodeId`'s draft back, in the order the panel shows the boxes — the
   * id, then the fields section by section, then the rules — each named for the footer's list:
   * the controller's problems for that component (never another's), and what this panel
   * itself could not read (an expression or a rule whose JSON does not parse, so Save would
   * quietly keep the last one that did).
   */
  public panelProblems(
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
  public applyBlockersOf(nodeId: string): InspectorNotice[] {
    const node = this.host.ctrl?.editedNode(nodeId);
    return node ? applyBlockers(node, this.host.wordsFor(undefined)) : [];
  }

  /** The advice under Label for `nodeId` as drafted (`inspectorWarnings`): never blocking, never counted. */
  public warningsOf(nodeId: string): InspectorNotice[] {
    const node = this.host.ctrl?.editedNode(nodeId);
    return node ? inspectorWarnings(node, this.host.wordsFor(undefined)) : [];
  }

  /** The Pattern the draft of `nodeId` holds when it is of a catastrophic shape (`kernelRegexRisky`), else `undefined`. */
  public riskyPatternOf(nodeId: string): string | undefined {
    const pattern = (this.host.ctrl?.editedNode(nodeId)?.configuration as { pattern?: unknown } | undefined)?.pattern;
    return typeof pattern === "string" && pattern !== "" && kernelRegexRisky(pattern) ? pattern : undefined;
  }

  /** What this panel could not read for `nodeId`: expression boxes and rule JSON that do not parse. */
  public localProblems(nodeId: string, model: InspectorModel | undefined): Array<{ target: string; message: string }> {
    const out: Array<{ target: string; message: string }> = [];
    for (const [path, message] of this.host.expressions(nodeId).errors) {
      out.push({ target: path, message });
    }
    if (model && (this.host.subjectHasRules() || this.host.rulesTab.fieldFormulaDescriptors(nodeId).length > 0)) {
      // A rule the draft changed whose formula does not parse, read with the functions
      // the host wired; the controller reports the same for `rules[key]`, and wins on a shared target.
      for (const [key, message] of this.host.rulesTab.ruleParseProblems(nodeId)) {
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
      out.push({ target: "pattern", message: builderText("field.pattern.risky", { pattern: risky }, this.host.wordsFor(undefined)) });
    }
    // JSON typed in the JSON view that does not apply: the draft holds the last that did.
    const json = this.host.jsonView.jsonProblem(nodeId);
    if (json) {
      out.push({ target: "json", message: json.line !== undefined ? this.host.words.text("panel.json.problem", { line: json.line, column: json.column ?? 0, message: json.message }) : json.message });
    }
    return out;
  }

  /** What the footer's list calls the box a problem sits under: "ID", the field's label, "Rules · Visible when". */
  private problemLabel(target: string, model: InspectorModel | undefined): string {
    if (target === "id") {
      return this.host.words.text("inspector.id");
    }
    if (target === "json") {
      return this.host.words.text("panel.problem.json");
    }
    if (target === "identity.id") {
      return this.host.words.text("identity.formId");
    }
    if (target === "identity.version") {
      return this.host.words.text("identity.version");
    }
    if (target.startsWith("rules:")) {
      const key = target.slice("rules:".length);
      if (key.startsWith(FIELD_FORMULA_PREFIX)) {
        const path = key.slice(FIELD_FORMULA_PREFIX.length);
        return model?.sections.flatMap((section) => section.fields).find((field) => field.propertyPath === path)?.label ?? path;
      }
      const descriptor = model ? this.host.rulesTab.ruleDescriptorsFor(model.nodeType).find((entry) => entry.key === key) : undefined;
      return this.host.words.text("panel.problem.rules", { label: descriptor?.label ?? key });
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
  public problemElement(target: string): HTMLElement | null {
    const quote = (value: string): string => value.replace(/["\\]/g, "\\$&");
    if (target === "id") {
      return this.host.root.querySelector<HTMLElement>('input[data-prop="id"]');
    }
    if (target === "json") {
      return this.host.jsonView.jsonViewer?.viewer.contentDom ?? this.host.root.querySelector<HTMLElement>("textarea[data-json-edit]");
    }
    if (target === "identity.id" || target === "identity.version") {
      return this.host.root.querySelector<HTMLElement>(`input[data-identity-field="${target.slice("identity.".length)}"]`);
    }
    if (target.startsWith("rules:")) {
      const rule = target.slice("rules:".length);
      const key = quote(rule);
      // The box first (the editor over it, else the textarea); a rule that is off has only its pills.
      return (
        this.host.rulesTab.formulaEditors.get(rule)?.editor.contentDom ??
        this.host.root.querySelector<HTMLElement>(`textarea[data-rule-formula][data-rule="${key}"]`) ??
        this.host.root.querySelector<HTMLElement>(`details[data-rule-section="${key}"] button[data-rule-mode]`)
      );
    }
    const path = quote(target);
    // A formula drawn in the Field tab is addressed by its property: the editor over it, else its textarea.
    const formula = this.host.rulesTab.formulaEditors.get(`${FIELD_FORMULA_PREFIX}${target}`)?.editor.contentDom ?? this.host.root.querySelector<HTMLElement>(`textarea[data-rule-formula][data-rule="${quote(`${FIELD_FORMULA_PREFIX}${target}`)}"]`);
    if (formula) {
      return formula;
    }
    return this.host.root.querySelector<HTMLElement>(`input[data-prop="${path}"]:not([type="file"]), select[data-prop="${path}"], textarea[data-prop="${path}"]`);
  }

  /** Whether the footer as last drawn showed the draft as waiting to be applied. */
  public footerDirty: boolean | undefined;
  /** Whether the footer was redrawn in place since the panel's markup was last written (see {@link render}). */
  public footerRedrawn = false;

  /** Redraws the footer alone (Apply, Discard, Not applied, the problem summary) after a live write. */
  public refreshFooterLive(nodeId: string): void {
    const controller = this.host.ctrl;
    if (!controller) {
      return;
    }
    const footer = this.host.root.querySelector<HTMLElement>(".inspector-footer");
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
  public footerHtml(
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
      deletable: !!controller && !isRoot && !!node && !controller.isFixedNode(node.id) && !this.host.modeParts.modeActionReplacesDelete(),
      problems,
      problemsOpen: this.problemListOpen,
      // The one exception to "never disable Save for a problem": Apply is disabled while a value it cannot take is in a box.
      applyBlocked: committedId !== undefined && this.applyBlockersOf(committedId).length > 0,
      words: this.host.wordsFor(undefined)
    });
  }

}
