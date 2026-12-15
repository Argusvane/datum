import { isScopedExpressionPath as isScopedPath } from "../expressions/condition-shape.js";
import { kernelEngineKind } from "../schema/component-kinds.js";
import type { JourneyPage } from "../schema/journey.js";
import type { ComponentNode } from "../schema/types.js";
import { extractDependencies } from "../rules/dependencies/dependency-extractor.js";
import { kernelExprReadsClock } from "../rules/evaluator/evaluator.js";
import { isRecord } from "../util/values.js";
import type { DiagnosticPlace } from "./journey-diagnostic-types.js";
import type { JourneyDiagnosis } from "./journey-diagnostic-context.js";
import { ruleOf } from "./journey-diagnostic-reading.js";
import { presentationRead, type OwnNodes } from "./journey-own-nodes.js";

/** Checks a route's condition where it stands: `checkCondition(source, where, at, place)`. */
export type ConditionCheck = (source: unknown, where: string, at: number, place: DiagnosticPlace) => void;

/**
 * The check of a route's condition: whether the engine can evaluate it, what it reads — the
 * form's answers by component id, and none a later page asks, a page's own field or a value the
 * browser works out — and whether it can hold at all.
 */
export function conditionChecker(diagnosis: JourneyDiagnosis, ownNodes: OwnNodes): ConditionCheck {
  const { report, index, pages, journey, componentOfPath, ownerIndexes } = diagnosis;
  const { workedOutOf, ownNodeById } = ownNodes;
  /**
   * The components a condition that may read pages before `limit` would find unanswered: the
   * ones only on pages at or after `limit`, reached directly or through the calculations
   * (`rules.value`) the condition reads.
   */
  const lateReads = (
    componentId: string,
    limit: number,
    visited: Set<string>
  ): Array<{ componentId: string; pageId: string }> => {
    if (visited.has(componentId)) {
      return [];
    }
    visited.add(componentId);
    const owners = ownerIndexes(componentId);
    if (owners.length > 0 && owners.every((at) => at >= limit)) {
      const earliest = Math.min(...owners);
      return [{ componentId, pageId: (pages[earliest] as JourneyPage).id }];
    }
    const calculation = ruleOf(index.nodeById.get(componentId)?.rules?.value);
    if (calculation === undefined) {
      return [];
    }
    const found: Array<{ componentId: string; pageId: string }> = [];
    for (const path of extractDependencies(calculation)) {
      if (isScopedPath(path)) {
        continue;
      }
      const read = componentOfPath(path);
      if (read !== undefined) {
        found.push(...lateReads(read, limit, visited));
      }
    }
    return found;
  };

  /** Form field -> the worked-out value in use that sets it, and its page. */
  const workedOutTargets = new Map<string, { nodeId: string; pageId: string }>();
  for (const nodeId of Object.keys(workedOutOf)) {
    const placed = ownNodeById.get(nodeId);
    workedOutTargets.set(workedOutOf[nodeId] as string, {
      nodeId,
      pageId: placed !== undefined ? placed.entry.pageId : ""
    });
  }
  /**
   * The values worked out in the browser that reading `componentId` reads: itself,
   * when a worked-out value of the journey sets it, else through the calculations
   * (`rules.value`) it is worked out by — what `kernelClientDerived` lists, as a path condition
   * reads it.
   */
  const clientDerivedReads = (
    componentId: string,
    visited: Set<string>
  ): Array<{ target: string; nodeId: string; pageId: string }> => {
    if (visited.has(componentId)) {
      return [];
    }
    visited.add(componentId);
    const worked = workedOutTargets.get(componentId);
    if (worked !== undefined) {
      return [{ target: componentId, ...worked }];
    }
    const calculation = ruleOf(index.nodeById.get(componentId)?.rules?.value);
    if (calculation === undefined) {
      return [];
    }
    const found: Array<{ target: string; nodeId: string; pageId: string }> = [];
    for (const path of extractDependencies(calculation)) {
      const read = isScopedPath(path) ? undefined : componentOfPath(path);
      if (read !== undefined) {
        found.push(...clientDerivedReads(read, visited));
      }
    }
    return found;
  };

  /**
   * A route's condition: evaluable, reading the form's answers only, naming components the form
   * has, and none it cannot have seen yet. A route is tried once its page is on the path, so it
   * sees the answers of that page and the pages before it.
   */
  const checkCondition = (source: unknown, where: string, at: number, place: DiagnosticPlace): void => {
    const condition = ruleOf(source);
    if (condition === undefined) {
      report(
        "error",
        "condition.invalid",
        `${where} is not a condition the engine can evaluate, or a formula that does not parse.`,
        place
      );
      return;
    }
    // Judged by the clock of whichever side walks the path: the browser's as the person goes
    // through, the server's as it replays the path from the answers it is sent.
    if (kernelExprReadsClock(condition)) {
      report(
        "warning",
        "condition.reads-clock",
        `${where} reads today(): the server judges it by its own clock, so a submission checked on another day may be judged differently.`,
        place
      );
    }
    // A field read alone is a condition only when its answer is a yes or no: the walk takes a
    // route for `true` alone, so a text, a number or a choice of texts read bare never holds.
    // Judged by the engine's own types; a plugin's type, or a choice offering a yes or no of
    // its own, is left alone.
    if (
      condition.kind === "path" &&
      !isScopedPath(condition.path) &&
      componentOfPath(condition.path) === condition.path
    ) {
      const node = index.nodeById.get(condition.path) as ComponentNode;
      const kind = kernelEngineKind(node.type);
      const options =
        isRecord(node.configuration) && Array.isArray(node.configuration.options)
          ? (node.configuration.options as unknown[])
          : [];
      const offersYesNo = options.some((option) => isRecord(option) && typeof option.value === "boolean");
      const neverTrue =
        kind === "text" ||
        kind === "number" ||
        kind === "date" ||
        kind === "multichoice" ||
        kind === "file" ||
        kind === "signature" ||
        kind === "collection" ||
        (kind === "choice" && options.length > 0 && !offersYesNo);
      if (neverTrue) {
        report(
          "warning",
          "condition.not-boolean",
          `${where} is ${condition.path} on its own, but ${condition.path} is a ${node.type} field, whose answer is never true or false, so the condition never holds. Compare its answer with a value instead.`,
          { ...place, componentId: condition.path }
        );
      }
    }
    const limit = at + 1;
    const reported = new Set<string>();
    const reportedDerived = new Set<string>();
    for (const path of extractDependencies(condition)) {
      if (isScopedPath(path)) {
        report(
          "error",
          "condition.scope",
          `${where} reads ${path}. A journey condition reads the form's answers by component id; row., ancestor., host. and component paths are not available to it.`,
          place
        );
        continue;
      }
      // An own field's answer is never among the form's: the walk, in the browser and
      // on the server, reads the form's answers alone.
      const own = presentationRead(diagnosis, ownNodes, path, true);
      if (own !== undefined) {
        report(
          "error",
          "condition.reads-presentation-field",
          `${where} reads ${own.what}: a condition reads the form's answers only, on the server as in the browser, so it always reads as unanswered. ${
            own.instead !== undefined ? `Read ${own.instead} instead.` : "Read a form field instead."
          }`,
          place
        );
        continue;
      }
      const componentId = componentOfPath(path);
      if (componentId === undefined) {
        report(
          "warning",
          "condition.unknown-field",
          `${where} reads ${path}, which is not a component of the form, so it always reads as unanswered.`,
          place
        );
        continue;
      }
      for (const late of lateReads(componentId, limit, new Set<string>())) {
        if (reported.has(late.componentId)) {
          continue;
        }
        reported.add(late.componentId);
        const via = late.componentId === componentId ? "," : `, calculated from ${late.componentId},`;
        const own = late.pageId === (pages[at] as JourneyPage).id ? "this page" : `page "${late.pageId}"`;
        report(
          "warning",
          "condition.reads-later-page",
          `${where} reads ${componentId}${via} which is asked only on ${own} or later, so it always reads as unanswered there.`,
          { ...place, componentId: late.componentId }
        );
      }
      // A value worked out in the browser: the server keeps it as sent — checked by
      // the form's rules, listed in `clientDerived` — and replays the path from it.
      for (const derived of clientDerivedReads(componentId, new Set<string>())) {
        if (reportedDerived.has(derived.target)) {
          continue;
        }
        reportedDerived.add(derived.target);
        const via = derived.target === componentId ? "," : `, calculated from ${derived.target},`;
        report(
          "warning",
          "condition.reads-client-derived",
          `${where} reads ${componentId}${via} which journey "${journey.id}" works out in the browser (${derived.nodeId} on page "${derived.pageId}"): the server keeps the value it is sent, held to the form's rules, but cannot work it out again, so the way the path goes rests on what the browser sent.`,
          { ...place, componentId: derived.target }
        );
      }
    }
  };
  return checkCondition;
}
