/**
 * What holds a Save of the inspector's draft back, and the footer that says so: the controller's
 * problems for the component and what the panel itself could not read, in the order the boxes
 * are drawn, each named for the footer's list and found again in the markup; what keeps Apply
 * from taking the draft; and the footer redrawn alone after a live write. The inspector calls
 * these, handing itself over as an {@link InspectorInternals}; the state they keep is the
 * inspector's.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import { builderText } from "../../logic/builder-texts.js";
import { kernelRegexRisky } from "../../../core/expressions/compile.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import {
  applyBlockers,
  fieldAt,
  inspectorClashNotes,
  inspectorWarnings,
  type InspectorModel,
  type InspectorNotice
} from "../../property-editor/inspector-model.js";
import { RULE_DESCRIPTOR_BY_KEY } from "../../property-editor/rules-model.js";
import { inspectorFooterHtml } from "../shared/properties-panel.js";
import {
  FIELD_FORMULA_PREFIX,
  fieldFormulaDescriptors,
  ruleDescriptorsFor,
  ruleParseProblems
} from "./inspector-rules.js";
import type { InspectorInternals } from "./inspector-shared.js";
import { jsonProblem } from "./inspector-json.js";
import { modeActionReplacesDelete } from "./inspector-mode-parts.js";
import { cssAttrValue } from "../shared/selectors.js";

/**
 * What holds a Save of `nodeId`'s draft back, in the order the panel shows the boxes — the
 * id, then the fields section by section, then the rules — each named for the footer's list:
 * the controller's problems for that component (never another's), and what this panel
 * itself could not read (an expression or a rule whose JSON does not parse, so Save would
 * quietly keep the last one that did).
 */
export function panelProblems(
  panel: InspectorInternals,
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
  const own = controller
    .problemsOf(nodeId)
    .map((problem) => ({ target: problem.target as string, message: problem.message }));
  const local = localProblems(panel, nodeId, model).filter(
    (problem) => !own.some((entry) => entry.target === problem.target)
  );
  const rank = (target: string): number => {
    if (target === "id") {
      return -1;
    }
    if (target === "json") {
      return 2e6;
    }
    if (target.startsWith("rules:")) {
      return 1e6;
    }
    return order.get(target) ?? 1e5;
  };
  return [...own, ...local]
    .sort((a, b) => rank(a.target) - rank(b.target))
    .map((problem) => ({ ...problem, label: problemLabel(panel, problem.target, model) }));
}

/** What keeps Apply from taking `nodeId`'s draft (`applyBlockers`), in the builder's words; empty when Apply is free. */
export function applyBlockersOf(panel: InspectorInternals, nodeId: string): InspectorNotice[] {
  const node = panel.ctrl?.editedNode(nodeId);
  return node ? applyBlockers(node, panel.wordsFor(undefined)) : [];
}

/** The advice under Label for `nodeId` as drafted (`inspectorWarnings`): never blocking, never counted. */
export function warningsOf(panel: InspectorInternals, nodeId: string): InspectorNotice[] {
  const node = panel.ctrl?.editedNode(nodeId);
  return node ? inspectorWarnings(node, panel.wordsFor(undefined)) : [];
}

/**
 * The notes under the boxes of `nodeId` as drafted where two settings clash (`inspectorClashNotes`):
 * advice, never blocking, never counted, and never among the panel's problems.
 */
export function clashNotesOf(panel: InspectorInternals, nodeId: string): InspectorNotice[] {
  const node = panel.ctrl?.editedNode(nodeId);
  return node ? inspectorClashNotes(node, panel.wordsFor(undefined)) : [];
}

/** The Pattern the draft of `nodeId` holds when it is of a catastrophic shape (`kernelRegexRisky`), else `undefined`. */
export function riskyPatternOf(panel: InspectorInternals, nodeId: string): string | undefined {
  const pattern = (panel.ctrl?.editedNode(nodeId)?.configuration as { pattern?: unknown } | undefined)?.pattern;
  return typeof pattern === "string" && pattern !== "" && kernelRegexRisky(pattern) ? pattern : undefined;
}

/** What this panel could not read for `nodeId`: expression boxes and rule JSON that do not parse. */
export function localProblems(
  panel: InspectorInternals,
  nodeId: string,
  model: InspectorModel | undefined
): Array<{ target: string; message: string }> {
  const out: Array<{ target: string; message: string }> = [];
  for (const [path, message] of panel.expressions(nodeId).errors) {
    out.push({ target: path, message });
  }
  if (model && (panel.subjectHasRules() || fieldFormulaDescriptors(panel, nodeId).length > 0)) {
    // A rule the draft changed whose formula does not parse, read with the functions
    // the host wired; the controller reports the same for `rules[key]`, and wins on a shared target.
    for (const [key, message] of ruleParseProblems(panel, nodeId)) {
      // A Field tab formula is addressed by its property, as the tree owner's problems about it are.
      out.push({
        target: key.startsWith(FIELD_FORMULA_PREFIX) ? key.slice(FIELD_FORMULA_PREFIX.length) : `rules:${key}`,
        message
      });
    }
  }
  // What Apply cannot take: a Pattern that is no regular expression, a minimum above
  // its maximum. Each sits under its box like any problem; these alone also disable Apply.
  const blockers = model !== undefined ? applyBlockersOf(panel, nodeId) : [];
  for (const blocker of blockers) {
    out.push({ target: blocker.fieldId, message: blocker.message });
  }
  // A Pattern box whose text repeats a repeat (or a back-reference) can take very long on some answers; the
  // runtime and the sandbox do not run it unless the host allows risky patterns (`kernelRegexRisky`).
  // A Pattern that does not compile at all says that alone.
  const risky =
    model !== undefined && !blockers.some((blocker) => blocker.fieldId === "pattern")
      ? riskyPatternOf(panel, nodeId)
      : undefined;
  if (risky !== undefined) {
    out.push({
      target: "pattern",
      message: builderText("field.pattern.risky", { pattern: risky }, panel.wordsFor(undefined))
    });
  }
  // JSON typed in the JSON view that does not apply: the draft holds the last that did.
  const json = jsonProblem(panel, nodeId);
  if (json) {
    out.push({
      target: "json",
      message:
        json.line !== undefined
          ? panel.words.text("panel.json.problem", { line: json.line, column: json.column ?? 0, message: json.message })
          : json.message
    });
  }
  return out;
}

/** What the footer's list calls the box a problem sits under: "ID", the field's label, "Rules · Visible when". */
function problemLabel(panel: InspectorInternals, target: string, model: InspectorModel | undefined): string {
  if (target === "id") {
    return panel.words.text("inspector.id");
  }
  if (target === "json") {
    return panel.words.text("panel.problem.json");
  }
  if (target === "identity.id") {
    return panel.words.text("identity.formId");
  }
  if (target === "identity.version") {
    return panel.words.text("identity.version");
  }
  if (target.startsWith("rules:")) {
    const key = target.slice("rules:".length);
    if (key.startsWith(FIELD_FORMULA_PREFIX)) {
      const path = key.slice(FIELD_FORMULA_PREFIX.length);
      return fieldAt(model, path)?.label ?? path;
    }
    // A mode's own name for the rule first; the plain list leaves out the rules only some components show.
    const descriptor =
      (model ? ruleDescriptorsFor(panel, model.nodeType).find((entry) => entry.key === key) : undefined) ??
      RULE_DESCRIPTOR_BY_KEY.get(key);
    return panel.words.text("panel.problem.rules", { label: descriptor?.label ?? key });
  }
  return fieldAt(model, target)?.label ?? target;
}

/** The box a problem is about, in the markup as it stands. */
export function problemElement(panel: InspectorInternals, target: string): HTMLElement | null {
  if (target === "id") {
    return panel.root.querySelector<HTMLElement>('input[data-prop="id"]');
  }
  if (target === "json") {
    return panel.jsonViewer?.viewer.contentDom ?? panel.root.querySelector<HTMLElement>("textarea[data-json-edit]");
  }
  if (target === "identity.id" || target === "identity.version") {
    return panel.root.querySelector<HTMLElement>(`input[data-identity-field="${target.slice("identity.".length)}"]`);
  }
  if (target.startsWith("rules:")) {
    const rule = target.slice("rules:".length);
    const key = cssAttrValue(rule);
    // The box first (the editor over it, else the textarea); a rule that is off has only its pills.
    return (
      panel.formulaEditors.get(rule)?.editor.contentDom ??
      panel.root.querySelector<HTMLElement>(`textarea[data-rule-formula][data-rule="${key}"]`) ??
      panel.root.querySelector<HTMLElement>(`details[data-rule-section="${key}"] button[data-rule-mode]`)
    );
  }
  const path = cssAttrValue(target);
  // A formula drawn in the Field tab is addressed by its property: the editor over it, else its textarea.
  const formula =
    panel.formulaEditors.get(`${FIELD_FORMULA_PREFIX}${target}`)?.editor.contentDom ??
    panel.root.querySelector<HTMLElement>(
      `textarea[data-rule-formula][data-rule="${cssAttrValue(`${FIELD_FORMULA_PREFIX}${target}`)}"]`
    );
  if (formula) {
    return formula;
  }
  return panel.root.querySelector<HTMLElement>(
    `input[data-prop="${path}"]:not([type="file"]), select[data-prop="${path}"], textarea[data-prop="${path}"]`
  );
}

/** Redraws the footer alone (Apply, Discard, Not applied, the problem summary) after a live write. */
export function refreshFooterLive(panel: InspectorInternals, nodeId: string): void {
  const controller = panel.ctrl;
  if (!controller) {
    return;
  }
  const footer = panel.root.querySelector<HTMLElement>(".inspector-footer");
  if (footer) {
    const node = controller.editedNode(nodeId);
    const problems = panelProblems(panel, controller, nodeId, controller.inspectorModel(nodeId));
    if (problems.length < 2) {
      panel.problemListOpen = false;
    }
    const wasHidden = footer.hidden;
    footer.outerHTML = footerHtml(panel, controller, nodeId, node, nodeId === controller.rootId(), problems);
    panel.footerRedrawn = true;
    // On a phone the first keystroke brings the footer up over the body's foot: the box typed in
    // there stays whole in view.
    if (wasHidden && panel.root.querySelector<HTMLElement>(".inspector-footer")?.hidden === false) {
      (panel.root.activeElement as Partial<HTMLElement> | null)?.scrollIntoView?.({ block: "nearest" });
    }
  }
}

/** Whether the panel is on the shell's phone tier, which the shell says with `data-phone` on the panel. */
export function onPhone(panel: InspectorInternals): boolean {
  return panel.hasAttribute("data-phone");
}

/**
 * Whether the panel offers Delete for what it shows: not for the root, a fixed node, or where a
 * mode's button stands in for Delete ("Take it off this step"), which is then the selection's Delete.
 */
export function subjectDeletable(
  panel: InspectorInternals,
  controller: BuilderController | undefined,
  node: ComponentNode | undefined,
  isRoot: boolean
): boolean {
  return !!controller && !isRoot && !!node && !controller.isFixedNode(node.id) && !modeActionReplacesDelete(panel);
}

/** The footer under the panel: Discard / Apply with the summary of what holds Apply back. */
export function footerHtml(
  panel: InspectorInternals,
  controller: BuilderController | undefined,
  committedId: string | undefined,
  node: ComponentNode | undefined,
  isRoot: boolean,
  problems: Array<{ target: string; label: string; message: string }>
): string {
  const dirty = !!controller?.hasPendingChanges(committedId);
  panel.footerDirty = dirty;
  const phone = onPhone(panel);
  return inspectorFooterHtml({
    hasSelection: !!node,
    dirty,
    // On a phone Delete is the ⋯ menu's last item, not the footer's.
    deletable: !phone && subjectDeletable(panel, controller, node, isRoot),
    phone,
    problems,
    problemsOpen: panel.problemListOpen,
    // The one exception to "never disable Save for a problem": Apply is disabled while a value it cannot take is in a box.
    applyBlocked: committedId !== undefined && applyBlockersOf(panel, committedId).length > 0,
    words: panel.wordsFor(undefined)
  });
}
