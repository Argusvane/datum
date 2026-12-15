import { extractDependencies } from "../rules/dependencies/dependency-extractor.js";
import { PRESENTATION_REFERENCE_TYPE, PRESENTATION_VALUE_TYPE, type PresentationNode } from "../schema/journey.js";
import { isRecord } from "../util/values.js";
import { journeyEntryPlacesForm, journeyOwnNodeRule } from "./journey-path.js";
import { journeyHoldsOwnAnswer, journeyLeadingSegment, journeyOwn } from "./journey-shared.js";
import type { JourneyDiagnosis } from "./journey-diagnostic-context.js";
import { ruleOf } from "./journey-diagnostic-reading.js";

/**
 * The nodes a journey's pages own, read once before anything is judged: which ids are the
 * journey's own, which entries its pages draw, and what each node of an entry in use is to the
 * runtime (`readOwnNodes`); and what a path of the form reads of them (`presentationRead`).
 */

/**
 * What a node of an own entry is to the runtime, as the presentation index reads it: a
 * reference to a form component, an own field kept in the browser, an alias in use, a
 * worked-out value in use or one ignored (rules E, G), an own layout, or content holding no
 * answer (a text, a button — or a node whose `fills` is ignored for holding none, rule F).
 */
export type OwnKind = "reference" | "field" | "alias" | "worked-out" | "ignored" | "layout" | "content";
/** A node of an own entry, as the checks read it. */
export interface OwnNode {
  /** The node as written. */
  held: Record<string, unknown>;
  kind: OwnKind;
  /** Its own id, when it has one to go by (a non-empty string); never for a reference. */
  id: string | undefined;
  /** What a finding about it is drawn on: its own id, else that of the own node around it. */
  placeOn: string | undefined;
  /** How many own nodes on its page before the one it is drawn on share that one's id (`ownNodeRepeat`). */
  placeRepeat: number;
  /** The own node holding it; `undefined` for the entry written on the page. */
  parent: OwnNode | undefined;
  settings: Record<string, unknown>;
  /** The rule it breaks by itself (A, B, C, H or I), `""` when none; `""` for a reference. */
  rule: "" | "A" | "B" | "C" | "H" | "I";
  /** Its id is that of an own node met before it in the presentation (rule A). */
  repeated: boolean;
  /**
   * It is, or holds, an alias, a worked-out value or a reference in use: its own visibility is
   * never read (`PresentationIndex.mapped`), since hiding it would hide a form field.
   */
  mapped: boolean;
  /** What it holds, in document order. */
  children: OwnNode[];
}
/** An entry a page lists that is a node of the journey's own, with the nodes it holds. */
export interface OwnEntry {
  entryId: string | undefined;
  /** The entry's id, else "entry n" by its place on the page. */
  entryName: string;
  pageAt: number;
  pageId: string;
  /** The entry's nodes in document order, the entry first. */
  nodes: OwnNode[];
  /** A node in it breaks rule A, B, C, H or I: the page does not draw it, on both sides. */
  dropped: boolean;
  /**
   * It sits on a review page and places a form field there (`journeyEntryPlacesForm`): the
   * ownership drops it whole, on both sides (`page.review-form-field`).
   */
  reviewDropped: boolean;
}

/** What {@link readOwnNodes} reads off a journey's pages. */
export interface OwnNodes {
  /** Alias id -> the form field it fills, as the ownership reads it. */
  aliasOf: Record<string, string>;
  /** Worked-out value id -> the form field it sets, as the ownership reads it. */
  workedOutOf: Record<string, string>;
  /**
   * The id of every own node written on a page that no form component has -> the form field
   * to read in its place, in words, when it fills or works one out: what no condition and no
   * rule of the form may read.
   */
  ownIds: Map<string, string | undefined>;
  /** A page's own entries in use, by id: what a page without a title borrows its heading from. */
  ownEntries: Map<string, PresentationNode>;
  /** `pageIndex:entryIndex` -> the entry. */
  ownEntryAt: Map<string, OwnEntry>;
  /** Own node id -> the node, for the entries in use. */
  ownNodeById: Map<string, { node: OwnNode; entry: OwnEntry }>;
  /**
   * Page id -> the own value fields on it — plain fields and aliases — in document order: what a
   * worked-out value there reads (the presentation index's `sourceIds`, keyed as it keys them).
   */
  sourcesOf: Map<string, string[]>;
  /** Page id -> what the expressions of the worked-out values on it read. */
  workedOutReads: Map<string, Set<string>>;
  /**
   * Own node id -> the ids of the own nodes whose rules read it (by its id or its key's leading
   * segment): only the rules the browser reads for that node's kind ({@link ownRulesRead}).
   */
  ownRuleReaders: Map<string, Set<string>>;
}

/** The rules of an own node the browser reads, by the name the Rules tab gives them. */
export const OWN_RULES: ReadonlyArray<[string, string]> = [
  ["visibleWhen", "visibility rule"],
  ["enabledWhen", "enabled rule"],
  ["readonlyWhen", "read-only rule"],
  ["requiredWhen", "required rule"]
];
/**
 * The rules the browser reads on an own node of a kind (the overlay): a field all
 * four; an alias its Required-when alone, the rest being its form field's; a layout and content
 * holding no answer their visibility, enabled and read-only rules — a layout showing a form
 * field not its visibility, which would hide it; a worked-out value, ignored or not, and a
 * reference none. What `checkOwnRules` judges, and the only rules that count as reading a field.
 */
export function ownRulesRead(node: OwnNode): readonly string[] {
  if (node.kind === "field") {
    return ["visibleWhen", "enabledWhen", "readonlyWhen", "requiredWhen"];
  }
  if (node.kind === "alias") {
    return ["requiredWhen"];
  }
  if (node.kind === "layout" || node.kind === "content") {
    return node.mapped ? ["enabledWhen", "readonlyWhen"] : ["visibleWhen", "enabledWhen", "readonlyWhen"];
  }
  return [];
}

/**
 * The nodes the journey's pages own, read once, before anything is judged, in the presentation's own order (pages, entries, each
 * entry's nodes in document order), which is the order the usability rules are asked in: which
 * ids are the journey's own, which entries its pages draw, and what each node of an entry in
 * use is to the runtime. What is in use is never decided here: an entry is dropped exactly
 * when one of its nodes breaks a rule the shared `journeyOwnNodeRule` names (as
 * `journeyOwnNodeUsable` asks it), and what an alias fills or a worked-out value sets is read
 * off the ownership. The findings themselves are made with the page
 * (`journey-own-entry-checks.ts`).
 */
export function readOwnNodes(diagnosis: JourneyDiagnosis): OwnNodes {
  const { pages, journey, index, nodeRecord, formKeys, ownership, referencedComponent } = diagnosis;
  const aliasOf = ownership.aliasOf ?? (Object.create(null) as Record<string, string>);
  const workedOutOf = ownership.workedOutOf ?? (Object.create(null) as Record<string, string>);
  const ownIds = new Map<string, string | undefined>();
  const ownEntries = new Map<string, PresentationNode>();
  const ownEntryAt = new Map<string, OwnEntry>();
  const ownNodeById = new Map<string, { node: OwnNode; entry: OwnEntry }>();
  const sourcesOf = new Map<string, string[]>();
  const workedOutReads = new Map<string, Set<string>>();
  const ownRuleReaders = new Map<string, Set<string>>();
  const seenOwn = Object.create(null) as Record<string, true>;
  pages.forEach((page, at) => {
    /** Own id -> how many own nodes on this page have it so far (`placeRepeat`). */
    const onPage = Object.create(null) as Record<string, number>;
    (page.components ?? []).forEach((listed: unknown, entryAt) => {
      if (
        listed === null ||
        typeof listed !== "object" ||
        (listed as { type?: unknown }).type === PRESENTATION_REFERENCE_TYPE
      ) {
        // An id, or a reference at the top of the page: read with the page, as an id is.
        return;
      }
      const entryRecord = listed as Record<string, unknown>;
      const entryId = typeof entryRecord.id === "string" && entryRecord.id !== "" ? entryRecord.id : undefined;
      const info: OwnEntry = {
        entryId,
        entryName: entryId ?? `entry ${entryAt + 1}`,
        pageAt: at,
        pageId: page.id,
        nodes: [],
        dropped: false,
        reviewDropped: false
      };
      // A stack of its own, children pushed last first: document order, however deep a
      // hand-written page nests. Whatever is an object is a node, as the shared rules read it.
      const stack: Array<{ held: unknown; parent: OwnNode | undefined }> = [{ held: entryRecord, parent: undefined }];
      while (stack.length > 0) {
        const { held, parent } = stack.pop() as { held: unknown; parent: OwnNode | undefined };
        if (held === null || typeof held !== "object") {
          continue;
        }
        const record = held as Record<string, unknown>;
        const settings = isRecord(record.configuration) ? record.configuration : {};
        if (record.type === PRESENTATION_REFERENCE_TYPE) {
          const reference: OwnNode = {
            held: record,
            kind: "reference",
            id: undefined,
            placeOn: parent?.placeOn,
            placeRepeat: parent?.placeRepeat ?? 0,
            parent,
            settings,
            rule: "",
            repeated: false,
            mapped: false,
            children: []
          };
          info.nodes.push(reference);
          parent?.children.push(reference);
          continue;
        }
        const id: unknown = record.id;
        const repeated = typeof id === "string" && journeyOwn(seenOwn, id) === true;
        const rule = journeyOwnNodeRule(
          record as unknown as PresentationNode,
          nodeRecord,
          seenOwn,
          journey.id,
          formKeys
        );
        const ownId = typeof id === "string" && id !== "" ? id : undefined;
        if (ownId !== undefined && !index.nodeById.has(ownId) && !ownIds.has(ownId)) {
          const filled = journeyOwn(aliasOf, ownId);
          const worked = journeyOwn(workedOutOf, ownId);
          let formField: string | undefined;
          if (filled !== undefined) {
            formField = `${filled}, the form field it fills,`;
          } else if (worked !== undefined) {
            formField = `${worked}, the form field it works out,`;
          }
          ownIds.set(ownId, formField);
        }
        let kind: OwnKind;
        if (record.type === PRESENTATION_VALUE_TYPE) {
          kind = ownId !== undefined && journeyOwn(workedOutOf, ownId) !== undefined ? "worked-out" : "ignored";
        } else if (record.children !== undefined) {
          kind = "layout";
        } else if (ownId !== undefined && journeyOwn(aliasOf, ownId) !== undefined) {
          kind = "alias";
        } else if (journeyHoldsOwnAnswer(record as { type: string })) {
          kind = "field";
        } else {
          kind = "content";
        }
        let placeRepeat = parent?.placeRepeat ?? 0;
        if (ownId !== undefined) {
          placeRepeat = journeyOwn(onPage, ownId) ?? 0;
          onPage[ownId] = placeRepeat + 1;
        }
        const node: OwnNode = {
          held: record,
          kind,
          id: ownId,
          placeOn: ownId ?? parent?.placeOn,
          placeRepeat,
          parent,
          settings,
          rule,
          repeated,
          mapped: false,
          children: []
        };
        info.nodes.push(node);
        parent?.children.push(node);
        const children: unknown = record.children;
        if (children !== null && typeof children === "object") {
          const slots = Object.keys(children);
          for (let slotIndex = slots.length - 1; slotIndex >= 0; slotIndex -= 1) {
            const group: unknown = (children as Record<string, unknown>)[slots[slotIndex] as string];
            if (Array.isArray(group)) {
              for (let childIndex = group.length - 1; childIndex >= 0; childIndex -= 1) {
                stack.push({ held: group[childIndex], parent: node });
              }
            }
          }
        }
      }
      info.dropped = info.nodes.some((node) => node.kind !== "reference" && node.rule !== "");
      info.reviewDropped =
        !info.dropped && page.kind === "review" && journeyEntryPlacesForm(entryRecord as unknown as PresentationNode);
      ownEntryAt.set(`${at}:${entryAt}`, info);
      if (info.dropped || info.reviewDropped) {
        return;
      }
      if (entryId !== undefined) {
        ownEntries.set(entryId, entryRecord as unknown as PresentationNode);
      }
      for (const node of info.nodes) {
        // What shows a form field — an alias or a worked-out value in use, a reference naming a
        // form component — makes it and every own node around it "mapped".
        const shows =
          node.kind === "alias" ||
          node.kind === "worked-out" ||
          (node.kind === "reference" && referencedComponent(node.settings.componentId) !== undefined);
        for (
          let around: OwnNode | undefined = shows ? node : undefined;
          around !== undefined && !around.mapped;
          around = around.parent
        ) {
          around.mapped = true;
        }
        if (node.id === undefined) {
          continue;
        }
        ownNodeById.set(node.id, { node, entry: info });
        if (node.kind === "field" || node.kind === "alias") {
          const sources = sourcesOf.get(page.id) ?? [];
          sources.push(node.id);
          sourcesOf.set(page.id, sources);
        }
        if (node.held.type === PRESENTATION_VALUE_TYPE) {
          const value = ruleOf(node.settings.value);
          const reads = workedOutReads.get(page.id) ?? new Set<string>();
          for (const path of value !== undefined ? extractDependencies(value) : []) {
            reads.add(path);
            reads.add(journeyLeadingSegment(path));
          }
          workedOutReads.set(page.id, reads);
        }
      }
      // Once every node of the entry is known to be mapped or not: what each one's rules that
      // the browser reads read.
      for (const node of info.nodes) {
        const rules = node.held.rules;
        if (node.id !== undefined && isRecord(rules)) {
          for (const key of ownRulesRead(node)) {
            const rule = ruleOf(rules[key]);
            for (const path of rule !== undefined ? extractDependencies(rule) : []) {
              for (const read of [path, journeyLeadingSegment(path)]) {
                if (read !== node.id) {
                  const readers = ownRuleReaders.get(read) ?? new Set<string>();
                  readers.add(node.id);
                  ownRuleReaders.set(read, readers);
                }
              }
            }
          }
        }
      }
    });
  });
  return {
    aliasOf,
    workedOutOf,
    ownIds,
    ownEntries,
    ownEntryAt,
    ownNodeById,
    sourcesOf,
    workedOutReads,
    ownRuleReaders
  };
}

/**
 * What a form-scoped path reads of the journey's own, when it does: the id of a
 * node a page owns (that no form component has), by the path itself or its leading segment,
 * or a key under `@`, where a browser keeps such answers. `instead` names the form field the
 * node fills or works out, when it has one.
 */
export function presentationRead(
  diagnosis: JourneyDiagnosis,
  ownNodes: OwnNodes,
  path: string,
  anyKey: boolean
): { what: string; instead: string | undefined } | undefined {
  const { journey, componentOfPath } = diagnosis;
  const { ownIds } = ownNodes;
  const leading = journeyLeadingSegment(path);
  if (path.startsWith("@")) {
    if (!anyKey && leading !== `@${journey.id}`) {
      return undefined;
    }
    const own = leading === `@${journey.id}` ? journeyLeadingSegment(path.slice(leading.length + 1)) : "";
    return {
      what: `${path}, where the browser keeps the answer of a field the journey's pages own`,
      instead: ownIds.get(own)
    };
  }
  if (componentOfPath(path) !== undefined) {
    return undefined;
  }
  const id = ownIds.has(path) ? path : leading;
  return ownIds.has(id)
    ? { what: `${path}, a field of journey "${journey.id}"'s own`, instead: ownIds.get(id) }
    : undefined;
}
