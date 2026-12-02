/**
 * A form component's rename followed into the journeys' stored block: the
 * configuration-level half of `journey-references.ts`, kept out of the Journeys mode's chunk.
 * `<datum-form-builder>` rewrites the definition's journeys with it whenever its
 * Journeys mode is not registered — a `features` list without `journeys`, a hidden workspace, the chunk still coming
 * or failed — so a rename is followed whether or not the mode ever loads. The mode itself reaches
 * the same functions through `journey-references.ts`, which re-exports them.
 *
 * The references are the reference index's (`../references/rewrite-journeys.ts`), which holds the
 * rule each kind follows; the functions here keep the names the builder and its hosts call.
 *
 * Pure: every function returns what it was given, the same object, when nothing in it names the
 * old id. Static and free of work at import.
 */
import type { Journey, JourneyConfiguration, JourneyPageEntry } from "../../core/schema/journey.js";
import { renameJourneyReferencesIn } from "../references/rewrite-journeys.js";

export { isScopedPath, renameConditionPaths, renamePathSegment, renameReviewLabels } from "../references/rewrite-journeys.js";
export { JOURNEY_OWN_RULE_KEYS as OWN_RULE_KEYS } from "../references/collect-journeys.js";

/** Every reference counts, whatever the journey: the callers below hand in one journey, page or entry of their own. */
const ANY = (): boolean => true;

/**
 * One entry of a page with the component `from` renamed to `to`: an id, or a node
 * the presentation owns with everything under it — its references, what it fills or works out,
 * and the form paths its rules read. The entry itself when nothing in it names `from`; a node
 * that does is copied with its keys in their order, every other key as it was.
 */
export function renameEntry(entry: JourneyPageEntry, from: string, to: string): JourneyPageEntry {
  if (typeof entry === "string") {
    return entry === from ? to : entry;
  }
  const held = { journeys: [{ id: "", pages: [{ id: "", components: [entry] }] }] } as unknown as JourneyConfiguration;
  const renamed = renameJourneyReferencesIn(held, from, to, ANY);
  return renamed === held ? entry : (renamed!.journeys![0]!.pages[0]!.components![0] as JourneyPageEntry);
}

/**
 * One journey with the component `from` renamed to `to` in its pages' components — ids, and the
 * nodes the presentation owns — and conditions.
 */
export function renameJourneyReferences(journey: Journey, from: string, to: string): Journey {
  const held = { journeys: [journey] } as JourneyConfiguration;
  const renamed = renameJourneyReferencesIn(held, from, to, ANY);
  return renamed === held ? journey : renamed!.journeys![0]!;
}

/**
 * The block with the component `from` renamed to `to` in every usable journey it declares,
 * listed or not (a later journey sharing an id is still a journey someone wrote); unreadable
 * journeys and every other key are kept as they are.
 */
export function renameReferencesInConfiguration(
  configuration: JourneyConfiguration | undefined,
  from: string,
  to: string
): JourneyConfiguration | undefined {
  return renameJourneyReferencesIn(configuration, from, to);
}
