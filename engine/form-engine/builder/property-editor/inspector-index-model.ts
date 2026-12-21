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
 *
 * Each entry also says whether it is set: whether the subject stores a value for it, its draft
 * included, read from what the panel hands over (the configuration, the rules that are on, the
 * classes on the component), and whether that value is a change not yet applied. "Show set only"
 * lists the entries that are set.
 */
import { readPropertyPath } from "../../core/tree/property-path.js";
import { builderText, type BuilderTextKey, type BuilderTextOptions } from "../logic/builder-texts.js";
import { cssClassTokens } from "./css-classes.js";
import { PATTERN_PRESET_PATH, PATTERN_PRESETS, type InspectorModel, type InspectorSection } from "./inspector-model.js";
import { sideBySide } from "./setting-pairs-model.js";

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
  /**
   * Everyday words a search finds the row by as if they were in its name ("mandatory" for
   * Required), from the builder's words ({@link INSPECTOR_KEYWORDS}). Empty for most rows.
   */
  keywords: readonly string[];
  /**
   * Whether the subject stores a value for it, its draft included. A setting is set when its
   * property path holds a value in the configuration, empty text being none (a value the draft
   * puts back as it was, or empties with nothing applied, is removed from it; an applied value
   * emptied is stored as empty text; neither is set, while an applied tick unticked is stored as
   * false and is); a rule when it is on; a Style option when one of its
   * classes is on the component; a row of the panel's own as the panel says. Each thing is set
   * once: the Format box ("Check the answer as") rather than the Pattern it wrote, the Style
   * options rather than CSS classes that hold only their classes. The about card's ID and Saves
   * to, the line to Languages and a row that only says something are never set.
   */
  isSet: boolean;
  /** Whether what it holds differs from what is applied: the draft changed it, set or emptied. */
  notApplied: boolean;
  /**
   * The key of the setting it is drawn beside on one row, when it is one of two that go together
   * (Min length and Max length) and the two sit next to each other in its section with short boxes
   * (`SETTING_PAIRS`); named on both. Absent for every other row. The index does not know which
   * settings the host manages: where it manages one of the two, the panel draws each alone, and this
   * still names the other.
   */
  pairedWith?: string;
}

/** One row of the panel's own, as the panel words it. */
export interface InspectorIndexRow {
  key: string;
  label: string;
  help?: string | undefined;
  /** The labels of the choices it offers, in order. */
  choices?: readonly string[] | undefined;
  /** Whether the subject stores a value for it (a rule that is on, a form setting with a value); a field's is read from {@link InspectorIndexInput.stored}. */
  set?: boolean | undefined;
  /** Whether the draft holds a change to it not yet applied. */
  notApplied?: boolean | undefined;
  /** A Style option's classes: it is set while one of them is on the component. */
  classes?: readonly string[] | undefined;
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
  /**
   * What the subject stores: its configuration with the draft in it (the edited node's), and as
   * applied. A setting is set when its property path holds a value in the first, and a change not
   * applied when the two differ there. Absent: no setting is set.
   */
  stored?: { configuration: unknown; applied: unknown } | undefined;
}

/**
 * The everyday words a search finds a row by besides its name, by the row's kind and key
 * (`field:required`, `rule:visibleWhen`): each a text of the builder's, so a host's catalog can
 * word them in its language, a comma-separated list of words or short phrases. A key shared by
 * several subjects (`title` is the form's title and a journey step's) shares its words.
 */
export const INSPECTOR_KEYWORDS: Readonly<Record<string, BuilderTextKey>> = {
  "about:id": "inspector.keywords.id",
  "field:dataKey": "inspector.keywords.dataKey",
  "field:label": "inspector.keywords.label",
  "field:title": "inspector.keywords.title",
  "field:description": "inspector.keywords.help",
  "field:tooltip": "inspector.keywords.help",
  "field:placeholder": "inspector.keywords.help",
  "field:prefix": "inspector.keywords.unit",
  "field:suffix": "inspector.keywords.unit",
  "field:hiddenValueBehavior": "inspector.keywords.whenHidden",
  "field:required": "inspector.keywords.required",
  "field:minLength": "inspector.keywords.length",
  "field:maxLength": "inspector.keywords.length",
  "field:patternPreset": "inspector.keywords.patternPreset",
  "field:pattern": "inspector.keywords.pattern",
  "field:patternMessage": "inspector.keywords.message",
  "field:messages": "inspector.keywords.message",
  "field:disabled": "inspector.keywords.disabled",
  "field:autocomplete": "inspector.keywords.autocomplete",
  "field:inputmode": "inspector.keywords.keyboard",
  "field:options": "inspector.keywords.options",
  "field:columns": "inspector.keywords.columns",
  "field:action": "inspector.keywords.action",
  "field:chrome.header": "inspector.keywords.chrome",
  "field:chrome.footer": "inspector.keywords.chrome",
  "field:print.on": "inspector.keywords.print",
  "field:print.breakBefore": "inspector.keywords.print",
  "field:print.keepTogether": "inspector.keywords.print",
  "field:print.show": "inspector.keywords.print",
  "field:print.note": "inspector.keywords.print",
  "field:pdf.rendition": "inspector.keywords.pdf",
  "field:pdf.exclude": "inspector.keywords.pdf",
  "field:page.orientation": "inspector.keywords.orientation",
  "field:accessibility.displayDocTitle": "inspector.keywords.accessibility",
  "field:accessibility.lang": "inspector.keywords.accessibility",
  "field:accessibility.title": "inspector.keywords.accessibility",
  "rule:visibleWhen": "inspector.keywords.visibleWhen",
  "rule:requiredWhen": "inspector.keywords.required",
  "rule:enabledWhen": "inspector.keywords.enabledWhen",
  "rule:readonlyWhen": "inspector.keywords.readonlyWhen",
  "rule:value": "inspector.keywords.calculated",
  "rule:defaultValue": "inspector.keywords.defaultValue",
  "styleOption:group:panel-look": "inspector.keywords.look",
  "pointer:pointer": "inspector.keywords.pointer"
};

/** The everyday words of a row (see {@link INSPECTOR_KEYWORDS}), in the builder's words. */
function keywordsOf(kind: InspectorEntryKind, key: string, words: BuilderTextOptions | undefined): string[] {
  const textKey = INSPECTOR_KEYWORDS[`${kind}:${key}`];
  return textKey === undefined
    ? []
    : builderText(textKey, undefined, words)
        .split(",")
        .map((word) => word.trim())
        .filter((word) => word !== "");
}

/** Whether two stored values are the same value. */
function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** The kinds of row that never hold a value of their own: the about card's, the line to Languages, a row that only says something. */
const NEVER_SET: ReadonlySet<InspectorEntryKind> = new Set(["about", "pointer", "modeNote"]);

/**
 * Whether a row is set and whether its value is a change not applied, before each thing is
 * counted once (see {@link countOnce}): a setting from the stored configuration, a Style option
 * from the classes on the component, a row of the panel's own as the panel says.
 */
function setStateOf(
  kind: InspectorEntryKind,
  row: InspectorIndexRow,
  stored: InspectorIndexInput["stored"]
): { isSet: boolean; notApplied: boolean } {
  if (NEVER_SET.has(kind)) {
    return { isSet: false, notApplied: false };
  }
  if (kind === "field") {
    if (!stored) {
      return { isSet: false, notApplied: false };
    }
    // The Format box stores nothing itself: it reads the Pattern, and is set while that is a preset's.
    const path = row.key === PATTERN_PRESET_PATH ? "pattern" : row.key;
    const value = readPropertyPath(stored.configuration, path);
    const notApplied = !sameValue(value, readPropertyPath(stored.applied, path));
    if (row.key === PATTERN_PRESET_PATH) {
      return { isSet: PATTERN_PRESETS.some((preset) => preset.pattern === value), notApplied };
    }
    // Empty text is no value: a value the component had, once emptied, is stored empty, and is not set.
    return { isSet: value !== undefined && value !== null && value !== "", notApplied };
  }
  if (kind === "styleOption" && row.classes !== undefined) {
    const on = new Set(cssClassTokens(readPropertyPath(stored?.configuration, "cssClass")));
    const applied = new Set(cssClassTokens(readPropertyPath(stored?.applied, "cssClass")));
    return {
      isSet: row.classes.some((name) => on.has(name)),
      notApplied: row.classes.some((name) => on.has(name) !== applied.has(name))
    };
  }
  return { isSet: row.set === true, notApplied: row.notApplied === true };
}

function entryOf(
  kind: InspectorEntryKind,
  tab: InspectorEntryTab,
  section: { id: string; label: string },
  row: InspectorIndexRow,
  words: BuilderTextOptions | undefined,
  stored: InspectorIndexInput["stored"]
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
    keywords: keywordsOf(kind, row.key, words),
    ...setStateOf(kind, row, stored)
  };
}

/**
 * Each thing set once. A Pattern a preset wrote is set as the Format box ("Check the answer as"),
 * not as itself; CSS classes that hold only classes the Style options offer are set as those
 * options, not as the box. The box itself still shows what is stored.
 */
function countOnce(
  entries: InspectorEntry[],
  stored: InspectorIndexInput["stored"],
  styleClasses: ReadonlySet<string>
): InspectorEntry[] {
  const field = (key: string): InspectorEntry | undefined =>
    entries.find((entry) => entry.kind === "field" && entry.key === key);
  const preset = field(PATTERN_PRESET_PATH);
  const pattern = field("pattern");
  if (preset?.isSet && pattern) {
    pattern.isSet = false;
  }
  const classes = field("cssClass");
  if (classes?.isSet) {
    const tokens = cssClassTokens(readPropertyPath(stored?.configuration, "cssClass"));
    if (tokens.length > 0 && tokens.every((name) => styleClasses.has(name))) {
      classes.isSet = false;
    }
  }
  return entries;
}

/** A row's help with what its choices say after it, which a search counts as help. */
export function helpWithChoices(
  help: string | undefined,
  choices: ReadonlyArray<{ description?: string | undefined }>
): string {
  return [help, ...choices.map((choice) => choice.description)]
    .filter((said): said is string => said !== undefined && said !== "")
    .join(" ");
}

/**
 * A model section's rows, each a setting; a value map the panel has nothing to draw for is left out,
 * as the panel leaves it. A select's choices that say what they do count as its help.
 */
function sectionRows(section: InspectorSection): InspectorIndexRow[] {
  return section.fields
    .filter((field) => field.control !== "value-map" || field.valueMap !== undefined)
    .map((field) => ({
      key: field.propertyPath,
      label: field.label,
      help: field.control === "select" ? helpWithChoices(field.description, field.choices) : field.description,
      choices: field.control === "select" ? field.choices.map((choice) => choice.label) : []
    }));
}

/** Each setting of a section drawn beside another, by property path, with the other's. */
function sectionPairs(section: InspectorSection): Map<string, string> {
  const partners = new Map<string, string>();
  for (const run of sideBySide(section.fields, (field) => field)) {
    if (run.items.length === 2) {
      const [start, end] = run.items;
      partners.set(start.propertyPath, end.propertyPath).set(end.propertyPath, start.propertyPath);
    }
  }
  return partners;
}

/** The last section that holds a translatable text: the pointer line is drawn at its end. */
function pointerSectionOf(sections: readonly InspectorSection[]): InspectorSection | undefined {
  return [...sections].reverse().find((section) => section.fields.some((field) => field.control === "localized-text"));
}

/** Every row the subject's tabs draw, in the order the panel draws them. */
export function buildInspectorIndex(input: InspectorIndexInput): InspectorEntry[] {
  const offered = new Set(input.tabs);
  const entry = (
    kind: InspectorEntryKind,
    tab: InspectorEntryTab,
    section: { id: string; label: string },
    row: InspectorIndexRow
  ): InspectorEntry => entryOf(kind, tab, section, row, input.words, input.stored);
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
      const partners = sectionPairs(section);
      const rows = sectionRows(section).map((row) => {
        const drawn = entry("field", tab, heading, row);
        const partner = partners.get(row.key);
        return partner === undefined ? drawn : { ...drawn, pairedWith: partner };
      });
      return section === pointerSection && input.pointer
        ? [...rows, entry("pointer", tab, heading, { key: "pointer", label: input.pointer.label })]
        : rows;
    });

  const out: InspectorEntry[] = [];
  // The classes the Style options offer, while the Style tab lists them.
  const styleClasses = new Set<string>();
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
        for (const row of options.rows) {
          for (const name of row.classes ?? []) {
            styleClasses.add(name);
          }
        }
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
  return countOnce(out, input.stored, styleClasses);
}

/** What a folded section says of itself: the names of its rows that are set, and of every row it holds. */
export interface InspectorSectionSummary {
  /** The rows in it that are set ({@link InspectorEntry.isSet}), in panel order. */
  set: string[];
  /** Every row in it, in panel order. */
  holds: string[];
}

/**
 * What the section `sectionId` on `tab` holds and has set, by the rows' names, in the order the
 * panel draws them. The line pointing to Languages is not a row of its own and is left out. A
 * section the index does not list holds nothing.
 */
export function sectionSummary(
  entries: readonly InspectorEntry[],
  tab: InspectorEntryTab,
  sectionId: string
): InspectorSectionSummary {
  const rows = entries.filter(
    (entry) => entry.tab === tab && entry.sectionId === sectionId && entry.kind !== "pointer"
  );
  return {
    set: rows.filter((entry) => entry.isSet).map((entry) => entry.label),
    holds: rows.map((entry) => entry.label)
  };
}

/** What a search across the tabs found: the rows it finds by name, then the rest it finds at all, each in panel order. */
export interface InspectorSearchResult {
  /** Every word of the search is in the row's name or its everyday words. */
  byName: InspectorEntry[];
  /** Not found by name, but every word is in its name, everyday words, choices and help together. */
  byHelp: InspectorEntry[];
}

/**
 * Text as a search compares it: lower case, without diacritics, split into words on anything
 * that is not a letter or a digit ("Read-only" and "read only" are the words read and only).
 */
export function searchWords(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");
}

/** Whether `query` is long enough to search by: two letters or digits, or more. Below that nothing is filtered. */
export function isInspectorQuery(query: string): boolean {
  return searchWords(query).join("").length >= 2;
}

/** The endings a typed word is also tried without (hides, matches, required, showing), keeping three letters at least. */
const ENDINGS = ["ing", "es", "ed", "s"];

/** The forms of a typed word a search compares: the word, and the word without each ending it has. */
function formsOf(token: string): string[] {
  const forms = [token];
  for (const ending of ENDINGS) {
    if (token.endsWith(ending) && token.length - ending.length >= 3) {
      forms.push(token.slice(0, -ending.length));
    }
  }
  return forms;
}

/** Whether every typed word starts one of `words`, as typed or without its ending. */
function allMatch(tokens: readonly string[][], words: readonly string[]): boolean {
  return tokens.every((forms) => forms.some((form) => words.some((word) => word.startsWith(form))));
}

/**
 * Searches the index for `query`. Each typed word must start a word of the row (AND); a typed
 * word ending in s, es, ed or ing is also tried without it. A row whose name and everyday words
 * hold every typed word is found by name; one that holds them only with its choices and help
 * counted in is found by help; a section's name is never searched. A query of fewer than two
 * letters or digits filters nothing: every row is found by name.
 */
export function searchInspector(entries: readonly InspectorEntry[], query: string): InspectorSearchResult {
  if (!isInspectorQuery(query)) {
    return { byName: [...entries], byHelp: [] };
  }
  const tokens = searchWords(query).map(formsOf);
  const byName: InspectorEntry[] = [];
  const byHelp: InspectorEntry[] = [];
  for (const found of entries) {
    const named = [...searchWords(found.label), ...found.keywords.flatMap(searchWords)];
    if (allMatch(tokens, named)) {
      byName.push(found);
    } else if (allMatch(tokens, [...named, ...found.choices.flatMap(searchWords), ...searchWords(found.help ?? "")])) {
      byHelp.push(found);
    }
  }
  return { byName, byHelp };
}
