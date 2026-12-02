/**
 * How the translations map follows a component's rename. Two of its addresses name a component:
 * the owner its own texts are kept under (`components › <id>`), and the key a Check answers step's
 * row wording is kept under in each journey page that words its row (`journeys › <journey> ›
 * pages › <page> › review › labels › <id>`). Both move to the new id in every language; each row
 * moved is announced for whoever keeps entries under the same address.
 */
import { moveTranslations, type FormTranslations } from "../../core/localization/translations.js";
import type { RenamedTextId } from "../controller/translation-rules.js";
import { collectTranslationReferences } from "./collect-translations.js";

/**
 * `map` with every Check answers step's row wording for the component `from` moved to `to`, in
 * every language, page by page as the index finds the pages that word it (the first language that
 * has a page's row decides where the page comes). Each row moved is pushed on `renamed` when the
 * caller passes a list, for the change event.
 */
export function moveReviewLabelReferences(map: FormTranslations, from: string, to: string, renamed?: RenamedTextId[]): FormTranslations {
  const rows = new Map<string, { journeyId: string; pageId: string }>();
  for (const reference of collectTranslationReferences(map, undefined)) {
    if (reference.kind === "translation-review-label" && reference.target.type === "component" && reference.target.id === from) {
      const journeyId = reference.site.journey!.id;
      const pageId = reference.site.page!.id;
      rows.set(JSON.stringify([journeyId, pageId]), { journeyId, pageId });
    }
  }
  let next = map;
  for (const { journeyId, pageId } of rows.values()) {
    const path = ["pages", pageId, "review", "labels"];
    next = moveTranslations(next, { kind: "journeys", owner: journeyId, path: [...path, from] }, { kind: "journeys", owner: journeyId, path: [...path, to] });
    renamed?.push({ kind: "journeys", owner: journeyId, within: "labels", path, from, to });
  }
  return next;
}

/**
 * `map` with the component `from`'s translations under `to`: its own texts, and the row wording
 * of every Check answers step that words it ({@link moveReviewLabelReferences}).
 */
export function moveComponentTranslations(map: FormTranslations, from: string, to: string, renamed?: RenamedTextId[]): FormTranslations {
  return moveReviewLabelReferences(moveTranslations(map, { kind: "components", owner: from }, { kind: "components", owner: to }), from, to, renamed);
}
