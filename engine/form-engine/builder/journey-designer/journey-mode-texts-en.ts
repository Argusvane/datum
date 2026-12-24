/**
 * The Journeys mode's English shared by the journey catalog and the mode: the journey's and a
 * page's text boxes (`journey.designer.ui.*`, the labels `JOURNEY_TEXT_FIELDS` names), the Languages
 * grid's rows for a journey (`journey.designer.grid.*`), and the mode's own bar and its settings'
 * headings (`journey.mode.*`).
 * `journey-catalog.ts` imports it, so it rides in the catalog's lazy chunk, which the mode, the
 * designer and the Overview already load; none of it is in the builder's first load. Read through
 * this module's `builderText` by `journey-catalog.ts`, `journey-mode-translations.ts`,
 * `journey-builder-mode.ts` and `journey-components.ts`; a host catalog words them by key as any
 * other. `engine/tests/builder/builder-texts.test.ts` holds each key to exactly one table and each
 * table to its own readers.
 */
import { areaText } from "../logic/builder-texts.js";

export const JOURNEY_MODE_EN = {
  "journey.designer.ui.when-the-server-cannot-be-reached": "When the server cannot be reached",
  "journey.designer.ui.journey-name": "Journey name",
  "journey.designer.ui.what-the-journey-picker-and-this-builder-s-list-ca":
    "What the journey picker and this builder's list call it. Renaming keeps the journey's id.",
  "journey.designer.ui.back-button": "Back button",
  "journey.designer.ui.continue-button": "Continue button",
  "journey.designer.ui.submit-button-the-last-page": "Submit button (the last step)",
  "journey.designer.ui.page-count-caption": "Step count caption",
  "journey.designer.ui.write-n-and-total-where-the-numbers-go": "Write {{n}} and {{total}} where the numbers go.",
  "journey.designer.ui.while-the-server-checks": "While the server checks",
  "journey.designer.ui.title": "Title",
  "journey.designer.ui.the-page-s-heading-blank-its-first-question-s-labe":
    "The step's heading. Blank: its first question's label.",
  "journey.designer.ui.description": "Description",
  "journey.designer.ui.submit-button": "Submit button",
  "journey.designer.grid.label": "Label",
  "journey.designer.grid.journey": "Journey “{name}”",
  "journey.designer.grid.page": "{name} · Step {number} · {title}",
  "journey.designer.grid.reviewRow": "Check answers row: {field}",
  "journey.mode.settings.label": "Journey",
  "journey.mode.settings.title": "Journeys",
  "journey.mode.view.group": "What the canvas shows",
  "journey.mode.opensAs.label": "The form opens as",
  "journey.mode.opensAs.whole": "The whole form",
  "journey.mode.opensAs.rowLabel": "Opens as",
  "journey.mode.opensAs.description":
    "What the form opens as where the host names nothing; choosing a journey makes it the default. Whichever it is, any journey saved here is accepted by the server as a way to submit.",
  "journey.mode.opensAs.default": "Default: {name}.",
  "journey.mode.opensAs.open": "Open the journeys",
  "journey.mode.view.map": "Map",
  "journey.mode.view.mapTitle": "See every way a person can move through the steps",
  "journey.mode.view.mapLoading": "Drawing the map…",
  "journey.mode.view.step": "Step",
  "journey.mode.view.stepTitle": "Edit one step as the person sees it: its fields, heading and buttons"
} as const;

export const { builderText } = /* @__PURE__ */ areaText(JOURNEY_MODE_EN);
