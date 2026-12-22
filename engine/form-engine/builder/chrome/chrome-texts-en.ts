/**
 * The Header & footer panel's English, in the lazy chunk the builder loads on the panel's first
 * open, kept out of the eager table in `logic/builder-texts.ts` (to keep the eager bundle small).
 * Read only by `builder-chrome-panel.ts`, through this module's `areaWords`; a host catalog words
 * them by key as any other. The part type names (`chrome.partType.*`) stay in the eager table: the
 * header and footer summary in `shared/markup.ts` reads them too. `engine/tests/builder/builder-texts.test.ts`
 * holds each key to exactly one table and each table to its own readers.
 */
import { areaText } from "../logic/builder-texts.js";

export const CHROME_EN = {
  "chrome.title": "Header & footer",
  "chrome.tablist": "Header and footer",
  "chrome.tab.parts": "Parts",
  "chrome.more": "More",
  "chrome.viewJson": "View JSON",
  "chrome.json.label": "Header and footer JSON (read only)",
  "chrome.hint":
    "What the form shows above and below its fields, each part on a row of its own, in this order; a group puts its parts side by side. Texts are in the default language — their translations are in Languages. The application showing the form may add parts of its own after these.",
  "chrome.notPrimary": "The header and footer belong to the form. Open the form's tab to edit them.",
  "chrome.region.header": "Header",
  "chrome.region.footer": "Footer",
  "chrome.empty.header": "Nothing in the header yet. Add a part below.",
  "chrome.empty.footer": "Nothing in the footer yet. Add a part below.",
  "chrome.group.empty": "Nothing in this group yet.",
  "chrome.add.type": "Type of part to add",
  "chrome.add.typeGroup": "Type of part to add to the group",
  "chrome.add.button": "Add part",
  "chrome.add.group": "Add to group",
  "chrome.move.upLabel": "Move part {n} up",
  "chrome.move.up": "Move up",
  "chrome.move.downLabel": "Move part {n} down",
  "chrome.move.down": "Move down",
  "chrome.remove.label": "Remove part {n}",
  "chrome.remove": "Remove",
  "chrome.field.part": "Part",
  "chrome.field.place": "Place",
  "chrome.field.label": "Label (default: Language)",
  "chrome.field.hideLabel": "Hide the label (keep it for screen readers)",
  "chrome.field.src": "Image URL",
  "chrome.field.src.placeholder": "https://… or /logo.svg",
  "chrome.field.alt": "Alternative text",
  "chrome.field.href": "Link (optional)",
  "chrome.field.width": "Width (px)",
  "chrome.field.height": "Height (px)",
  "chrome.field.text": "Text",
  "chrome.field.html": "HTML (links, lists and emphasis are kept; scripts are not)",
  "chrome.field.html.label": "HTML",
  "chrome.field.level": "Level",
  "chrome.field.spread": "Spread",
  "chrome.field.lineUp": "Line up",
  "chrome.field.description": "The description from Form settings.",
  "chrome.choice.default": "Default",
  "chrome.choice.start": "Start",
  "chrome.choice.center": "Center",
  "chrome.choice.end": "End",
  "chrome.choice.levelDefault": "Default (h{level})",
  "chrome.choice.spaceBetween": "Space between",
  "chrome.choice.justifyDefault": "Default (space between)",
  "chrome.choice.middleDefault": "Default (middle)",
  "chrome.choice.top": "Top",
  "chrome.choice.middle": "Middle",
  "chrome.choice.bottom": "Bottom",
  "chrome.notApplied": "Not applied",
  "chrome.problems.title": "Open the Form panel at the problem",
  "chrome.problems.one": "{count} problem",
  "chrome.problems.other": "{count} problems",
  "chrome.discard": "Discard",
  "chrome.apply": "Apply"
} as const;

export const { areaWords } = /* @__PURE__ */ areaText(CHROME_EN);
