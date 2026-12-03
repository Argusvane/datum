/**
 * The references the journeys' block holds. A page names form components in its `components`
 * (an id, or a question node that references one) and in the nodes the journey owns there: an
 * alias's `fills`, a worked-out value's `to` and its formula, and the conditions of their rules
 * (`visibleWhen` and the other three). A route's condition reads the form's answers, its `to`
 * names a page; a Check answers step words its rows by component id; the block names its default
 * journey. In document order: journey by journey, page by page, the page's review labels, its
 * entries (a node before what it holds), then its routes.
 *
 * Every journey that is an object with a `pages` list is read, whether or not the journeys'
 * reader would accept it, and a rename and a delete follow every one; the site says which
 * (`journey.valid`).
 */
import {
  PRESENTATION_REFERENCE_TYPE,
  PRESENTATION_VALUE_TYPE,
  validateJourneyShape,
  type JourneyConfiguration
} from "../../core/schema/journey.js";
import { isRecord } from "../../core/util/values.js";
import type { PathSegment, Reference, ReferenceSite } from "./reference-types.js";

/** The rules of a node a journey owns that read form paths. */
export const JOURNEY_OWN_RULE_KEYS: readonly string[] = ["visibleWhen", "enabledWhen", "readonlyWhen", "requiredWhen"];

/** Every reference of the journeys' block, appended to `out`. */
export function collectJourneyReferences(
  configuration: JourneyConfiguration | undefined,
  out: Reference[] = []
): Reference[] {
  if (!isRecord(configuration)) {
    return out;
  }
  if (typeof configuration.defaultJourneyId === "string") {
    out.push({
      kind: "journey-default",
      site: { document: "journeys", path: ["defaultJourneyId"] },
      target: { type: "journey", id: configuration.defaultJourneyId }
    });
  }
  const declared = configuration.journeys as unknown;
  if (!Array.isArray(declared)) {
    return out;
  }
  declared.forEach((journey: unknown, journeyIndex) => {
    if (!isRecord(journey) || !Array.isArray(journey.pages)) {
      return;
    }
    const journeySite = {
      id: typeof journey.id === "string" ? journey.id : "",
      index: journeyIndex,
      valid: validateJourneyShape(journey).length === 0,
      name: journey.name
    };
    (journey.pages as unknown[]).forEach((page, pageIndex) => {
      if (!isRecord(page)) {
        return;
      }
      const pagePath: PathSegment[] = ["journeys", journeyIndex, "pages", pageIndex];
      const base = (path: readonly PathSegment[], extra: Partial<ReferenceSite> = {}): ReferenceSite => ({
        document: "journeys",
        path,
        journey: journeySite,
        page: { id: typeof page.id === "string" ? page.id : "", index: pageIndex, title: page.title },
        ...extra
      });
      const review = page.review;
      const labels = isRecord(review) ? review.labels : undefined;
      if (labels !== undefined && labels !== null && typeof labels === "object") {
        for (const key of Object.keys(labels)) {
          out.push({
            kind: "journey-review-label",
            site: base([...pagePath, "review", "labels", key]),
            target: { type: "component", id: key }
          });
        }
      }
      if (Array.isArray(page.components)) {
        page.components.forEach((entry, entryIndex) => {
          const path = [...pagePath, "components", entryIndex];
          if (typeof entry === "string") {
            out.push({ kind: "journey-question", site: base(path), target: { type: "component", id: entry } });
          } else if (isRecord(entry)) {
            ownedNode(entry, path, base, out);
          }
        });
      }
      if (Array.isArray(page.routes)) {
        page.routes.forEach((route, routeIndex) => {
          if (!isRecord(route)) {
            return;
          }
          const path = [...pagePath, "routes", routeIndex];
          if (route.when !== undefined) {
            out.push({
              kind: "journey-route-when",
              site: base([...path, "when"]),
              target: { type: "condition", source: route.when }
            });
          }
          if (typeof route.to === "string") {
            out.push({
              kind: "journey-route-to",
              site: base([...path, "to"]),
              target: { type: "page", id: route.to, journeyId: journeySite.id }
            });
          }
        });
      }
    });
  });
  return out;
}

/** The references of one node a page holds (`path` leads to it), and of what it holds. */
function ownedNode(
  node: Record<string, unknown>,
  path: readonly PathSegment[],
  base: (path: readonly PathSegment[], extra?: Partial<ReferenceSite>) => ReferenceSite,
  out: Reference[]
): void {
  if (!ownedNodeReferences(node, path, base, out) || !isRecord(node.children)) {
    return;
  }
  for (const [slot, held] of Object.entries(node.children)) {
    if (Array.isArray(held)) {
      held.forEach((child, index) => {
        if (isRecord(child)) {
          ownedNode(child, [...path, "children", slot, index], base, out);
        }
      });
    }
  }
}

/**
 * The references one node a page holds keeps of its own (`path` leads to it), not those of what
 * it holds: a question's component, or what a node of the journey's own fills, works out and
 * reads in its rules. A journey designer's tree holds the same nodes. Whether the node may hold
 * others (a question holds none).
 */
export function ownedNodeReferences(
  node: Record<string, unknown>,
  path: readonly PathSegment[],
  base: (path: readonly PathSegment[], extra?: Partial<ReferenceSite>) => ReferenceSite,
  out: Reference[]
): boolean {
  const nodeId = typeof node.id === "string" ? node.id : undefined;
  const nodeType = typeof node.type === "string" ? node.type : undefined;
  const at = (rest: readonly PathSegment[], property: string): ReferenceSite =>
    base([...path, ...rest], {
      ...(nodeId !== undefined ? { nodeId } : {}),
      ...(nodeType !== undefined ? { nodeType } : {}),
      property
    });
  const configuration = isRecord(node.configuration) ? node.configuration : undefined;
  if (node.type === PRESENTATION_REFERENCE_TYPE) {
    // A question: it names the component it shows, and holds nothing of its own.
    if (typeof configuration?.componentId === "string") {
      out.push({
        kind: "journey-question",
        site: at(["configuration", "componentId"], "componentId"),
        target: { type: "component", id: configuration.componentId }
      });
    }
    return false;
  }
  if (typeof configuration?.fills === "string") {
    out.push({
      kind: "journey-fills",
      site: at(["configuration", "fills"], "fills"),
      target: { type: "component", id: configuration.fills }
    });
  }
  if (node.type === PRESENTATION_VALUE_TYPE) {
    if (typeof configuration?.to === "string") {
      out.push({
        kind: "journey-value-to",
        site: at(["configuration", "to"], "to"),
        target: { type: "component", id: configuration.to }
      });
    }
    if (configuration?.value !== undefined) {
      out.push({
        kind: "journey-value-formula",
        site: at(["configuration", "value"], "value"),
        target: { type: "condition", source: configuration.value }
      });
    }
  }
  if (isRecord(node.rules)) {
    for (const key of JOURNEY_OWN_RULE_KEYS) {
      const rule = node.rules[key];
      if (rule !== undefined) {
        out.push({
          kind: "journey-own-rule",
          site: at(["rules", key], key),
          target: { type: "condition", source: rule }
        });
      }
    }
  }
  return true;
}
