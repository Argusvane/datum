import type { Journey, JourneyPage } from "../schema/journey.js";
import type { ComponentNode } from "../schema/types.js";
import { journeyFormKeys, journeyOwnership } from "./journey-path.js";
import { journeyHoldsOwnAnswer, journeyLeadingSegment } from "./journey-shared.js";
import type { JourneyOwnership } from "./journey-types.js";
import type {
  DiagnosticPlace,
  JourneyDiagnostic,
  JourneyDiagnosticCode,
  JourneyDiagnosticOptions
} from "./journey-diagnostic-types.js";
import { ancestorsOf, indexTree, type TreeIndex } from "./journey-diagnostic-reading.js";

/**
 * What every check of one journey reads: the journey and the form, the form's tree indexed once,
 * the ownership the browser and the server share, and the one place findings are reported to,
 * in the order they are found.
 */
export interface JourneyDiagnosis {
  root: ComponentNode;
  journey: Journey;
  options: JourneyDiagnosticOptions;
  pages: JourneyPage[];
  index: TreeIndex;
  ownership: JourneyOwnership;
  /** Page id -> the index of the first page with it. */
  pageIndex: Map<string, number>;
  /** The form's tree as the prototype-free records the shared usability rules and the fold read. */
  nodeRecord: Record<string, ComponentNode>;
  parentRecord: Record<string, string>;
  /** The form's keys, as rule I reads them. */
  formKeys: Record<string, true>;
  /** Adds a finding about the journey. */
  report: (
    severity: JourneyDiagnostic["severity"],
    code: JourneyDiagnosticCode,
    message: string,
    place?: DiagnosticPlace
  ) => void;
  /** The component a form-scoped path names: the id itself, else its leading segment. */
  componentOfPath: (path: string) => string | undefined;
  /** Rule D, as the ownership reads it: the form component a reference names, when the form has it below the root. */
  referencedComponent: (componentId: unknown) => string | undefined;
  /** Why a form field named as what an own node fills or works out is none it can, in words. */
  unusableTarget: (targetId: unknown) => string;
  /** The page indexes that own a component (its own listing or an ancestor's). */
  ownerIndexes: (componentId: string) => number[];
}

/** Reads `journey` over the form under `root` once, for the checks; each finding is pushed onto `out`. */
export function startDiagnosis(
  root: ComponentNode,
  journey: Journey,
  options: JourneyDiagnosticOptions,
  out: JourneyDiagnostic[]
): JourneyDiagnosis {
  const report = (
    severity: JourneyDiagnostic["severity"],
    code: JourneyDiagnosticCode,
    message: string,
    place: DiagnosticPlace = {}
  ): void => {
    const diagnostic: JourneyDiagnostic = { severity, code, journeyId: journey.id, message };
    if (place.pageId !== undefined) {
      diagnostic.pageId = place.pageId;
    }
    if (place.pageIndex !== undefined) {
      diagnostic.pageIndex = place.pageIndex;
    }
    if (place.routeIndex !== undefined) {
      diagnostic.routeIndex = place.routeIndex;
    }
    if (place.componentId !== undefined) {
      diagnostic.componentId = place.componentId;
    }
    if (place.required !== undefined) {
      diagnostic.required = place.required;
    }
    if (place.requiredField !== undefined) {
      diagnostic.requiredField = place.requiredField;
    }
    if (place.hidden !== undefined) {
      diagnostic.hidden = place.hidden;
    }
    if (place.hostBound !== undefined) {
      diagnostic.hostBound = place.hostBound;
    }
    if (place.entryId !== undefined) {
      diagnostic.entryId = place.entryId;
    }
    if (place.ownNodeId !== undefined) {
      diagnostic.ownNodeId = place.ownNodeId;
    }
    if (place.ownNodeRepeat !== undefined) {
      diagnostic.ownNodeRepeat = place.ownNodeRepeat;
    }
    if (place.rule !== undefined) {
      diagnostic.rule = place.rule;
    }
    out.push(diagnostic);
  };

  const index = indexTree(root);
  const ownership = journeyOwnership(root, journey);
  const pages: JourneyPage[] = journey.pages;
  const pageIndex = new Map<string, number>();
  pages.forEach((page, at) => {
    if (!pageIndex.has(page.id)) {
      pageIndex.set(page.id, at);
    }
  });

  const componentOfPath = (path: string): string | undefined => {
    if (index.nodeById.has(path) && path !== root.id) {
      return path;
    }
    const leading = journeyLeadingSegment(path);
    return leading !== path && index.nodeById.has(leading) && leading !== root.id ? leading : undefined;
  };

  const nodeRecord = Object.create(null) as Record<string, ComponentNode>;
  const parentRecord = Object.create(null) as Record<string, string>;
  for (const [id, node] of index.nodeById) {
    nodeRecord[id] = node;
  }
  for (const [id, parent] of index.parentOf) {
    parentRecord[id] = parent;
  }
  const formKeys = journeyFormKeys(root);

  const referencedComponent = (componentId: unknown): string | undefined =>
    typeof componentId === "string" && componentId !== root.id && index.nodeById.has(componentId)
      ? componentId
      : undefined;
  const unusableTarget = (targetId: unknown): string => {
    if (typeof targetId !== "string" || targetId === "") {
      return "no form field";
    }
    const target = index.nodeById.get(targetId);
    if (target === undefined) {
      return `${targetId}, which is not a component of the form`;
    }
    if (targetId === root.id) {
      return `the form itself (${targetId})`;
    }
    if (!journeyHoldsOwnAnswer(target)) {
      return `${targetId}, which holds no answer of its own (a ${target.type})`;
    }
    if (target.rules && target.rules.value) {
      return `${targetId}, which the form calculates itself`;
    }
    // A data grid is a repeating section with a collection.
    const holder = ancestorsOf(index, targetId).find((ancestor) => ancestor.collection !== undefined);
    return holder !== undefined
      ? `${targetId}, which is inside ${holder.id} (a repeating section or a data grid)`
      : `${targetId}, which a page cannot fill`;
  };
  const ownerIndexes = (componentId: string): number[] =>
    (ownership.pagesOf[componentId] ?? [])
      .map((pageId) => pageIndex.get(pageId))
      .filter((at): at is number => at !== undefined);
  return {
    root,
    journey,
    options,
    pages,
    index,
    ownership,
    pageIndex,
    nodeRecord,
    parentRecord,
    formKeys,
    report,
    componentOfPath,
    referencedComponent,
    unusableTarget,
    ownerIndexes
  };
}
