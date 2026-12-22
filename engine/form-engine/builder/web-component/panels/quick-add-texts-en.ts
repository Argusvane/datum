/**
 * The canvas's quick-add card's English, in the lazy chunk the canvas loads on the first quick add,
 * kept out of the eager table in `logic/builder-texts.ts` (to keep the eager bundle small). Read only
 * by `quick-add-card.ts`, through this module's `areaWords`; a host catalog words them by key as any
 * other. `engine/tests/builder/builder-texts.test.ts` holds each key to exactly one table and each
 * table to its own readers.
 */
import { areaText } from "../../logic/builder-texts.js";

export const QUICK_ADD_EN = {
  "canvas.quickAdd.dialog": "Add a component",
  "canvas.quickAdd.filter": "Filter components",
  "canvas.quickAdd.none": "No component that fits here matches.",
  "canvas.quickAdd.all": "All components",
  "canvas.quickAdd.after": "Goes after {name}",
  "canvas.quickAdd.before": "Goes before {name}"
} as const;

export const { areaWords } = /* @__PURE__ */ areaText(QUICK_ADD_EN);
