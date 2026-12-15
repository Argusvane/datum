import type { ComponentNode } from "../schema/types.js";
import { STEP_COMPONENT_TYPE } from "../schema/steps.js";
import { collectionPathOf, holdsData } from "../tree/data-scope.js";
import type { JourneyDiagnosis } from "./journey-diagnostic-context.js";
import { ancestorsOf, quotedList } from "./journey-diagnostic-reading.js";
import {
  alwaysHidden,
  defaultAnswer,
  hiddenForGood,
  hostVisibilityOwner,
  ownVisibilityReadsHost,
  requiredRuleReadsHost,
  requiredWhenHidden,
  requiresOwnAnswer,
  sectionAbove,
  visibilityReadsHost,
  whenRule
} from "./journey-requirements.js";

/**
 * The form's components a journey asks on no page, or on several: a required field left out
 * (`component.unassigned`), the optional ones named once (`presentation.fields-left-out`), one on
 * several pages, and a required field hidden for good that no page can ask
 * (`component.hidden-required`).
 */

/**
 * What makes the form require a node's answer, for a node reported whole with what it holds
 * (a data-scoping container) as for a field — the first of each kind, in document order:
 * `blocking`, a field in it the form holds to its Required through this journey and a page
 * can ask; `hiddenBlocking`, one it holds to its Required while hidden for good (it opts in),
 * which no page can ask; and `hostBound`, one held to a Required only as the host decides
 * (its visibility, its own rule's or one below `node`, or its Required-when rule reads
 * `host.`), which neither side enforces on no page. A calculated field is passed over: what
 * it comes to is the calculation's, judged with its inputs (`calc.input-left-out`). The
 * entries of a repeating section only exist once someone adds them, so a section is looked
 * into no further. `hidden`: off screen by configuration, the node's own or an ancestor's, so
 * only an opt-in counts; `viaHost`: an ancestor's visibility, below the node reported, reads
 * `host.`.
 */
interface RequiredWithin {
  blocking?: ComponentNode;
  hiddenBlocking?: ComponentNode;
  hostBound?: ComponentNode;
}
function requiredWithin(node: ComponentNode, hidden: boolean, viaHost: boolean, found: RequiredWithin): RequiredWithin {
  const hostHere = viaHost || ownVisibilityReadsHost(node);
  if (
    node.rules?.value === undefined &&
    requiresOwnAnswer(node) !== undefined &&
    defaultAnswer(node) !== "literal" &&
    (!hidden || requiredWhenHidden(node))
  ) {
    if (hostHere || requiredRuleReadsHost(node)) {
      found.hostBound ??= node;
    } else if (hidden) {
      found.hiddenBlocking ??= node;
    } else {
      found.blocking ??= node;
    }
  }
  if (collectionPathOf(node) !== undefined) {
    return found;
  }
  for (const group of Object.values<ComponentNode[] | null | undefined>(node.children ?? {})) {
    for (const child of group ?? []) {
      requiredWithin(child, hidden || alwaysHidden(child), hostHere, found);
    }
  }
  return found;
}

/**
 * A field hidden for good that the form still holds to its Required: no page can
 * ask it, wherever it sits — on a page, or on none beside a field a page can ask.
 */
function reportHiddenRequired(diagnosis: JourneyDiagnosis, field: ComponentNode): void {
  const { report, journey } = diagnosis;
  report(
    "error",
    "component.hidden-required",
    `${field.id} is required by the form${whenRule(field)} while hidden, and no page of journey "${journey.id}" can ask it — it is hidden on the form — so no submission through the journey can pass unless the host or a default fills it.`,
    { componentId: field.id, required: true, requiredField: field.id, hidden: true }
  );
}

/** Why the host decides a field's Required: through which rule, and whose. */
function hostReason(diagnosis: JourneyDiagnosis, field: ComponentNode): string {
  if (requiredRuleReadsHost(field) && !visibilityReadsHost(diagnosis, field.id)) {
    return "that rule reads host.";
  }
  const owner = hostVisibilityOwner(diagnosis.index, field.id);
  return `its visibility${owner !== undefined && owner.id !== field.id ? ` (through ${owner.id})` : ""} reads host.`;
}

/**
 * Reports the form's components on no page of the journey, or on several, and the fields hidden
 * for good the form still requires. Returns the components on no page reported, host-bound ones
 * included, for `calc.input-left-out` and `rule.reads-host` to name.
 */
export function checkUnassigned(diagnosis: JourneyDiagnosis): Set<string> {
  const { report, index, root, journey, ownership, ownerIndexes } = diagnosis;
  // Components: on no page, or on several.
  const skipBelow = new Set<string>();
  // Off screen by configuration, its own or an ancestor's, with no rule to show it: only a
  // field opting in to being required while hidden is reported under one.
  const hiddenAbove = new Set<string>();
  const leftOut: string[] = [];
  /** The components on no page reported here, host-bound ones included, for `rule.reads-host` to name. */
  const reportedLeftOut = new Set<string>();
  for (const node of index.order) {
    const parent = index.parentOf.get(node.id);
    if (node.id === root.id) {
      continue;
    }
    if (parent !== undefined && skipBelow.has(parent)) {
      skipBelow.add(node.id);
      continue;
    }
    const owners = ownership.pagesOf[node.id];
    if (owners === undefined || owners.length === 0) {
      if (ownership.structural[node.id]) {
        continue;
      }
      const offScreen = alwaysHidden(node) || (parent !== undefined && hiddenAbove.has(parent));
      if (offScreen) {
        hiddenAbove.add(node.id);
      }
      if (holdsData(node) && node.rules?.value === undefined) {
        const within = requiredWithin(node, offScreen, false, {});
        // A field a page can ask comes first: asking the node then helps, and what is hidden
        // for good beside it is said on its own, below.
        const required = within.blocking ?? within.hiddenBlocking;
        const heldByHost = within.hostBound;
        if (offScreen && required === undefined && heldByHost === undefined) {
          // Hidden by its configuration with nothing in it opting in, it and everything in it
          // is meant to be off screen.
          skipBelow.add(node.id);
          continue;
        }
        if (visibilityReadsHost(diagnosis, node.id)) {
          // Its visibility reads host., which the server cannot replay: on no page, the fold
          // keeps it hidden and unchecked on both sides, so the form's Required, if
          // any, is not enforced through this journey — a warning, never a blocking error.
          const owner = hostVisibilityOwner(index, node.id);
          const via = owner !== undefined && owner.id !== node.id ? ` (through ${owner.id})` : "";
          const held = required ?? heldByHost;
          const placed =
            held !== undefined
              ? `is required by the form${held === node ? "" : ` (${held.id} in it is)`}${whenRule(held)} and on no page`
              : "is on no page";
          const consequence =
            held !== undefined
              ? "neither side holds it to its rules there, so the form's requirement is not enforced through this journey"
              : "neither side holds it to its rules there";
          report(
            "warning",
            "component.unassigned",
            `${node.id} ${placed} of journey "${journey.id}", and its visibility${via} reads host., which the server cannot replay: ${consequence}.`,
            { componentId: node.id, required: false, hostBound: true }
          );
        } else if (required !== undefined) {
          // The server holds every answer to the form's rules, asked or not: a
          // required field on no page can never be filled, so nothing submitted through the
          // journey passes. A hidden field that opts in to being required is held to it too —
          // and no page can show it, so asking it changes nothing: the host or a default fills
          // it, or the form makes it optional. A default worked out from other answers meets
          // the rule only when it comes to one.
          const by = required === node ? "" : ` (${required.id} in it is)`;
          const hiddenToo = within.blocking === undefined;
          let holds: string;
          if (hiddenToo) {
            holds =
              "so no submission through the journey can pass unless the host or a default fills it — hidden on the form, no page can ask it";
          } else if (defaultAnswer(required) === "derived") {
            holds =
              "so its default, worked out from other answers, must come to one, or no submission through the journey can pass until it is asked";
          } else if (requiresOwnAnswer(required) === "rule") {
            holds = "so no submission through the journey can pass while that rule holds, until it is asked";
          } else {
            holds = "so no submission through the journey can pass until it is asked";
          }
          report(
            "error",
            "component.unassigned",
            `${node.id} is required by the form${by}${whenRule(required)}${hiddenToo ? " while hidden" : ""} and on no page of journey "${journey.id}", ${holds}.`,
            { componentId: node.id, required: true, requiredField: required.id, ...(hiddenToo ? { hidden: true } : {}) }
          );
          if (!hiddenToo && within.hiddenBlocking !== undefined) {
            reportHiddenRequired(diagnosis, within.hiddenBlocking);
          }
        } else if (heldByHost !== undefined) {
          // Required only as the host decides — its own Required-when rule reads host., or,
          // for a field in a container reported whole, its visibility below the container does:
          // the server cannot replay the host, so on no page neither side holds it to that
          // rule — a warning, never a blocking error.
          const message =
            heldByHost === node
              ? `${node.id} is required by the form when its rule holds and on no page of journey "${journey.id}", and that rule reads host., which the server cannot replay: neither side holds it to the rule there, so the form's requirement is not enforced through this journey.`
              : `${node.id} is on no page of journey "${journey.id}", and ${heldByHost.id} in it is required by the form${whenRule(heldByHost)}, but ${hostReason(
                  diagnosis,
                  heldByHost
                )}, which the server cannot replay: neither side holds it to its rules there, so the form's requirement is not enforced through this journey.`;
          report("warning", "component.unassigned", message, {
            componentId: node.id,
            required: false,
            hostBound: true
          });
        } else if (requiresOwnAnswer(node) !== undefined) {
          report(
            "warning",
            "component.unassigned",
            `${node.id} is required by the form and on no page of journey "${journey.id}": its default answer is submitted unchanged, so the form's rule is met without asking.`,
            { componentId: node.id, required: false }
          );
          leftOut.push(node.id);
        } else {
          report(
            "warning",
            "component.unassigned",
            `${node.id} is on no page of journey "${journey.id}", so the journey never asks for it.`,
            { componentId: node.id, required: false }
          );
          leftOut.push(node.id);
        }
        reportedLeftOut.add(node.id);
        skipBelow.add(node.id);
      }
      continue;
    }
    if (owners.length > 1) {
      const parentOwners = parent !== undefined ? ownership.pagesOf[parent] : undefined;
      const sameAsParent =
        parentOwners !== undefined &&
        parentOwners.length === owners.length &&
        owners.every((pageId) => parentOwners.indexOf(pageId) >= 0);
      if (!sameAsParent) {
        report(
          "warning",
          "component.multiple-pages",
          `${node.id} is on pages ${quotedList(owners)}. That suits branches that exclude each other, but a path that takes more than one of them shows it on each.`,
          { componentId: node.id }
        );
      }
    }
  }

  // The optional fields left out, once for the journey: their answers are still held to the
  // form's rules, only never asked here. Named and counted as the builder's tray lists them
  // (`unassignedMembers`): a field inside a container that holds no answer of its own (a
  // fieldset; never a step, whose frame is its steps container's) is that container's, the
  // outermost one, named once.
  if (leftOut.length > 0) {
    const listedAs = (id: string): string => {
      let listed = id;
      for (const ancestor of ancestorsOf(index, id)) {
        if (
          ancestor.id !== root.id &&
          !ownership.structural[ancestor.id] &&
          ancestor.type !== STEP_COMPONENT_TYPE &&
          !holdsData(ancestor) &&
          (ownership.pagesOf[ancestor.id] ?? []).length === 0
        ) {
          listed = ancestor.id;
        }
      }
      return listed;
    };
    const named = [...new Set(leftOut.map(listedAs))];
    const shown =
      named.length > 5
        ? `${named
            .slice(0, 5)
            .map((id) => `"${id}"`)
            .join(", ")} and ${named.length - 5} more`
        : quotedList(named);
    report(
      "warning",
      "presentation.fields-left-out",
      `${named.length} form ${named.length === 1 ? "field is" : "fields are"} not asked in journey "${journey.id}": ${shown}. The server still holds ${
        named.length === 1 ? "its answer" : "their answers"
      } to the form's rules.`
    );
  }

  // A field hidden for good that opts in to being required and validated while hidden is held
  // to its Required on a page as on none — the fold reads it as the whole form does — and
  // listing it, or the container it sits in, shows nothing: the error stands while it is on a
  // page too. On no page it is reported above, itself or with what holds it.
  for (const node of index.order) {
    if (
      node.id !== root.id &&
      node.rules?.value === undefined &&
      holdsData(node) &&
      ownerIndexes(node.id).length > 0 &&
      requiresOwnAnswer(node) !== undefined &&
      defaultAnswer(node) !== "literal" &&
      requiredWhenHidden(node) &&
      hiddenForGood(index, node) &&
      !sectionAbove(index, node.id)
    ) {
      reportHiddenRequired(diagnosis, node);
    }
  }
  return reportedLeftOut;
}
