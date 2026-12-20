/**
 * The inspector index: everything the inspector's tabs draw as a row, as one flat list in the
 * order the panel draws it (tab, then section, then row). The Field tab's settings come from the
 * inspector model; the panel's own rows (the about card's ID and Saves to, the form root's
 * Identity, Formulas and Browser assistants, each mode's rows), the rules the Logic tab offers
 * (or a step's ways), the Style tab's options and the line pointing to the Languages workspace
 * come from the panel, already worded and filtered, as plain data. No DOM and no controller: the
 * panel gathers the input (`DatumBuilderPropertiesElement`), and a search over every tab reads
 * the list.
 *
 * What the panel draws above the sections (the unknown-type note, hints, notes, a mode's
 * findings, choices and actions) is not listed: it stays drawn whatever a search finds. Nor is
 * a section's or a tab's own line of explanation, or a step's New rule.
 */
import { builderText, type BuilderTextOptions } from "../logic/builder-texts.js";
import type { InspectorModel, InspectorSection } from "./inspector-model.js";

/**
 * What an entry is: a setting of the model (`field`), one of the about card's rows (`about`),
 * a row of the form root's own sections (`formSetting`), a mode's row on the form root, chosen
 * (`modeSetting`) or only said (`modeNote`), a rule the Logic tab offers (`rule`), a step's way
 * (`way`), a Style option (`styleOption`), or the line pointing to Languages (`pointer`).
 */
export type InspectorEntryKind =
  "field" | "about" | "formSetting" | "modeSetting" | "modeNote" | "rule" | "way" | "styleOption" | "pointer";

/** The tab an entry is drawn on: Field (Settings, Step), Style or Logic. */
export type InspectorEntryTab = "properties" | "style" | "rules";

export interface InspectorEntry {
  kind: InspectorEntryKind;
  /**
   * What the panel addresses the row by, unique within its kind: a property path, `id` or
   * `savedAs`, the form root's setting (`identity.version`, `formulaErrors`), a mode row's id, a
   * rule key, a way's `way:<index>`, a Style option's `group:<group>` or `option:<class>`, or
   * `pointer`.
   */
  key: string;
  tab: InspectorEntryTab;
  /** The section it is drawn in: a model section's id, or the panel's own (`about`, `rules`, `styleOptions`). */
  sectionId: string;
  /** The section's heading as drawn; empty where the row is drawn under none (the about card, the Logic tab). */
  sectionLabel: string;
  label: string;
  /** What the row says of itself: a setting's description, a rule's, a mode row's words. */
  help?: string;
  /** The labels of its choices, for select-like controls and Style option groups. */
  choices: readonly string[];
  /** Extra everyday words a search also matches. None yet. */
  keywords: readonly string[];
}

/** One row of the panel's own, as the panel words it. */
export interface InspectorIndexRow {
  key: string;
  label: string;
  help?: string | undefined;
  /** The labels of the choices it offers, in order. */
  choices?: readonly string[] | undefined;
}

/** A section of the panel's own, as the panel draws it. */
export interface InspectorIndexSection {
  id: string;
  label: string;
  rows: readonly InspectorIndexRow[];
}

/** What the index is built from: what the panel draws, as plain data it already has. */
export interface InspectorIndexInput {
  /** The tabs the subject offers, in order (`inspectorTabs()`); a tab not offered lists nothing. */
  tabs: readonly InspectorEntryTab[];
  /**
   * The model as the panel draws it: without the settings the binding does not draw or a feature
   * leaves out, without the print part when it is off, and without the choices the host hid.
   */
  model: InspectorModel | undefined;
  /** The model sections the Style tab holds, when the subject has one (`STYLE_SECTION_IDS`). */
  styleSectionIds: ReadonlySet<string>;
  /** The about card's rows that are drawn: the ID, then Saves to. */
  about: readonly InspectorIndexRow[];
  /** The form root's own sections after the model's: Identity, Formulas, Browser assistants. */
  formSections?: readonly InspectorIndexSection[] | undefined;
  /** Each mode's section on the form root: its chosen rows, then the rows that only say something. */
  modeSettings?: ReadonlyArray<InspectorIndexSection & { notes: readonly InspectorIndexRow[] }> | undefined;
  /** The rules the Logic tab offers this subject, in order (`ruleDescriptorsFor`, or the mode's source). */
  rules?: readonly InspectorIndexRow[] | undefined;
  /** A step's ways, which the Logic tab draws in place of the rules. */
  ways?: readonly InspectorIndexRow[] | undefined;
  /** The Style tab's options as the panel words them, under their legend: a group or a lone toggle each. */
  styleOptions?: { label: string; rows: readonly InspectorIndexRow[] } | undefined;
  /** The line pointing to the Languages workspace, when one is drawn, in its words. */
  pointer?: { label: string } | undefined;
  /** The builder's words, for a section the model leaves untitled. */
  words?: BuilderTextOptions | undefined;
}

function entry(
  kind: InspectorEntryKind,
  tab: InspectorEntryTab,
  section: { id: string; label: string },
  row: InspectorIndexRow
): InspectorEntry {
  return {
    kind,
    key: row.key,
    tab,
    sectionId: section.id,
    sectionLabel: section.label,
    label: row.label,
    ...(row.help !== undefined && row.help !== "" ? { help: row.help } : {}),
    choices: row.choices ?? [],
    keywords: []
  };
}

/** A model section's rows, each a setting; a value map the panel has nothing to draw for is left out, as the panel leaves it. */
function sectionRows(section: InspectorSection): InspectorIndexRow[] {
  return section.fields
    .filter((field) => field.control !== "value-map" || field.valueMap !== undefined)
    .map((field) => ({
      key: field.propertyPath,
      label: field.label,
      help: field.description,
      choices: field.control === "select" ? field.choices.map((choice) => choice.label) : []
    }));
}

/** The last section that holds a translatable text: the pointer line is drawn at its end. */
function pointerSectionOf(sections: readonly InspectorSection[]): InspectorSection | undefined {
  return [...sections].reverse().find((section) => section.fields.some((field) => field.control === "localized-text"));
}

/** Every row the subject's tabs draw, in the order the panel draws them. */
export function buildInspectorIndex(input: InspectorIndexInput): InspectorEntry[] {
  const offered = new Set(input.tabs);
  const model = input.model !== undefined && input.model.mode !== "none" ? input.model : undefined;
  // The Style tab holds its sections only while the subject offers the tab; otherwise they stay on Field.
  const tabOf = (section: InspectorSection): InspectorEntryTab =>
    offered.has("style") && input.styleSectionIds.has(section.id) ? "style" : "properties";
  const sectionsOn = (tab: InspectorEntryTab): InspectorSection[] =>
    (model?.sections ?? []).filter((section) => tabOf(section) === tab);
  // The pointer is listed once, in the first tab that draws it.
  const pointerSection = input.pointer
    ? (pointerSectionOf(sectionsOn("properties")) ??
      (offered.has("style") ? pointerSectionOf(sectionsOn("style")) : undefined))
    : undefined;
  const modelEntries = (tab: InspectorEntryTab): InspectorEntry[] =>
    sectionsOn(tab).flatMap((section) => {
      const heading = {
        id: section.id,
        label: section.title ?? builderText("inspector.properties", undefined, input.words)
      };
      const rows = sectionRows(section).map((row) => entry("field", tab, heading, row));
      return section === pointerSection && input.pointer
        ? [...rows, entry("pointer", tab, heading, { key: "pointer", label: input.pointer.label })]
        : rows;
    });

  const out: InspectorEntry[] = [];
  for (const tab of input.tabs) {
    if (tab === "properties") {
      out.push(...input.about.map((row) => entry("about", tab, { id: "about", label: "" }, row)));
      out.push(...modelEntries(tab));
      for (const section of input.formSections ?? []) {
        out.push(...section.rows.map((row) => entry("formSetting", tab, section, row)));
      }
      for (const section of input.modeSettings ?? []) {
        out.push(...section.rows.map((row) => entry("modeSetting", tab, section, row)));
        out.push(...section.notes.map((row) => entry("modeNote", tab, section, row)));
      }
    } else if (tab === "style") {
      const options = input.styleOptions;
      if (options) {
        out.push(
          ...options.rows.map((row) => entry("styleOption", tab, { id: "styleOptions", label: options.label }, row))
        );
      }
      out.push(...modelEntries(tab));
    } else {
      const rules = { id: "rules", label: "" };
      // The Logic tab draws a step's ways in place of its rules.
      out.push(
        ...(input.ways
          ? input.ways.map((row) => entry("way", tab, rules, row))
          : (input.rules ?? []).map((row) => entry("rule", tab, rules, row)))
      );
    }
  }
  return out;
}
