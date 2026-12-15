import { kernelRuleExpression } from "../expressions/compile.js";
import { kernelParseFormula } from "../expressions/formula.js";
import type { ComponentNode } from "../schema/types.js";
import { kernelReadFlag } from "../state/semantic-state.js";
import { kernelFoldRequiredReadsHost, kernelFoldVisibilityReadsHost } from "../state/submittable-fold.js";
import { collectionPathOf } from "../tree/data-scope.js";
import { kernelExprReadsHost } from "../rules/evaluator/evaluator.js";
import type { JourneyDiagnosis } from "./journey-diagnostic-context.js";
import { FORMULA_SIGNATURES, ancestorsOf, ruleOf, type TreeIndex } from "./journey-diagnostic-reading.js";

/**
 * Whether and how the form requires a component's answer, and whether it can be shown: what the
 * checks of fields on no page, hidden fields and calculations read, as the fold reads them.
 */

/**
 * Whether a value is an empty answer for a component of `type`: the reading of `isEmptyValue`
 * (`validation/core/field-constraints.ts`) and the kernel's `kernelIsEmptyValue` (which lives
 * in `schema/answer-kinds.ts` and the kernel re-exports), which decide
 * `required` on both sides — anything but `true` on a checkbox, blank text and an empty list are
 * empty, a `0` is not. Mirrored here rather than imported: the validation layer imports the core, and
 * the diagnostics are a chunk of their own. `journey-diagnostics.test.ts` pins that the three
 * agree.
 */
export function journeyEmptyAnswer(value: unknown, type: string): boolean {
  if (type === "checkbox") {
    return value !== true;
  }
  if (type === "checkboxes") {
    return (
      value === null ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      !Object.values(value as Record<string, unknown>).some((entry) => entry === true)
    );
  }
  if (value === undefined || value === null) {
    return true;
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    return true;
  }
  if (typeof value === "string") {
    return value.trim().length === 0;
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  return false;
}

/**
 * Whether the form requires a node's answer (Required, or a Required-when rule,
 * read by truthiness as the fold reads it — `requiredWhen: null` is no rule).
 */
export function requiresOwnAnswer(node: ComponentNode): "static" | "rule" | undefined {
  if (kernelReadFlag(node.configuration, "required")) {
    return "static";
  }
  return node.rules && node.rules.requiredWhen ? "rule" : undefined;
}

/**
 * How a required field's `rules.defaultValue` answers it. A literal that is not empty for the
 * node's type answers it outright: the browser seeds the default and submits it unchanged, so
 * the form's rule is met without asking. A default worked out from other answers (a path, a
 * calculation) answers it only when that comes to a non-empty value, which the definition
 * alone cannot tell — a `host.` path with no host, a path to an unanswered field, seed
 * nothing — so it does not lift the requirement. No default, or an empty literal (`false` on
 * a checkbox, blank text, an empty list, as `isEmptyValue` reads an answer), answers nothing.
 */
export function defaultAnswer(node: ComponentNode): "literal" | "derived" | undefined {
  // A literal is read as written, whatever it holds (a flags object for a checkbox group is
  // seeded as is), so it is not held to the evaluable shape the way a rule is.
  const rule = kernelRuleExpression(
    node.rules ? node.rules.defaultValue : undefined,
    kernelParseFormula,
    FORMULA_SIGNATURES
  );
  if (rule === undefined) {
    return undefined;
  }
  if (rule.kind !== "literal") {
    return ruleOf(rule) === undefined ? undefined : "derived";
  }
  return journeyEmptyAnswer(rule.value, node.type) ? undefined : "literal";
}

/** How a finding words a field the form requires by a Required-when rule. */
export function whenRule(field: ComponentNode): string {
  return requiresOwnAnswer(field) === "rule" ? " when its rule holds" : "";
}

/**
 * Hidden by its configuration with no rule to show it: off screen on both sides, as the walk
 * graph's `alwaysHidden` reads it. A hidden field with a `visibleWhen` may be shown.
 */
export function alwaysHidden(node: ComponentNode): boolean {
  return kernelReadFlag(node.configuration, "hidden") && !(node.rules && node.rules.visibleWhen);
}

/**
 * A field the fold holds to its Required off screen, on the whole form and through a journey
 * alike: one that opts in to being required while hidden AND to being validated while hidden.
 * `computeEffectiveNodeState` gates `requiredApplies` by `hiddenRequiredBehavior`, but a
 * hidden field not validated is held only to the shape of the answer it submits — the
 * kernel's `shapeOnly`, the browser's `errorPassesHiddenPolicy` — so `hiddenRequiredBehavior:
 * "required"` alone enforces nothing.
 */
export function requiredWhenHidden(node: ComponentNode): boolean {
  const configuration = node.configuration;
  if (configuration === null || typeof configuration !== "object" || Array.isArray(configuration)) {
    return false;
  }
  const record = configuration as Record<string, unknown>;
  return record.hiddenRequiredBehavior === "required" && record.hiddenValidationBehavior === "validate";
}

/**
 * A node whose own `visibleWhen` reads `host.`, and ({@link requiredRuleReadsHost}) one whose own
 * Required-when rule does (`kernelFoldRequiredReadsHost`): the server cannot replay either, so on
 * no page the fold holds the field to neither, on both sides.
 */
export function ownVisibilityReadsHost(node: ComponentNode): boolean {
  const visibility = ruleOf(node.rules ? node.rules.visibleWhen : undefined);
  return visibility !== undefined && kernelExprReadsHost(visibility);
}

export function requiredRuleReadsHost(node: ComponentNode): boolean {
  return requiresOwnAnswer(node) === "rule" && kernelFoldRequiredReadsHost(node);
}

/**
 * Whether a node's visibility — its own rule's or an ancestor's — reads `host.`, as the fold
 * decides it (`kernelFoldVisibilityReadsHost`): a field on no page whose visibility
 * does keeps the lenient fold on both sides, since the server cannot replay the host. The
 * fold reads prototype-free records: the index's maps, laid into two (`startDiagnosis`).
 */
export function visibilityReadsHost(
  diagnosis: Pick<JourneyDiagnosis, "nodeRecord" | "parentRecord">,
  componentId: string
): boolean {
  return kernelFoldVisibilityReadsHost(componentId, diagnosis.nodeRecord, diagnosis.parentRecord);
}

/** The node whose own `visibleWhen` reads `host.`: the component itself, else the nearest such ancestor. */
export function hostVisibilityOwner(index: TreeIndex, componentId: string): ComponentNode | undefined {
  return [index.nodeById.get(componentId), ...ancestorsOf(index, componentId)].find(
    (node) => node !== undefined && ownVisibilityReadsHost(node)
  );
}

/** Inside a repeating section: its entries only exist once someone adds them. */
export function sectionAbove(index: TreeIndex, componentId: string): boolean {
  return ancestorsOf(index, componentId).some((ancestor) => collectionPathOf(ancestor) !== undefined);
}

/** Off screen for good: hidden by its configuration, its own or an ancestor's, with no rule to show it. */
export function hiddenForGood(index: TreeIndex, node: ComponentNode): boolean {
  return alwaysHidden(node) || ancestorsOf(index, node.id).some(alwaysHidden);
}
