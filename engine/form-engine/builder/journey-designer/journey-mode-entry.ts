/**
 * One journey's editing state in the Journeys mode (`journey-builder-mode.ts`): its controller, the
 * designer over it, and what it last reported; with the reads of its tree the mode measures edits
 * by (the pages as written, a page's rename, where focus goes after a deletion).
 */
import type { Journey } from "../../core/schema/journey.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { BuilderController } from "../controller/builder-controller.js";
import type { BuilderTextCatalog } from "../logic/builder-texts.js";
import type {
  JourneyEntryDesign,
  JourneyMapSubject,
  JourneyPreviewSubject,
  JourneyStepView
} from "./journey-designer.js";
import { JOURNEY_PAGE_TYPE, JOURNEY_PAGES_SLOT, JOURNEY_ROOT_ID, JOURNEY_ROOT_TYPE } from "./journey-mode-model.js";
import { slotChildren } from "../../core/tree/slots.js";

/** The tree the controllers hold before a journey is built on them: a journey with no pages, and no palette. */
export function idleRoot(): ComponentNode {
  return { id: JOURNEY_ROOT_ID, type: JOURNEY_ROOT_TYPE, configuration: {}, children: { [JOURNEY_PAGES_SLOT]: [] } };
}

/**
 * Where focus goes once a node of the tree `before` is deleted, as `after` stands (WCAG 2.4.3): the node now in its place, else the one before it, else what held it —
 * its page, or the journey. `undefined` when nothing was deleted.
 */
export function journeyNodeAfterRemoval(before: ComponentNode, after: ComponentNode): string | undefined {
  const kept = new Map<string, ComponentNode>();
  const index = (node: ComponentNode): void => {
    kept.set(node.id, node);
    for (const child of Object.values(node.children ?? {}).flat()) {
      index(child);
    }
  };
  index(after);
  const find = (node: ComponentNode): string | undefined => {
    for (const [slotId, children] of Object.entries(node.children ?? {})) {
      for (const [at, child] of children.entries()) {
        if (!kept.has(child.id)) {
          const left = slotChildren(kept.get(node.id), slotId) ?? [];
          return (left[at] ?? left[at - 1])?.id ?? node.id;
        }
        const found = find(child);
        if (found !== undefined) {
          return found;
        }
      }
    }
    return undefined;
  };
  return kept.has(before.id) ? find(before) : undefined;
}

/** One journey's editing state: its controller, the designer over it, and what it last reported. */
export interface JourneyEntry {
  id: string;
  controller: BuilderController;
  design?: JourneyEntryDesign | undefined;
  /** Page node id -> the page id it was last read or written as (`journey-tree.ts`). */
  pageIds: Map<string, string>;
  /** Route node id -> the page node it was found to go to by an id (`journey-tree.ts`). */
  routeLinks: Map<string, string>;
  /** Question node id -> the reference it was read from, as written (`journey-tree.ts`). */
  references: Map<string, Record<string, unknown>>;
  built: boolean;
  /** Set while the mode follows a rename of a node of the journey's own into its tree, so the follow-up is written with the rename, as one change. */
  following: boolean;
  /** Set while the controller is being built, so its own `init` is not an edit. */
  building: boolean;
  /** What Try it runs of this designer: one per build, so a designer built again starts the journey over. */
  previewSubject?: JourneyPreviewSubject | undefined;
  /** What the flow map draws of this designer: one per build, so a designer built again is drawn afresh. */
  mapSubject?: JourneyMapSubject | undefined;
  /** The Step view over this journey's controller: made when it is first shown, dropped with the designer. */
  step?: JourneyStepView | undefined;
  /** The journey as last reported, so a change that left it as it was (a draft keystroke) is not reported again. */
  reportedJson?: string | undefined;
  /** Each page node of the journey as last reported, with the page id it was written under: what a page rename is told by. */
  reportedPages?: ReadonlyArray<readonly [string, string]> | undefined;
  /** Why the tree last could not be written, so it is said once, not on every change. */
  lastProblem?: string | undefined;
  /** The tree as the last change left it: what a deletion is measured against, for where focus goes. */
  lastRoot?: ComponentNode | undefined;
  /** The builder's words the palette was last worded in, so a change of either relabels it (`JourneyDesigner.relabel`). */
  paletteWords?: { locale: string | undefined; catalog: BuilderTextCatalog | undefined } | undefined;
  unsubscribe: () => void;
}

/**
 * Each page node of a designer tree with the id its page is written under, in order: `journey`
 * is that tree as `journeyFromTree` wrote it, one page per page node. Empty when the two do not
 * line up, so nothing is read as a rename then.
 */
export function writtenPages(tree: ComponentNode, journey: Journey): Array<readonly [string, string]> {
  const nodes = (tree.children?.[JOURNEY_PAGES_SLOT] ?? []).filter((node) => node.type === JOURNEY_PAGE_TYPE);
  const pages = journey.pages;
  return nodes.length === pages.length
    ? nodes.map((node, at) => [node.id, (pages[at] as { id: string }).id] as const)
    : [];
}

/**
 * The pages of a journey whose id one edit changed: the same page node (or the node `renamed`
 * gave a new id) written under another id, the old id gone from the journey and the new one not
 * in it before. A page added or deleted, or two ids swapped, is no rename.
 */
export function pageRenames(
  before: ReadonlyArray<readonly [string, string]> | undefined,
  after: ReadonlyArray<readonly [string, string]>,
  renamed: { from: string; to: string } | undefined
): Array<{ from: string; to: string }> {
  if (!before || before.length === 0) {
    return [];
  }
  const was = new Map(before);
  const idsBefore = new Set(before.map(([, pageId]) => pageId));
  const idsAfter = new Set(after.map(([, pageId]) => pageId));
  const found: Array<{ from: string; to: string }> = [];
  for (const [nodeId, pageId] of after) {
    const old = was.get(nodeId) ?? (renamed !== undefined && renamed.to === nodeId ? was.get(renamed.from) : undefined);
    if (old !== undefined && old !== pageId && !idsAfter.has(old) && !idsBefore.has(pageId)) {
      found.push({ from: old, to: pageId });
    }
  }
  return found;
}
