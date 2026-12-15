import { PRESENTATION_REFERENCE_TYPE, type JourneyPage } from "../schema/journey.js";
import type { ComponentNode } from "../schema/types.js";
import { isValidComponentId } from "../tree/component-id.js";
import { collectionPathOf } from "../tree/data-scope.js";
import { isRecord } from "../util/values.js";
import { journeyTargetUsable } from "./journey-path.js";
import { journeyOwn } from "./journey-shared.js";
import type { DiagnosticPlace, JourneyDiagnosticCode } from "./journey-diagnostic-types.js";
import type { JourneyDiagnosis } from "./journey-diagnostic-context.js";
import { ancestorsOf } from "./journey-diagnostic-reading.js";
import type { OwnEntry, OwnNode, OwnNodes } from "./journey-own-nodes.js";
import { ownFieldChecks } from "./journey-own-field-checks.js";

/** The checks of what a page lists that {@link ownEntryChecks} makes. */
export interface OwnEntryChecks {
  /** `page.entry-field`: a form component a page shows inside a repeating section. */
  checkEntryField: (pageId: string, at: number, componentId: string, extra?: DiagnosticPlace) => void;
  /** Everything wrong with one entry of a page's own. */
  reportOwnEntry: (entry: OwnEntry) => void;
  /** `component.placed-twice` on one page. */
  checkPlacedTwice: (page: JourneyPage, at: number) => void;
}

/**
 * What is wrong with the entries a page holds of its own, node by node, each finding on the node
 * it is about: why a usability rule drops an entry or ignores a node, the ids the designer
 * refuses, the checks of each node in use ({@link ownFieldChecks}), and a form field a page
 * places twice.
 */
export function ownEntryChecks(diagnosis: JourneyDiagnosis, ownNodes: OwnNodes): OwnEntryChecks {
  const {
    report,
    index,
    root,
    journey,
    pages,
    options,
    nodeRecord,
    parentRecord,
    referencedComponent,
    unusableTarget
  } = diagnosis;
  const { aliasOf, workedOutOf, ownEntryAt, workedOutReads, ownRuleReaders } = ownNodes;
  const { checkOwnRules, checkHidesFormField, checkAlias, checkWorkedOut } = ownFieldChecks(diagnosis, ownNodes);

  /** The journey's page ids, which no own node may share (their texts are translated by id). */
  const pageIds = new Set(pages.map((page) => page.id));

  /** A form component a page shows inside a repeating section: a page cannot show one field of every entry. */
  const checkEntryField = (pageId: string, at: number, componentId: string, extra: DiagnosticPlace = {}): void => {
    const section = ancestorsOf(index, componentId).find((ancestor) => collectionPathOf(ancestor) !== undefined);
    if (section !== undefined) {
      report(
        "warning",
        "page.entry-field",
        `Page "${pageId}" lists ${componentId}, which is part of each entry of ${section.id}; a page cannot show one field of every entry, so list ${section.id} instead.`,
        { pageId, pageIndex: at, componentId, ...extra }
      );
    }
  };

  /** Rules E and G: a worked-out value the ownership ignores, and why. */
  const reportIgnoredWorkedOut = (node: OwnNode, named: string, place: DiagnosticPlace): void => {
    const to = node.settings.to;
    if (typeof to !== "string" || !journeyTargetUsable(to, nodeRecord, parentRecord, root.id)) {
      const known = typeof to === "string" && index.nodeById.has(to);
      report(
        "error",
        known ? "map.target-unusable" : "map.unknown-target",
        `${named} on page "${place.pageId as string}" works out ${unusableTarget(to)}, so it is ignored: the page does not show it.`,
        { ...place, rule: "E", ...(typeof to === "string" && to !== "" ? { componentId: to } : {}) }
      );
      return;
    }
    const earlier = Object.keys(workedOutOf).find((nodeId) => workedOutOf[nodeId] === to);
    const alias = earlier === undefined ? Object.keys(aliasOf).find((nodeId) => aliasOf[nodeId] === to) : undefined;
    let taken = "the journey already asks or shows on a page";
    if (earlier !== undefined) {
      taken = `${earlier} already works out`;
    } else if (alias !== undefined) {
      taken = `${alias} already fills`;
    }
    report(
      "error",
      "map.target-conflict",
      `${named} on page "${place.pageId as string}" works out ${to}, which ${taken}, so it is ignored: a worked-out field must be placed by nothing else.`,
      { ...place, rule: "G", componentId: to }
    );
  };

  /** An own node with `fills` that fills nothing: rule F (it holds no answer), else rule E (an unknown or unusable form field). */
  const reportUnusedFills = (entry: OwnEntry, node: OwnNode, named: string, place: DiagnosticPlace): void => {
    const fills = node.settings.fills;
    const stays = "so it fills nothing: its answer stays in the browser, and the form field is not asked through it";
    if (node.kind !== "field") {
      report(
        "error",
        "presentation.entry-unusable",
        `${named} on page "${place.pageId as string}" is set to fill ${String(fills)} but holds no answer itself (a ${String(node.held.type)}), ${stays}.`,
        { ...place, rule: "F", ...(entry.entryId !== undefined ? { entryId: entry.entryId } : {}) }
      );
      return;
    }
    const known = typeof fills === "string" && index.nodeById.has(fills);
    report(
      "error",
      known ? "map.target-unusable" : "map.unknown-target",
      `${named} on page "${place.pageId as string}" is set to fill ${unusableTarget(fills)}, ${stays}.`,
      {
        ...place,
        rule: "E",
        ...(typeof fills === "string" && fills !== "" ? { componentId: fills } : {})
      }
    );
  };

  /** Why a node of a dropped entry breaks rule A, B, C, H or I, in words, under the code that says so. */
  const droppedFinding = (entry: OwnEntry, node: OwnNode): { code: JourneyDiagnosticCode; message: string } => {
    const id: unknown = node.held.id;
    const name = typeof id === "string" && id !== "" ? id : "A node with no id";
    const named = node.parent === undefined ? name : `${name} (in ${entry.entryName})`;
    const effect = `so the page does not show ${node.parent === undefined ? "it" : `${entry.entryName}, which holds it`}`;
    const said = (code: JourneyDiagnosticCode, why: string): { code: JourneyDiagnosticCode; message: string } => ({
      code,
      message: `${named} on page "${entry.pageId}" ${why}, ${effect}.`
    });
    switch (node.rule) {
      case "A":
        if (typeof id !== "string" || !isValidComponentId(id)) {
          return said(
            "presentation.entry-unusable",
            "has an id a component cannot have (a letter first, then letters, digits, _ or -)"
          );
        }
        if (node.repeated) {
          return said(
            "field.id-clash",
            "has the id of an earlier node of the journey's own; each needs an id of its own"
          );
        }
        return said(
          "field.id-clash",
          "has the id of a component of the form; a node of the journey's own needs an id of its own"
        );
      case "B":
        return said(
          "field.unsupported-type",
          `is a ${String(node.held.type)}, which a journey's page cannot hold as its own (no repeating section, data grid, file, signature or steps)`
        );
      case "C":
        return said(
          "field.data-binding",
          "binds data of its own (a collection, a data path or key, or a container that scopes data), which a node of the journey's own cannot"
        );
      case "H":
        return said(
          "presentation.entry-unusable",
          `is a node of the journey's own, and a journey holding such nodes needs an id a component could have (a letter first, then letters, digits, _ or -), which "${journey.id}" is not`
        );
      default:
        return said(
          "presentation.entry-unusable",
          `would keep its answer at @${journey.id}.${String(id)}, a key the form's own data already uses, so the answer would be sent as a form value; give it another id`
        );
    }
  };

  /** Where a finding about an own node is drawn: on the node it names, told apart from others on its page sharing its id. */
  const ownPlace = (node: OwnNode): DiagnosticPlace => {
    if (node.placeOn === undefined) {
      return {};
    }
    return node.placeRepeat > 0
      ? { ownNodeId: node.placeOn, ownNodeRepeat: node.placeRepeat }
      : { ownNodeId: node.placeOn };
  };

  /**
   * Everything wrong with one entry of a page's own, node by node in document order,
   * each finding on the node it is about (`ownNodeId`). An entry a rule drops (A, B, C, H or I)
   * places nothing, so what else is wrong in it is beside the point: only why it is dropped is
   * said — every node that drops it, rule H once.
   */
  const reportOwnEntry = (entry: OwnEntry): void => {
    const pageId = entry.pageId;
    const pageIndexAt = entry.pageAt;
    if (entry.reviewDropped) {
      report(
        "error",
        "page.review-form-field",
        `${entry.entryName} on page "${pageId}" shows or fills a form field, but "${pageId}" is a Check answers page, which lists the answers and asks none, so it is not drawn. Keep only content of the journey's own there (a declaration), and ask the field on an earlier page.`,
        {
          pageId,
          pageIndex: pageIndexAt,
          ...(entry.entryId !== undefined ? { entryId: entry.entryId, ownNodeId: entry.entryId } : {})
        }
      );
      return;
    }
    if (entry.dropped) {
      let saidH = false;
      for (const node of entry.nodes) {
        if (node.kind === "reference" || node.rule === "" || (node.rule === "H" && saidH)) {
          continue;
        }
        saidH = saidH || node.rule === "H";
        const { code, message } = droppedFinding(entry, node);
        report("error", code, message, {
          pageId,
          pageIndex: pageIndexAt,
          rule: node.rule,
          ...ownPlace(node),
          ...(code === "presentation.entry-unusable" && entry.entryId !== undefined ? { entryId: entry.entryId } : {})
        });
      }
      return;
    }
    for (const node of entry.nodes) {
      const place: DiagnosticPlace = { pageId, pageIndex: pageIndexAt, ...ownPlace(node) };
      if (node.kind === "reference") {
        // Rule D: a reference in an own layout shows a form component other than the form itself.
        const holder = node.parent !== undefined && node.parent.id !== undefined ? node.parent.id : entry.entryName;
        const componentName: unknown = node.settings.componentId;
        const shown = referencedComponent(componentName);
        if (shown !== undefined) {
          checkEntryField(pageId, pageIndexAt, shown, ownPlace(node));
        } else if (componentName === root.id) {
          report(
            "error",
            "page.root-component",
            `A reference in ${holder} on page "${pageId}" shows the form itself (${root.id}), so it is skipped: nothing is drawn in its place.`,
            {
              ...place,
              componentId: root.id,
              rule: "D"
            }
          );
        } else {
          const what =
            typeof componentName === "string" && componentName !== ""
              ? `${componentName}, which is not a component of the form`
              : "no component of the form";
          report(
            "error",
            "page.unknown-component",
            `A reference in ${holder} on page "${pageId}" shows ${what}, so it is skipped: nothing is drawn in its place.`,
            {
              ...place,
              ...(typeof componentName === "string" && componentName !== "" ? { componentId: componentName } : {}),
              rule: "D"
            }
          );
        }
        continue;
      }
      const id = node.id as string;
      const named = node.parent === undefined ? id : `${id} (in ${entry.entryName})`;
      // Ids the designer refuses though the runtime reads them: a page's, and its own prefix.
      if (pageIds.has(id)) {
        report(
          "error",
          "field.id-clash",
          `${named} on page "${pageId}" has the id of a page of the journey ("${id}"); a node of the journey's own needs an id no page has, as the texts of both are translated by their id.`,
          place
        );
      } else if (id === "journey" || id.startsWith("journey-")) {
        report(
          "error",
          "field.id-clash",
          `${named} on page "${pageId}" has an id starting with "journey", which the designer keeps for its own nodes; give it another id.`,
          place
        );
      }
      switch (node.kind) {
        case "worked-out":
          checkWorkedOut(node, named, place);
          break;
        case "ignored":
          reportIgnoredWorkedOut(node, named, place);
          break;
        case "alias":
          checkAlias(node, named, place);
          break;
        case "layout": {
          if (node.settings.fills !== undefined) {
            reportUnusedFills(entry, node, named, place);
          }
          if (node.mapped) {
            // What it holds that shows a form field: the first, in words.
            const first = entry.nodes.find((inner) => {
              let around = inner.parent;
              while (around !== undefined && around !== node) {
                around = around.parent;
              }
              return (
                around === node &&
                (inner.kind === "alias" ||
                  inner.kind === "worked-out" ||
                  (inner.kind === "reference" && referencedComponent(inner.settings.componentId) !== undefined))
              );
            }) as OwnNode;
            const field =
              first.kind === "reference"
                ? (first.settings.componentId as string)
                : ((first.kind === "alias"
                    ? journeyOwn(aliasOf, first.id as string)
                    : journeyOwn(workedOutOf, first.id as string)) as string);
            const shows =
              first.kind === "reference"
                ? `holds ${field}, a form field`
                : `holds ${first.id as string}, which ${first.kind === "alias" ? "fills" : "works out"} ${field}`;
            checkHidesFormField(node, named, place, shows, field);
          }
          checkOwnRules(node, named, place);
          break;
        }
        case "field": {
          if (node.settings.fills !== undefined) {
            reportUnusedFills(entry, node, named, place);
          } else if (
            workedOutReads.get(pageId)?.has(id) !== true &&
            !ownRuleReaders.has(id) &&
            options.isValueless?.(node.held as unknown as ComponentNode) !== true
          ) {
            // A plugin's type the host says holds no answer (a link) has nothing to keep.
            report(
              "warning",
              "field.goes-nowhere",
              `${named} on page "${pageId}" fills no form field, and no worked-out value or rule of the journey reads it, so its answer is kept in the browser only: checked there and kept in drafts, never sent, printed or exported. That is allowed — to send it, set the form field it fills.`,
              place
            );
          }
          checkOwnRules(node, named, place);
          break;
        }
        default:
          if (node.settings.fills !== undefined) {
            reportUnusedFills(entry, node, named, place);
          }
          checkOwnRules(node, named, place);
      }
    }
  };

  /**
   * `component.placed-twice`: a form field a page places more than once, where one of
   * them is the page's own doing — an alias filling it, or a reference in an own layout showing
   * it (or what holds it) — beside a listing or another of those. Said once, for the outermost
   * component placed so, as `component.multiple-pages` is.
   */
  const checkPlacedTwice = (page: JourneyPage, at: number): void => {
    type Placement = {
      key: string;
      via: string;
      own: string | undefined;
      kind: "listed" | "reference" | "alias";
      holder?: string;
    };
    const placements = new Map<string, Placement[]>();
    const place = (componentId: string, placement: Placement): void => {
      const subtree: ComponentNode[] = [index.nodeById.get(componentId) as ComponentNode];
      while (subtree.length > 0) {
        const node = subtree.pop() as ComponentNode;
        const list = placements.get(node.id) ?? [];
        if (!list.some((existing) => existing.key === placement.key)) {
          list.push(placement);
        }
        placements.set(node.id, list);
        for (const group of Object.values<ComponentNode[] | null | undefined>(node.children ?? {})) {
          for (const child of group ?? []) {
            subtree.push(child);
          }
        }
      }
    };
    let ownPlaced = false as boolean;
    (page.components ?? []).forEach((listed: unknown, entryAt) => {
      if (typeof listed === "string" || (isRecord(listed) && listed.type === PRESENTATION_REFERENCE_TYPE)) {
        const componentId =
          typeof listed === "string"
            ? referencedComponent(listed)
            : referencedComponent(isRecord(listed.configuration) ? listed.configuration.componentId : undefined);
        if (componentId !== undefined) {
          place(componentId, { key: `listed:${entryAt}`, via: componentId, own: undefined, kind: "listed" });
        }
        return;
      }
      const entry = ownEntryAt.get(`${at}:${entryAt}`);
      if (entry === undefined || entry.dropped || entry.reviewDropped) {
        return;
      }
      entry.nodes.forEach((node, position) => {
        if (node.kind === "reference") {
          const shown = referencedComponent(node.settings.componentId);
          if (shown !== undefined) {
            ownPlaced = true;
            const holder = node.parent !== undefined && node.parent.id !== undefined ? node.parent.id : entry.entryName;
            place(shown, {
              key: `reference:${entryAt}:${position}`,
              via: shown,
              own: node.placeOn,
              kind: "reference",
              holder
            });
          }
        } else if (node.kind === "alias") {
          ownPlaced = true;
          place(journeyOwn(aliasOf, node.id as string) as string, {
            key: `alias:${node.id as string}`,
            via: node.id as string,
            own: node.id,
            kind: "alias"
          });
        }
      });
    });
    if (!ownPlaced) {
      return;
    }
    for (const node of index.order) {
      const list = placements.get(node.id);
      if (list === undefined || list.length < 2 || !list.some((placement) => placement.kind !== "listed")) {
        continue;
      }
      const parent = index.parentOf.get(node.id);
      const parentList = parent !== undefined ? placements.get(parent) : undefined;
      if (
        parentList !== undefined &&
        parentList.length === list.length &&
        list.every((placement) => parentList.indexOf(placement) >= 0)
      ) {
        continue;
      }
      const words = list.map((placement) => {
        if (placement.kind === "alias") {
          return `filled by ${placement.via}`;
        }
        if (placement.kind === "reference") {
          return `shown by a reference in ${placement.holder as string}${placement.via === node.id ? "" : ` (inside ${placement.via})`}`;
        }
        return `listed on the page${placement.via === node.id ? "" : ` (inside ${placement.via})`}`;
      });
      const said =
        words.length <= 1
          ? words.join("")
          : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1] as string}`;
      const asked = list.some((placement) => placement.kind === "alias");
      const second = list[1] as Placement;
      const own = second.own ?? list.find((placement) => placement.own !== undefined)?.own;
      report(
        "warning",
        "component.placed-twice",
        `${node.id} is placed ${list.length === 2 ? "twice" : `${list.length} times`} on page "${page.id}": ${said}. ${
          asked
            ? "Each shows the same answer, so the page asks it more than once"
            : "The page draws it once, where it comes first, and the other shows nothing"
        }; place it once.`,
        { pageId: page.id, pageIndex: at, componentId: node.id, ...(own !== undefined ? { ownNodeId: own } : {}) }
      );
    }
  };
  return { checkEntryField, reportOwnEntry, checkPlacedTwice };
}
