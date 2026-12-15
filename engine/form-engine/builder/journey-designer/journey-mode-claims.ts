/**
 * What the journeys hold of the form's room, read by the Journeys mode (`journey-builder-mode.ts`)
 * over its catalog and the designers it has built: the pages they hold toward the kernel's cap on
 * pages in all, and the ids their own nodes and pages carry, which the form's controller leaves to
 * them (`claimedIds`), so the form never makes or renames a component onto one.
 */
import type { JourneyConfiguration } from "../../core/schema/journey.js";
import { declaredPageCount } from "./journey-catalog.js";
import { JOURNEY_PAGE_TYPE, JOURNEY_PAGES_SLOT, writtenPageId, type JourneyModeModel } from "./journey-mode-model.js";
import { journeyOwnNodeIds, journeyPageIds, journeyTreeOwnIds } from "./journey-references.js";
import type { JourneyEntry } from "./journey-mode-entry.js";

/**
 * The pages the journeys hold toward the kernel's cap on pages in all (`kernelStructureLimits`),
 * leaving out journey `exceptId`: what the block declares, and for a built designer whatever
 * more its tree holds — a tree that cannot be written as it stands (a page id repeated, or an
 * Undo that brought pages back past the cap) is kept off the block until it can. So no journey
 * takes room another's open tree is still holding.
 */
export function heldPageCount(
  model: JourneyModeModel,
  entries: ReadonlyMap<string, JourneyEntry>,
  exceptId?: string
): number {
  const configuration = model.configuration;
  const all = declaredPageCount(configuration);
  let count = declaredPageCount(configuration, exceptId);
  for (const entry of entries.values()) {
    if (entry.id === exceptId || !entry.built || !model.journeys.some((listed) => listed.id === entry.id)) {
      continue;
    }
    const pages = (entry.controller.snapshot().children?.[JOURNEY_PAGES_SLOT] ?? []).filter(
      (node) => node.type === JOURNEY_PAGE_TYPE
    ).length;
    count += Math.max(0, pages - (all - declaredPageCount(configuration, entry.id)));
  }
  return count;
}

/**
 * The ids the presentations' own nodes carry, claimed for the form's controller:
 * every journey's as the catalog holds them, and every built designer's as its
 * tree stands — so an own node just added, renamed or removed is claimed or let go at once,
 * even while its tree cannot be written.
 */
export function claimedOwnIds(
  configuration: JourneyConfiguration | undefined,
  entries: ReadonlyMap<string, JourneyEntry>
): Set<string> {
  const ids = journeyOwnNodeIds(configuration);
  for (const entry of entries.values()) {
    if (entry.built) {
      for (const id of journeyTreeOwnIds(entry.controller.snapshot())) {
        ids.add(id);
      }
    }
  }
  return ids;
}

/**
 * The page ids the journeys hold, claimed for the form's controller alongside
 * {@link claimedOwnIds}: every journey's as the catalog holds them, and every built
 * designer's as its tree writes them. One the form already has is left out: that clash is
 * already in the file and stays the advisory `page.id-is-component-id`, so it never
 * holds back an edit of the component that has it.
 */
export function claimedPageIds(
  configuration: JourneyConfiguration | undefined,
  entries: ReadonlyMap<string, JourneyEntry>,
  formIds: readonly string[]
): Set<string> {
  const ids = journeyPageIds(configuration);
  for (const entry of entries.values()) {
    if (entry.built) {
      for (const page of entry.controller.snapshot().children?.[JOURNEY_PAGES_SLOT] ?? []) {
        ids.add(writtenPageId(page));
      }
    }
  }
  for (const id of formIds) {
    ids.delete(id);
  }
  return ids;
}

/** Every id the form's controller must leave to the journeys: own nodes' and pages'. */
export function claimedJourneyIds(
  configuration: JourneyConfiguration | undefined,
  entries: ReadonlyMap<string, JourneyEntry>,
  formIds: readonly string[]
): Set<string> {
  const ids = claimedOwnIds(configuration, entries);
  for (const id of claimedPageIds(configuration, entries, formIds)) {
    ids.add(id);
  }
  return ids;
}
