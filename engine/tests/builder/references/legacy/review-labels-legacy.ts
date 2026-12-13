// A frozen copy of the code the reference index replaced, kept as the differential tests' oracle.
import { moveTranslations, type FormTranslations } from "../../../../form-engine/core/localization/translations.js";
import { isRecord } from "../../../../form-engine/core/util/values.js";
import type { RenamedTextId } from "../../../../form-engine/builder/controller/translation-rules.js";
/**
 * `map` with every Check answers step's row wording for the component `from` moved to `to`, in
 * every language: a step words its rows by component id (`journeys › <journey id> › pages ›
 * <page id> › review › labels › <component id>`), so a renamed component's row keeps its
 * translations as the step's configuration keeps its wording. Read from the map, not from the
 * journeys, so the move is the same whether or not the Journeys mode is loaded. Each row moved is
 * pushed on `renamed` when the caller passes a list, for the change event.
 */
export function moveReviewLabelTexts(
  map: FormTranslations,
  from: string,
  to: string,
  renamed?: RenamedTextId[]
): FormTranslations {
  const rows = new Map<string, { journeyId: string; pageId: string }>();
  for (const locale of Object.values(map)) {
    for (const [journeyId, journey] of Object.entries(
      isRecord(locale) && isRecord(locale.journeys) ? locale.journeys : {}
    )) {
      for (const [pageId, page] of Object.entries(isRecord(journey) && isRecord(journey.pages) ? journey.pages : {})) {
        const labels = isRecord(page) && isRecord(page.review) ? page.review.labels : undefined;
        if (isRecord(labels) && Object.prototype.hasOwnProperty.call(labels, from)) {
          rows.set(JSON.stringify([journeyId, pageId]), { journeyId, pageId });
        }
      }
    }
  }
  let next = map;
  for (const { journeyId, pageId } of rows.values()) {
    const path = ["pages", pageId, "review", "labels"];
    next = moveTranslations(
      next,
      { kind: "journeys", owner: journeyId, path: [...path, from] },
      { kind: "journeys", owner: journeyId, path: [...path, to] }
    );
    renamed?.push({ kind: "journeys", owner: journeyId, within: "labels", path, from, to });
  }
  return next;
}
