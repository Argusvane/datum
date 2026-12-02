import type {
  InspectorAssetChoice,
  InspectorChoice,
  InspectorField,
  InspectorModel,
  InspectorSection
} from "../property-editor/inspector-model.js";
import {
  formatExpressionJson,
  isExpression,
  ruleRunControl,
  type RuleEditorMode,
  type RuleEditorState,
  type RuleRunControl
} from "../property-editor/rules-model.js";
import { builderPlural, builderText, type BuilderTextKey, type BuilderTextOptions } from "../logic/builder-texts.js";
import { PANEL_LOOK_CLASSES, PANEL_LOOK_GROUP } from "../../render/live/look-classes.js";
import type { NestedTreeNodeView } from "../tree-editor/nested-tree-view.js";
import type { BuilderModeWays } from "./builder-modes.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { BuilderController, BuilderIdRow, FormIdentity, TranslatableText } from "../controller/builder-controller.js";
import type { FormTranslations, TranslationCatalog } from "../../core/localization/translations.js";
import { textsCoverage, translationColumns, wordedTexts } from "../languages/languages-cells.js";
import { formatFileSize, isBase64FileAttachment, isFileAttachment } from "../../core/schema/file-upload.js";
import { DATA_KEY_PROPERTY, holdsData, isDataScopeContainer } from "../../core/tree/data-scope.js";
import { formulaSettingsSectionHtml, type FormulaSettingsView } from "./formula-settings.js";
import { assistantsSettingsSectionHtml, type AssistantsSettingsView } from "./assistants-settings.js";
import { esc, htmlWith, chromeFieldHtml } from "./shared/markup.js";

export {
  PANEL_BOX_STYLES,
  FOCUS_AND_SELECT_STYLES,
  SHARED_CONTROL_STYLES,
  SHARED_PATTERN_STYLES,
  TIP_STYLES,
  ICON_BUTTON_STYLES,
  builderTokens,
  CONFIRM_STYLES,
  OPTIONS_EDITOR_STYLES,
  TOOLBAR_STYLES,
  CANVAS_PANEL_STYLES,
  CANVAS_CHROME_STYLES,
  TREE_STYLES,
  INSPECTOR_STUB_STYLES,
  PROPERTIES_STYLES
} from "./shared/styles.js";
export {
  type VerticalRect,
  type InsertionAxis,
  computeInsertionIndex,
  insertionAxisForLayout,
  dropZoneOnPath,
  DRAWN_COMPONENT_SELECTOR,
  drawnComponentId,
  zoneItems,
  zoneAxis,
  markDropZones,
  zoneInsertion,
  placeMarker,
  slotPlaces,
  declaredSlotsByComponent,
  slotEmptyHintsByComponent
} from "./shared/drop-zones.js";
export {
  esc,
  type DeleteConfirmation,
  deleteConfirmHtml,
  type UnsavedChangesPromptView,
  unsavedChangesPromptHtml,
  type OptionsEditorRow,
  optionsRowHasText,
  type OptionsEditorFrame,
  type OptionsEditorKind,
  type OptionsEditorView,
  CHROME_PART_TYPE_LABELS,
  chromePartLabel,
  nextChromePartId,
  chromePartIds,
  createChromePart,
  chromeListAt,
  chromePartAt,
  chromePartPath,
  type OptionsEditorSuggestion,
  type OptionsEditorSuggestionGroup,
  optionsEditorHtml,
  paletteGlyphName,
  paletteIconHtml,
  type PaletteEntry,
  paletteHtml,
  paletteGroupForEntry,
  groupPaletteEntries,
  paletteGroupsHtml
} from "./shared/markup.js";

/** Re-exported so the panels keep reading it from here with the rest of the shared chrome. */
export { composingKey } from "../composing-key.js";

export interface TreeTabOptions {
  selectedId: string | undefined;
  /** Component ids the preview is currently hiding (a false `rules.visibleWhen`, or `hidden`). */
  hiddenIds: ReadonlySet<string>;
  /**
   * Whether rows carry a delete control. The builder's own tree dropdown is for navigating and
   * selecting, so it sets this false: an irreversible action does not belong on a list an
   * author is scrolling through to find something. Defaults to true for a host rendering the
   * tree as a standalone editor.
   */
  deletable?: boolean | undefined;
  /** The line above the rows; the form's wording when omitted. */
  note?: string | undefined;
  /** The builder's words; English when absent. */
  words?: BuilderTextOptions | undefined;
}

/**
 * The component tree as a selectable list — every component the form has, including the ones
 * the canvas is not painting, with a marker on those. It is the index of the form, and the way
 * to reach a component gated behind a rule.
 */
/**
 * Indents the rows {@link treeTabHtml} drew under `container` by their depth. Through the CSSOM
 * once they are in the page, not a `style` attribute in the markup, which a page whose
 * `style-src` has no `'unsafe-inline'` refuses.
 */
export function applyTreeIndents(container: ParentNode): void {
  for (const row of container.querySelectorAll<HTMLElement>(".tree-row[data-tree-depth]")) {
    row.style.paddingLeft = `${Number(row.getAttribute("data-tree-depth")) * 12}px`;
  }
}

export function treeTabHtml(view: NestedTreeNodeView, options: TreeTabOptions): string {
  const rows: string[] = [];
  const walk = (node: NestedTreeNodeView, depth: number): void => {
    const active = options.selectedId === node.id ? " active" : "";
    const hidden = options.hiddenIds.has(node.id)
      ? ` <span class="tree-hidden">${esc(builderText("tree.hidden", undefined, options.words))}</span>`
      : "";
    // The root cannot be removed, and a navigation-only listing carries no delete at all.
    const showDelete = depth > 0 && options.deletable !== false;
    // The type and the id, unless the id already begins with the type (a journey's `journey`,
    // its `journey-page_1`): saying it twice only crowds the row.
    const meta = node.id.startsWith(node.type) ? node.id : `${node.type} · ${node.id}`;
    rows.push(`<div class="tree-row" data-tree-depth="${depth}">
        <button type="button" class="tree-select${active}" data-tree-select="${esc(node.id)}">
          <span class="tree-label" title="${esc(node.label)}">${esc(node.label)}</span>
          <span class="tree-meta" title="${esc(meta)}">${esc(meta)}</span>${hidden}
        </button>
        ${showDelete ? `<button type="button" class="tree-delete" data-tree-delete="${esc(node.id)}">${esc(builderText("common.delete", undefined, options.words))}</button>` : ""}
      </div>`);
    for (const slot of node.slots) {
      for (const child of slot.children) {
        walk(child, depth + 1);
      }
    }
  };
  walk(view, 0);

  return `<p class="tree-note">${esc(options.note ?? builderText("tree.note", undefined, options.words))}</p>
    <div class="tree-list">${rows.join("")}</div>`;
}

/** A DOM id for a property path: `style.font.size` becomes `prop-style-font-size`. */
function propertyDomId(propertyPath: string): string {
  return `prop-${propertyPath.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
}

/**
 * A labelled row for a plain control (text, number, select, checkbox, the default box of a
 * localized text). Without a description it is the label-wrapped row the panel has always
 * drawn. With one, the label gains a "?" toggle and the description sits under the control,
 * hidden until asked for (hover reads it as a tooltip). The toggle is a button, and a button
 * cannot live inside a `<label>` (it is labelable itself and would steal the association), so
 * that variant is a `<div>` with an explicit `for` / `id` pair. The label text stays inside
 * `<strong>` and the toggle outside it: the property filter matches rows on that element's
 * text. `openHelp` is the set of paths whose description the author has expanded. `notes` are
 * the tree owner's advisory notes about the box, drawn under it and read with it,
 * without marking it invalid.
 */
function labeledRowHtml(
  field: InspectorField,
  openHelp: ReadonlySet<string>,
  control: (extraAttrs: string) => string,
  problem?: string,
  notes: readonly InspectorNoteView[] = [],
  words?: BuilderTextOptions
): string {
  if (!field.description && problem === undefined && notes.length === 0) {
    return `<label class="property-row"><strong>${esc(field.label)}</strong>
    ${control("")}</label>`;
  }
  const id = propertyDomId(field.propertyPath);
  const helpId = `${id}-help`;
  const errorId = problemDomId(field.propertyPath);
  const open = openHelp.has(field.propertyPath);
  const noteIds = notes.map((_, index) => noteDomId(field.propertyPath, index));
  const describedBy = [field.description ? helpId : undefined, problem !== undefined ? errorId : undefined, ...noteIds].filter(Boolean).join(" ");
  const help = field.description
    ? `<button type="button" class="property-help-toggle" data-help-toggle="${esc(field.propertyPath)}"
        aria-expanded="${open ? "true" : "false"}" aria-controls="${helpId}"
        aria-label="${esc(builderText("inspector.helpOf", { label: field.label }, words))}" title="${esc(field.description)}">?</button>`
    : "";
  return `<div class="property-row${field.description ? " property-row--help" : ""}">
    <span class="property-label"><label for="${id}"><strong>${esc(field.label)}</strong></label>
      ${help}</span>
    ${control(` id="${id}" aria-describedby="${describedBy}"${problem !== undefined ? ' aria-invalid="true"' : ""}`)}
    ${field.description ? `<p class="property-help" id="${helpId}"${open ? "" : " hidden"}>${esc(field.description)}</p>` : ""}
    ${problem !== undefined ? fieldErrorHtml(field.propertyPath, problem) : ""}
    ${fieldNotesHtml(field.propertyPath, notes)}
  </div>`;
}

/**
 * The "?" and its note for one of the panel's own rows, the ID and Saved as, drawn as
 * {@link labeledRowHtml} draws a described property's. `key` is what the panel remembers the
 * note open under, beside the property paths.
 */
function identityHelpHtml(
  key: "id" | "savedAs",
  label: string,
  text: string,
  openHelp: ReadonlySet<string>,
  words?: BuilderTextOptions
): { id: string; toggle: string; text: string } {
  const id = `${propertyDomId(key)}-help`;
  const open = openHelp.has(key);
  return {
    id,
    toggle: `<button type="button" class="property-help-toggle" data-help-toggle="${key}"
      aria-expanded="${open ? "true" : "false"}" aria-controls="${id}"
      aria-label="${esc(builderText("inspector.helpOf", { label }, words))}" title="${esc(text)}">?</button>`,
    text: `<p class="property-help" id="${id}"${open ? "" : " hidden"}>${esc(text)}</p>`
  };
}

/**
 * What the ID's "?" says. An id names its component across the whole tree, so no two share
 * one, whatever containers they sit in. On the form's own tree it also says how the id relates
 * to where the component's data is stored, which the Saved as line shows when the two differ
 *. A PDF layout's components store nothing: they show the form's answers.
 */
export function idHelpText(node: ComponentNode, place: { isRoot: boolean; formTree: boolean }, words?: BuilderTextOptions): string {
  if (!place.formTree) {
    return builderText(place.isRoot ? "idHelp.layoutRoot" : "idHelp.layout", undefined, words);
  }
  if (place.isRoot) {
    return builderText("idHelp.formRoot", undefined, words);
  }
  const name = builderText("idHelp.name", undefined, words);
  const rest =
    node.collection !== undefined
      ? "idHelp.collection"
      : isDataScopeContainer(node)
        ? "idHelp.scope"
        : holdsData(node)
          ? "idHelp.data"
          : "idHelp.none";
  return `${name} ${builderText(rest, undefined, words)}`;
}

/**
 * What the Saved as line's "?" says: what the path is, how it is made, and, inside a
 * repeating section, what its `[]` stands for.
 */
export function savedAsHelpText(node: ComponentNode, path: string, words?: BuilderTextOptions): string {
  if (node.collection !== undefined) {
    return builderText("savedAsHelp.collection", undefined, words);
  }
  const made = builderText("savedAsHelp.made", undefined, words);
  const entry = path.includes("[]") ? builderText("savedAsHelp.entry", { example: path.replace("[]", "[0]") }, words) : "";
  const sentences = isDataScopeContainer(node)
    ? [builderText("savedAsHelp.container", undefined, words), made, entry]
    : [builderText("savedAsHelp.answer", undefined, words), made, entry, builderText("savedAsHelp.tail", undefined, words)];
  return sentences.filter((sentence) => sentence !== "").join(" ");
}

/** The DOM id of the message a problem at `target` draws under its box (`"id"`, a property path, `rules:<key>`). */
export function problemDomId(target: string): string {
  return `problem-${target.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
}

/** A problem's message as its box draws it: the box names it through `aria-describedby`. */
function fieldErrorHtml(target: string, message: string): string {
  return `<p class="field-error" id="${problemDomId(target)}" data-problem="${esc(target)}">${esc(message)}</p>`;
}

/**
 * An advisory note as the panel draws it (`BuilderNote`): under the box it is about,
 * or above the sections. Never a problem: it is not listed by the footer and holds nothing back.
 */
export interface InspectorNoteView {
  message: string;
  severity?: "error" | "warning" | undefined;
}

/** The DOM id of the `index`th note under the box at `target`. */
function noteDomId(target: string, index: number): string {
  return `note-${target.replace(/[^a-zA-Z0-9_-]+/g, "-")}-${index}`;
}

/** The notes under the box at `target`, each named by the box's `aria-describedby`. */
function fieldNotesHtml(target: string, notes: readonly InspectorNoteView[]): string {
  return notes
    .map(
      (note, index) =>
        `<p class="field-note" id="${noteDomId(target, index)}" data-note="${esc(target)}" data-severity="${note.severity ?? "warning"}">${esc(note.message)}</p>`
    )
    .join("");
}

/**
 * A `localized-text` field is a translatable string: one plain box for the
 * default-language text. Its translations are the Languages workspace's, reached from the
 * pointer line under the component's texts (see {@link translationPointerHtml}).
 */
function localizedTextFieldHtml(field: InspectorField, context: FieldRenderContext): string {
  const text = typeof field.value === "string" ? field.value : "";
  const attrs = `data-prop="${esc(field.propertyPath)}" data-control="localized-text"`;
  return labeledRowHtml(
    field,
    context.openHelp,
    (extra) => `<input ${attrs}${extra} type="text" value="${esc(text)}" />`,
    context.problems.get(field.propertyPath),
    context.notes.get(field.propertyPath),
    context.words
  );
}

/** One language's standing for the component the pointer line speaks of. */
export interface TranslationCoverageEntry {
  /** The language code. */
  code: string;
  /** The language under the name the form gave it. */
  label: string;
  /** How many of the component's texts have no current translation in it (stale counts as missing). */
  missing: number;
}

/**
 * How well the texts `pick` chooses are translated, one entry per language besides the default
 * (the pointer line). The counts are the Languages workspace's own:
 * the rows come from its model (`languagesTexts` over the committed form, the map and the page's
 * catalog) and each language's figure from `languageCoverage`, so the pointer and the Texts
 * grid cannot disagree: a text the page's catalog words counts as translated, a stale one as
 * missing. Empty when the form declares one language or `pick` chooses no text.
 */
export function translationCoverageOf(controller: CoverageSource, pick: (text: TranslatableText) => boolean): TranslationCoverageEntry[] {
  return translationCoverageReader(controller)(pick);
}

/** What {@link translationCoverageOf} reads from the controller. */
type CoverageSource = Pick<BuilderController, "localization" | "translatableTexts" | "translations" | "translationCatalog">;

/**
 * {@link translationCoverageOf} for several picks over one read of the form: the Header & footer
 * panel asks once per part, and the texts are read once for all of them (and not at all for a
 * form of one language). The rules are the Languages model's own leaf (`languages-cells.ts`:
 * the same texts listed, the same cell status), so the pointer and the Texts grid cannot
 * disagree, and the model's chunk stays lazy.
 */
export function translationCoverageReader(controller: CoverageSource): (pick: (text: TranslatableText) => boolean) => TranslationCoverageEntry[] {
  const localization = controller.localization();
  const others = translationColumns(localization);
  let texts: TranslatableText[] | undefined;
  let sources: { translations: FormTranslations | undefined; catalog: TranslationCatalog | undefined } | undefined;
  return (pick) => {
    if (others.length === 0) {
      return [];
    }
    sources ??= { translations: controller.translations(), catalog: controller.translationCatalog() };
    texts ??= wordedTexts(controller.translatableTexts(), localization, sources);
    const mine = texts.filter(pick);
    if (mine.length === 0) {
      return [];
    }
    return others.map((entry) => {
      const coverage = textsCoverage(mine, entry.code, sources!);
      return { code: entry.code, label: entry.label, missing: coverage.total - coverage.translated };
    });
  };
}

/**
 * The one line under a component's texts when the form declares more than one language
 *: the languages that have everything, then each that lacks some with how
 * many, and (`offerOpen`, when the shell has the workspace) the way to the Languages workspace
 * filtered to this component (or, with `target`, to a header or footer part: the button names it
 * for the Header & footer panel's goto). Nothing is drawn for a single-language form, or when
 * the component shows no text (`coverage` empty).
 */
export function translationPointerHtml(coverage: readonly TranslationCoverageEntry[], words?: BuilderTextOptions, offerOpen = true, target?: { id: string; label: string }): string {
  if (coverage.length === 0) {
    return "";
  }
  const complete = coverage.filter((entry) => entry.missing === 0).map((entry) => entry.label);
  const lacking = coverage.filter((entry) => entry.missing > 0);
  const parts = [
    ...(complete.length > 0 ? [builderText("inspector.pointer.done", { languages: complete.join(" · ") }, words)] : []),
    ...lacking.map((entry) => builderText("inspector.pointer.missing", { language: entry.label, count: entry.missing }, words))
  ];
  return `<div class="translation-pointer" data-translation-pointer>
    <span class="translation-pointer-text" data-translation-coverage>${esc(parts.join(" · "))}</span>
    ${
      offerOpen
        ? `<button type="button" class="btn" data-open-in-languages${target ? `="${esc(target.id)}" aria-label="${esc(builderText("inspector.pointer.openPart", { part: target.label }, words))}"` : ""}>${esc(builderText("inspector.pointer.open", undefined, words))}</button>`
        : ""
    }</div>`;
}

/** Per-render context threaded to every field, so a field can reach panel-level state. */
interface FieldRenderContext {
  /** Property paths whose "?" description the author expanded; see {@link labeledRowHtml}. */
  openHelp: ReadonlySet<string>;
  /**
   * What holds the component's Save back, by where it is — `"id"` or a property path — each
   * drawn under its own box, which is marked invalid and described by the message.
   */
  problems: ReadonlyMap<string, string>;
  /** Advisory note about classes the binding does not declare. Shown, never blocking. */
  cssClassWarning: string | undefined;
  /**
   * The tree owner's advisory notes, by the property path of the box each is about
   * (`BuilderNote`): drawn under it, never blocking. A box with a problem shows the
   * problem alone, which says the same thing more urgently.
   */
  notes: ReadonlyMap<string, readonly InspectorNoteView[]>;
  /**
   * An `expression` control's text as the author is typing it, by property path. JSON
   * mid-keystroke has no expression to store, so the panel keeps the text itself and the box
   * shows it rather than the last value that parsed (see {@link expressionFieldHtml}).
   */
  expressionDrafts: ReadonlyMap<string, string>;
  /** Parse failures of `expression` controls, by property path, shown under the box. */
  expressionErrors: ReadonlyMap<string, string>;
  /** Why a `file` control refused the last pick, by property path, shown under the row. */
  fileErrors: ReadonlyMap<string, string>;
  /** The formula boxes of `formula` controls, by property path (see {@link FormulaFieldView}). */
  formulas: ReadonlyMap<string, FormulaFieldView>;
  /** A choice a left-out feature owns, by the select's property path: not offered unless it is the stored value. */
  hiddenChoices?: ReadonlyMap<string, string>;
  /** Property paths the host manages: drawn as a note, not a box. */
  managed?: ReadonlySet<string>;
  /** The builder's words (locale and catalog); English when absent. */
  words?: BuilderTextOptions | undefined;
}

/**
 * The rows of one inspector section as the properties panel draws them, for a surface that
 * shows a component's fields outside the inspector (the Print workspace's "On paper" card): the
 * same markup, `data-prop` attributes and problem lines. `problems` is `BuilderController.problemsOf`
 * for the component, by box. The caller listens for the boxes' `input`/`change` events and writes
 * through the controller.
 */
export function inspectorSectionRowsHtml(
  section: Pick<InspectorSection, "fields">,
  options: { problems?: ReadonlyArray<{ target: string; message: string }>; words?: BuilderTextOptions | undefined; openHelp?: ReadonlySet<string> } = {}
): string {
  const context: FieldRenderContext = {
    openHelp: options.openHelp ?? new Set<string>(),
    problems: new Map((options.problems ?? []).map((problem) => [problem.target, problem.message])),
    cssClassWarning: undefined,
    notes: new Map(),
    expressionDrafts: new Map(),
    expressionErrors: new Map(),
    fileErrors: new Map(),
    formulas: new Map(),
    words: options.words
  };
  return section.fields.map((field) => inspectorFieldHtml(field, context)).join("\n");
}

/**
 * What a `formula` control draws: the rule view of its value and the options its feedback is
 * drawn with. The panel builds one per paint and refreshes the feedback in place as the author
 * types, exactly as it does for a rule on the Rules tab (the box and the editor are left alone).
 */
export interface FormulaFieldView {
  /** The rule key the box is addressed by (`data-rule`); the panel resolves it back to the field. */
  key: string;
  view: RuleView;
  options: RuleHtmlOptions;
}

/** The row of a `formula` control: a formula box with the Rules tab's feedback under it. */
function formulaFieldHtml(field: InspectorField, context: FieldRenderContext): string {
  const formula = context.formulas.get(field.propertyPath);
  if (!formula) {
    return "";
  }
  const { key, view, options } = formula;
  return `<div class="property-row property-row--formula" data-formula-field="${esc(field.propertyPath)}"><strong>${esc(field.label)}</strong>
    ${ruleFormulaBoxHtml(view, options, field.label)}
    ${field.description ? `<p class="rule-hint">${esc(field.description)}</p>` : ""}
    <div class="rule-feedback" data-rule-feedback="${esc(key)}">${ruleFeedbackHtml(view, options)}</div></div>`;
}

/**
 * The editor a property declared `type: "expression"` gets: the same JSON box as the Rules
 * tab's Expression mode, because the value is the same AST (`core/expressions`) and a plain
 * text box cannot produce it. The box shows, in order, what the author is typing, the stored
 * expression pretty-printed, or a stored *string* as it is — the residue of the plain text
 * box this control once fell back to, left visible so it can be cleared rather than hidden
 * behind `[object Object]`. The hint and the parse error sit inside the row so the property
 * filter hides them with it.
 */
function expressionFieldHtml(field: InspectorField, attrs: string, context: FieldRenderContext): string {
  const draft = context.expressionDrafts.get(field.propertyPath);
  const text =
    draft !== undefined
      ? draft
      : isExpression(field.value)
        ? formatExpressionJson(field.value)
        : typeof field.value === "string"
          ? field.value
          : "";
  const error = context.problems.get(field.propertyPath) ?? context.expressionErrors.get(field.propertyPath);
  const description = field.description ? `${esc(field.description)} ` : "";
  const invalid = error ? ` aria-invalid="true" aria-describedby="${problemDomId(field.propertyPath)}"` : "";
  return `<div class="property-row"><strong>${esc(field.label)}</strong>
    <textarea class="rule-json" ${attrs} spellcheck="false" aria-label="${esc(field.label)}"${invalid}
      placeholder='{ "kind": "path", "path": "field_id" }'>${esc(text)}</textarea>
    <p class="rule-hint">${description}${esc(builderText("inspector.expressionHint", undefined, context.words))}</p>
    ${error ? fieldErrorHtml(field.propertyPath, error) : ""}</div>`;
}

/**
 * What the CSS-classes editor adds under its text box: the advisory note for a class the
 * binding does not declare. The box stands alone otherwise: the binding's classes are offered
 * on the Style tab, not as chips under it, and its vocabulary informs the note.
 */
function cssClassExtrasHtml(context: FieldRenderContext): string {
  // A malformed class is a problem, drawn under the box like any other; this is the advisory note.
  return context.cssClassWarning ? `<p class="css-class-warning">${esc(context.cssClassWarning)}</p>` : "";
}

/**
 * The inline-options row: how many options the draft holds, and the button that opens the
 * options editor (see {@link optionsEditorHtml}). A named data source is noted, because it
 * takes precedence over the inline list and an author editing options that never show would
 * otherwise be left guessing why.
 */
function optionsFieldHtml(field: InspectorField, words?: BuilderTextOptions): string {
  const editor = field.optionsEditor;
  const count = editor?.options.length ?? 0;
  if (editor?.sourceId) {
    // A named source wins outright, so the inline list is dead data while one is
    // set: nothing renders it, and a failing source never falls back to it. The editor is
    // not offered — a control with no effect is one an author learns to distrust — but the
    // saved list is kept and named, so clearing the source brings it straight back.
    const note = count === 0 ? builderText("inspector.sourceNote", undefined, words) : builderPlural("inspector.sourceNoteKept", count, undefined, words);
    return `<div class="property-row options-row"><strong>${esc(field.label)}</strong>
    <span class="options-summary" data-options-source="${esc(editor.sourceId)}"><span data-options-count>${htmlWith((slots) => builderText("inspector.fromSource", slots, words), { source: `<code>${esc(editor.sourceId)}</code>` })}</span></span></div>
    <p class="options-note">${esc(note)}</p>`;
  }
  const summary = count === 0 ? builderText("inspector.optionsCount.none", undefined, words) : builderPlural("inspector.optionsCount", count, undefined, words);
  return `<div class="property-row options-row"><strong>${esc(field.label)}</strong>
    <span class="options-summary"><span data-options-count>${esc(summary)}</span>
      <button type="button" class="btn" data-options-edit="${esc(field.propertyPath)}">${esc(builderText("inspector.editOptions", undefined, words))}</button></span></div>`;
}

/**
 * The validation-messages row: how many codes the draft words, and the button that
 * opens the same table editor the options use (see {@link optionsEditorHtml}).
 */
function messagesFieldHtml(field: InspectorField, words?: BuilderTextOptions): string {
  const count = field.messagesEditor?.entries.length ?? 0;
  const summary = count === 0 ? builderText("inspector.messagesCount.none", undefined, words) : builderPlural("inspector.messagesCount", count, undefined, words);
  return `<div class="property-row options-row"><strong>${esc(field.label)}</strong>
    <span class="options-summary"><span data-messages-count>${esc(summary)}</span>
      <button type="button" class="btn" data-messages-edit="${esc(field.propertyPath)}">${esc(builderText("inspector.editMessages", undefined, words))}</button></span></div>${
        field.description ? `<p class="options-note">${esc(field.description)}</p>` : ""
      }`;
}

/** The ready-made value an envelope is, if it is one: the same storage and reference. */
export function assetChoiceOf(value: unknown, choices: readonly InspectorAssetChoice[]): InspectorAssetChoice | undefined {
  if (!isFileAttachment(value)) {
    return undefined;
  }
  const key = JSON.stringify([value.storage, (value as { ref?: unknown }).ref ?? null]);
  return choices.find((choice) => JSON.stringify([choice.source.storage, choice.source.ref ?? null]) === key);
}

/** The select's "upload" and "none" entries; a value that is neither a choice nor absent shows as its own, disabled entry. */
export const FILE_CHOICE_NONE = "";
export const FILE_CHOICE_UPLOAD = "__upload";
export const FILE_CHOICE_CUSTOM = "__custom";

/**
 * The file row: what is set — a ready-made value by its label, an inline file by name and
 * size, or one a host store serves — the way to change it, and, when something is set, a
 * Remove button. With ready-made values (`assetChoices`) the way is a select, grouped as the
 * choices are, whose last entry opens the hidden `<input type="file">`; without them, a
 * Choose… button opens it. The pick is handled by the panel (`applyFileEdit`), which reads the
 * file into the attachment envelope and refuses one that is not what the field accepts.
 */
function fileFieldHtml(field: InspectorField, context: FieldRenderContext): string {
  const words = context.words;
  const value = field.value;
  const choices = field.assetChoices ?? [];
  const chosen = assetChoiceOf(value, choices);
  const summary = chosen
    ? `${chosen.label}${chosen.group ? ` · ${chosen.group.toLowerCase()}` : ""}`
    : isBase64FileAttachment(value)
      ? builderText("inspector.file.inline", { name: value.name, size: formatFileSize(value.size) }, words)
      : isFileAttachment(value)
        ? builderText("inspector.file.host", { name: value.name, storage: value.storage }, words)
        : builderText("inspector.file.none", undefined, words);
  const attrs = `data-prop="${esc(field.propertyPath)}" data-control="file"`;
  const accept = field.accept ? ` accept="${esc(field.accept)}"` : "";
  const error = context.fileErrors.get(field.propertyPath);
  let control: string;
  if (choices.length > 0) {
    const groups = new Map<string | undefined, InspectorAssetChoice[]>();
    for (const choice of choices) {
      groups.set(choice.group, [...(groups.get(choice.group) ?? []), choice]);
    }
    const selected = chosen ? chosen.id : isFileAttachment(value) ? FILE_CHOICE_CUSTOM : FILE_CHOICE_NONE;
    const option = (id: string, label: string, extra = ""): string => `<option value="${esc(id)}"${id === selected ? " selected" : ""}${extra}>${esc(label)}</option>`;
    const grouped = [...groups.entries()]
      .map(([group, entries]) => {
        const options = entries.map((choice) => option(choice.id, choice.label)).join("");
        return group ? `<optgroup label="${esc(group)}">${options}</optgroup>` : options;
      })
      .join("");
    control = `<select data-file-choice="${esc(field.propertyPath)}" aria-label="${esc(field.label)}">${option(FILE_CHOICE_NONE, builderText("inspector.file.none", undefined, words))}${grouped}${
      selected === FILE_CHOICE_CUSTOM ? option(FILE_CHOICE_CUSTOM, summary, " disabled") : ""
    }${option(FILE_CHOICE_UPLOAD, builderText("inspector.file.upload", undefined, words))}</select>`;
  } else {
    control = `<button type="button" class="btn" data-file-pick="${esc(field.propertyPath)}">${esc(builderText("inspector.file.choose", undefined, words))}</button>`;
  }
  return `<div class="property-row options-row" data-file-row="${esc(field.propertyPath)}"><strong>${esc(field.label)}</strong>
    <span class="options-summary"><span data-file-summary>${esc(summary)}</span>
      ${control}${isFileAttachment(value) ? `<button type="button" class="btn" data-file-clear="${esc(field.propertyPath)}">${esc(builderText("common.remove", undefined, words))}</button>` : ""}</span>
    <input ${attrs} type="file"${accept} hidden aria-label="${esc(field.label)}" /></div>${
      field.description ? `<p class="options-note">${esc(field.description)}</p>` : ""
    }${error ? `<p class="rule-error" data-file-error="${esc(field.propertyPath)}">${esc(error)}</p>` : ""}`;
}

/**
 * The value-map row: a select per answer, set to "Same value" until the author picks
 * what is written to the PDF for it, and a button that pairs the answers with the targets by
 * order. A stored target the list lacks (a layout written for another PDF) keeps its own option,
 * marked, rather than vanish and be rewritten by the next edit. The panel writes the whole object.
 */
function valueMapFieldHtml(field: InspectorField, context: FieldRenderContext): string {
  const map = field.valueMap;
  if (!map) {
    return "";
  }
  const id = propertyDomId(field.propertyPath);
  const notes = context.notes.get(field.propertyPath) ?? [];
  const problem = context.problems.get(field.propertyPath);
  const noteIds = notes.map((_, index) => noteDomId(field.propertyPath, index));
  const describedBy = [field.description ? `${id}-help` : undefined, problem !== undefined ? problemDomId(field.propertyPath) : undefined, ...noteIds].filter(Boolean).join(" ");
  const rows = map.rows
    .map((row, index) => {
      const known = row.target === "" || map.targets.some((target) => target.value === row.target);
      const options = [
        `<option value=""${row.target === "" ? " selected" : ""}>${esc(map.sameLabel)}</option>`,
        ...(known ? [] : [`<option value="${esc(row.target)}" selected>${esc(row.target)}</option>`]),
        ...map.targets.map((target) => `<option value="${esc(target.value)}"${target.value === row.target ? " selected" : ""}>${esc(target.label)}</option>`)
      ].join("");
      const shown = row.label !== row.value ? `${esc(row.label)} <code>${esc(row.value)}</code>` : `<code>${esc(row.value)}</code>`;
      return `<li><label for="${id}-${index}">${shown}</label><select id="${id}-${index}" data-value-map-row="${esc(row.value)}" data-value-map-prop="${esc(field.propertyPath)}">${options}</select></li>`;
    })
    .join("");
  return `<div class="property-row options-row value-map" role="group" aria-labelledby="${id}-label"${describedBy ? ` aria-describedby="${describedBy}"` : ""} data-value-map="${esc(field.propertyPath)}">
    <strong id="${id}-label">${esc(field.label)}</strong>
    ${field.description ? `<p class="options-note" id="${id}-help">${esc(field.description)}</p>` : ""}
    <ul class="value-map-rows">${rows}</ul>
    <span class="options-summary">${
      map.rows.length > 0 ? `<button type="button" class="btn" data-value-map-order="${esc(field.propertyPath)}"${map.byOrderHint ? ` title="${esc(map.byOrderHint)}"` : ""}>${esc(map.byOrderLabel)}</button>` : ""
    }${
      map.stale.length > 0
        ? `<button type="button" class="btn" data-value-map-stale="${esc(field.propertyPath)}"${map.removeStaleHint ? ` title="${esc(map.removeStaleHint)}"` : ""}>${esc(map.removeStaleLabel)}</button>`
        : ""
    }</span>
    ${problem !== undefined ? fieldErrorHtml(field.propertyPath, problem) : ""}
    ${fieldNotesHtml(field.propertyPath, notes)}
  </div>`;
}

/**
 * A read-only list the tree's owner supplies (a `custom` control: a Check answers step's "Answers
 * listed"): a line for each entry with no value (the count, or what an empty list says), then a
 * list under each group's heading, in the order given. It carries no `data-prop`, so nothing in
 * it is read back as an edit.
 */
function listingFieldHtml(field: InspectorField): string {
  const groups: Array<{ heading: string | undefined; items: string[] }> = [];
  const lines: string[] = [];
  for (const choice of field.choices) {
    if (choice.value === "") {
      lines.push(`<p class="property-listing-line">${esc(choice.label)}</p>`);
      continue;
    }
    const last = groups[groups.length - 1];
    if (last && last.heading === choice.group) {
      last.items.push(choice.label);
    } else {
      groups.push({ heading: choice.group, items: [choice.label] });
    }
  }
  const lists = groups
    .map(
      (group) =>
        `<li class="property-listing-group">${group.heading !== undefined ? `<span class="property-listing-heading">${esc(group.heading)}</span>` : ""}<ul>${group.items
          .map((item) => `<li>${esc(item)}</li>`)
          .join("")}</ul></li>`
    )
    .join("");
  const id = propertyDomId(field.propertyPath);
  return `<div class="property-row property-listing" role="group" aria-labelledby="${id}-label" data-listing="${esc(field.propertyPath)}">
    <strong id="${id}-label">${esc(field.label)}</strong>
    ${field.description ? `<p class="options-note">${esc(field.description)}</p>` : ""}
    ${lines.join("")}
    ${lists ? `<ul class="property-listing-groups">${lists}</ul>` : ""}
  </div>`;
}

function inspectorFieldHtml(field: InspectorField, context: FieldRenderContext): string {
  if (context.managed?.has(field.propertyPath)) {
    return `<div class="field-row" data-managed-setting="${esc(field.propertyPath)}"><span class="field-label">${esc(field.label)}</span><p class="field-note" data-severity="info">${esc(builderText("inspector.managedBySite", undefined, context.words))}</p></div>`;
  }
  if (field.control === "value-map") {
    return valueMapFieldHtml(field, context);
  }
  if (field.control === "custom") {
    return listingFieldHtml(field);
  }
  if (field.control === "localized-text") {
    return localizedTextFieldHtml(field, context);
  }
  if (field.control === "options") {
    return optionsFieldHtml(field, context.words);
  }
  if (field.control === "messages") {
    return messagesFieldHtml(field, context.words);
  }
  if (field.control === "chrome") {
    return chromeFieldHtml(field, context.words);
  }
  if (field.control === "file") {
    return fileFieldHtml(field, context);
  }
  if (field.control === "formula") {
    return formulaFieldHtml(field, context);
  }
  const attrs = `data-prop="${esc(field.propertyPath)}" data-control="${field.control}"`;
  if (field.control === "expression") {
    return expressionFieldHtml(field, attrs, context);
  }
  const problem = context.problems.get(field.propertyPath);
  const notes = context.notes.get(field.propertyPath);
  if (field.control === "checkbox") {
    return labeledRowHtml(
      field,
      context.openHelp,
      (extra) => `<input ${attrs}${extra} type="checkbox" ${field.value === true ? "checked" : ""} />`,
      problem,
      notes,
      context.words
    );
  }
  if (field.control === "select") {
    const current = field.value === undefined ? "" : String(field.value);
    // An unrecognized stored value (e.g. authored by a newer builder) would otherwise vanish
    // from the picker and be silently rewritten on the next edit — keep it as an option.
    const hidden = context.hiddenChoices?.get(field.propertyPath);
    const offered = hidden === undefined ? field.choices : field.choices.filter((choice) => choice.value !== hidden);
    const known = offered.some((choice) => choice.value === current);
    const options = ([
      ...(current !== "" && !known ? [{ value: current, label: builderText("inspector.unknownChoice", { value: current }, context.words) }] : []),
      ...offered
    ] as InspectorChoice[])
      .map(
        (choice) =>
          `<option value="${esc(choice.value)}"${choice.value === current ? " selected" : ""}${choice.disabled === true ? " disabled" : ""}>${esc(choice.label)}</option>`
      )
      .join("");
    return labeledRowHtml(field, context.openHelp, (extra) => `<select ${attrs}${extra}>${options}</select>`, problem, notes, context.words);
  }
  const type = field.control === "number" ? "number" : "text";
  const bounds =
    field.control === "number"
      ? (["min", "max", "step"] as const)
          .filter((name) => field[name] !== undefined)
          .map((name) => ` ${name}="${field[name]}"`)
          .join("")
      : "";
  const placeholder = field.placeholder !== undefined ? ` placeholder="${esc(field.placeholder)}"` : "";
  const listId = field.suggestions && field.suggestions.length > 0 ? `${propertyDomId(field.propertyPath)}-list` : undefined;
  const list = listId !== undefined ? ` list="${listId}"` : "";
  const datalist =
    listId !== undefined
      ? `<datalist id="${listId}">${field.suggestions!.map((choice) => `<option value="${esc(choice.value)}">${esc(choice.label)}</option>`).join("")}</datalist>`
      : "";
  const row = labeledRowHtml(
    field,
    context.openHelp,
    (extra) =>
      `<input ${attrs}${extra} type="${type}"${bounds}${placeholder}${list} value="${esc(field.value === undefined ? "" : String(field.value))}" />${datalist}`,
    problem,
    notes,
    context.words
  );
  if (field.propertyPath === "cssClass" && field.control === "text") {
    return `${row}${cssClassExtrasHtml(context)}`;
  }
  return row;
}

// --- rules tab ------------------------------------------------------------

/** One piece of a rule's "Reads as" line: a field chip, a value pill, or plain words. */
export interface RuleReadsToken {
  kind: "field" | "value" | "word";
  text: string;
}

/** What the tab draws for one rule beyond its editor state: the panel's view of it. */
export interface RuleView extends RuleEditorState {
  /** Where the rule may run and how the control draws; absent: as its descriptor says. */
  runControl?: RuleRunControl | undefined;
  /** Advice under the box that holds nothing back: an unknown field with its nearest name. */
  warnings?: readonly string[] | undefined;
  /** The rule in words, labels and option names in place of ids and values. */
  reads?: readonly RuleReadsToken[] | undefined;
  /** Formulas to try when the box is empty, as the editor would spell them. */
  examples?: readonly string[] | undefined;
}

const RULE_MODE_LABELS: ReadonlyArray<{ value: RuleEditorMode; key: "rules.off" | "rules.formula" }> = [
  { value: "off", key: "rules.off" },
  { value: "formula", key: "rules.formula" }
];

const RUN_SCOPES = ["both", "browser", "server", "server-secret"] as const;

function runLabelKey(run: string): "run.both" | "run.browser" | "run.server" | "run.secret" {
  return run === "browser" ? "run.browser" : run === "server" ? "run.server" : run === "server-secret" ? "run.secret" : "run.both";
}

/** The Runs control: a select-looking button opening the four scopes, each with its one-line consequence. */
function runControlHtml(state: RuleView, words: BuilderTextOptions | undefined): string {
  const control = state.runControl ?? ruleRunControl(state.descriptor);
  if (control === "none") {
    return "";
  }
  const key = state.key;
  if (control === "browser") {
    return `<span class="rule-run-fixed" data-rule-run-fixed="${esc(key)}" title="${esc(builderText("run.fixedBrowser.hint", undefined, words))}">${esc(
      builderText("run.fixedBrowser", undefined, words)
    )}</span>`;
  }
  const options = RUN_SCOPES.map((run) => {
    const label = runLabelKey(run);
    return `<button type="button" class="rule-run-option" role="menuitemradio" aria-checked="${state.run === run ? "true" : "false"}"
        data-rule="${esc(key)}" data-rule-run="${run}"><b>${esc(builderText(label, undefined, words))}</b><span>${esc(builderText(`${label}.hint`, undefined, words))}</span></button>`;
  }).join("");
  // The summary's name is its visible "Runs: on the browser" (WCAG 2.5.3, Label in Name): an
  // aria-label of just "Runs" would drop the value a screen reader user needs.
  return `<details class="rule-run" data-rule-run-menu="${esc(key)}">
      <summary>${esc(builderText("rules.runsValue", { scope: builderText(runLabelKey(state.run), undefined, words) }, words))}</summary>
      <div class="rule-run-menu" role="menu">${options}</div>
    </details>`;
}

function readsHtml(tokens: readonly RuleReadsToken[], words: BuilderTextOptions | undefined): string {
  const parts = tokens
    .map((token) =>
      token.kind === "field"
        ? `<span class="ref-chip">${esc(token.text)}</span>`
        : token.kind === "value"
          ? `<span class="ref-chip val">${esc(token.text)}</span>`
          : `<span>${esc(token.text)}</span>`
    )
    .join("");
  return `<p class="rule-reads" data-rule-reads><span class="rule-reads-label">${esc(builderText("editor.readsAs", undefined, words))}</span>${parts}</p>`;
}

/** What one rule's markup is drawn with beyond its state (see {@link ruleFeedbackHtml}). */
export interface RuleHtmlOptions {
  /** The problem under the box, and in the summary above Save when it is the author's own. */
  error: string | undefined;
  notes?: readonly InspectorNoteView[] | undefined;
  openInLogic: boolean;
  editorFailed: boolean;
  words: BuilderTextOptions | undefined;
}

/**
 * How a rule's box describes itself: invalid while its text does not parse, and described by
 * its problem line, else by the notes under it (the ids `ruleFeedbackHtml` draws). A panel
 * refreshing a box in place while the author types sets these the way a paint would.
 */
export function ruleBoxDescription(key: string, options: Pick<RuleHtmlOptions, "error" | "notes">): { invalid: boolean; describedBy: string | undefined } {
  // The notes under the rule are named by its box, as a property box names its own
  // (`labeledRowHtml`): a screen reader moving by Tab hears them with the formula. A box
  // that does not parse names its problem instead.
  const noteIds = options.error ? [] : (options.notes ?? []).map((_, index) => noteDomId(`rules:${key}`, index));
  const described = options.error ? problemDomId(`rules:${key}`) : noteIds.join(" ");
  return { invalid: options.error !== undefined && options.error !== "", describedBy: described === "" ? undefined : described };
}

/**
 * Everything a rule draws under its box, as one block the panel can refresh in place while
 * the author types (the box itself, and the editor over it, are left alone): the editor's
 * failed-load line, the "Try one" chips over an empty box, the problem line, the unknown-field
 * warnings, the secret note, "Reads as", the Open in Logic link, and the tree owner's notes.
 * Empty but for the notes when the rule is off.
 */
export function ruleFeedbackHtml(state: RuleView, options: RuleHtmlOptions): string {
  const key = state.key;
  const words = options.words;
  const notes = options.error ? "" : fieldNotesHtml(`rules:${key}`, options.notes ?? []);
  if (state.mode !== "formula") {
    return notes;
  }
  const failed = options.editorFailed
    ? `<p class="rule-editor-failed" data-rule-editor-failed>${esc(builderText("editor.failed", undefined, words))}
          <button type="button" class="btn" data-rule="${esc(key)}" data-rule-editor-retry>${esc(builderText("editor.retry", undefined, words))}</button></p>`
    : "";
  const examples =
    state.text.trim() === "" && state.examples && state.examples.length > 0
      ? `<div class="rule-try"><span>${esc(builderText("editor.tryOne", undefined, words))}</span>${state.examples
          .map((example) => `<button type="button" class="try-chip" data-rule="${esc(key)}" data-rule-try="${esc(example)}">${esc(example)}</button>`)
          .join("")}</div>`
      : "";
  const warnings = (state.warnings ?? []).map((warning) => `<p class="rule-warning" data-rule-warning="${esc(key)}">${esc(warning)}</p>`).join("");
  const secret =
    state.run === "server-secret"
      ? `<p class="note" data-rule-secret-note>${esc(builderText("run.secret.note", undefined, words))}</p>`
      : "";
  const reads = state.reads && state.reads.length > 0 ? readsHtml(state.reads, words) : "";
  const links = options.openInLogic
    ? `<p class="rule-links"><button type="button" class="link-btn" data-open-workspace="logic">${esc(builderText("rules.openInLogic", undefined, words))}</button></p>`
    : "";
  return `${failed}${examples}
      ${options.error ? `<p class="rule-error" id="${problemDomId(`rules:${key}`)}" data-problem="rules:${esc(key)}">${esc(options.error)}</p>` : ""}
      ${warnings}${secret}${reads}${links}${notes}`;
}

/** The textarea a rule's formula is typed in (the editor mounts over it); also the box of a `formula` control. */
export function ruleFormulaBoxHtml(state: RuleView, options: Pick<RuleHtmlOptions, "error" | "notes" | "words">, label: string): string {
  const key = state.key;
  const description = ruleBoxDescription(key, options);
  const multiline = state.descriptor.kind === "value";
  return `<div class="rule-formula" data-rule-formula-host="${esc(key)}"><textarea class="rule-formula-box" data-rule="${esc(key)}" data-rule-formula rows="${multiline ? 3 : 1}" spellcheck="false" autocomplete="off" autocapitalize="off"
        aria-label="${esc(label)}"${multiline ? ' aria-multiline="true" data-rule-multiline' : ""}${description.invalid ? ' aria-invalid="true"' : ""}${
          description.describedBy ? ` aria-describedby="${description.describedBy}"` : ""
        } placeholder="${esc(builderText("editor.placeholder", undefined, options.words))}">${esc(state.text)}</textarea></div>`;
}

function ruleHtml(state: RuleView, options: RuleHtmlOptions & { open: boolean }): string {
  const key = state.key;
  const words = options.words;
  const modes = RULE_MODE_LABELS.map(
    (mode) =>
      `<button type="button" class="seg-btn" aria-pressed="${state.mode === mode.value ? "true" : "false"}"
        data-rule="${esc(key)}" data-rule-mode="${mode.value}">${esc(builderText(mode.key, undefined, words))}</button>`
  ).join("");

  const box = state.mode === "formula" ? ruleFormulaBoxHtml(state, options, state.descriptor.label) : "";

  return `<details class="rule" data-rule-section="${esc(key)}"${options.open ? " open" : ""}>
      <summary>${esc(state.descriptor.label)}
        <span class="rule-state${state.mode === "off" ? "" : " on"}">${esc(builderText(state.mode === "off" ? "rules.stateOff" : "rules.stateOn", undefined, words))}</span>
      </summary>
      <div class="rule-body">
        <p class="rule-desc">${esc(state.descriptor.description)}</p>
        <div class="rule-head">
          <div class="seg" role="group" aria-label="${esc(state.descriptor.label)}">${modes}</div>
          ${state.mode === "formula" ? runControlHtml(state, words) : ""}
        </div>
        ${box}
        <div class="rule-feedback" data-rule-feedback="${esc(key)}">${ruleFeedbackHtml(state, options)}</div>
      </div>
    </details>`;
}

export interface RulesTabOptions {
  /** Editor state per rule, in the order {@link RULE_DESCRIPTORS} declares, or a builder mode's descriptors do. */
  states: RuleView[];
  /** Rule sections the author has expanded, so they survive the panel's re-render. */
  openRules: ReadonlySet<string>;
  /** Per-rule parse problems, keyed by rule: under the box and in the summary above Save. */
  errors: ReadonlyMap<string, string>;
  /** The tree owner's advisory notes about a rule (a `BuilderNote` targeting `rules:<key>`), keyed by rule. */
  notes?: ReadonlyMap<string, readonly InspectorNoteView[]> | undefined;
  /**
   * The line at the top of the tab, from a builder mode whose conditions read something other
   * than the form's rules do (`BuilderModeRules.note`). Absent: the form's own line.
   */
  note?: string | undefined;
  /** Whether each rule offers "Open in Logic": the form's own rules, which the Logic workspace lists. */
  openInLogic?: boolean | undefined;
  /** The formula editor's chunk failed to load: the plain box stays, with a Retry. */
  editorFailed?: boolean | undefined;
  /** The builder's locale and catalog for the tab's words. */
  words?: BuilderTextOptions | undefined;
  /** A step's Go to rules, listed in the rules' markup in place of descriptors, each with Open in Logic. */
  ways?: BuilderModeWays | undefined;
}

/** A step's Go to rules, as {@link ruleHtml} draws a rule: its words, "Reads as" and Open in Logic; New rule last. */
function waysHtml(ways: BuilderModeWays, words: BuilderTextOptions | undefined): string {
  const link = (way: string, label: string): string => `<p class="rule-links"><button type="button" class="link-btn" data-rule-way="${way}">${esc(label)}</button></p>`;
  return `<p class="rules-note">${esc(ways.note)}</p>${ways.rows
    .map(
      (row, index) => `<details class="rule" data-rule-section="way:${index}" open>
      <summary>${esc(row.title)}</summary>
      <div class="rule-body">${row.reads ? `<p class="rule-reads"><span class="rule-reads-label">${esc(builderText("editor.readsAs", undefined, words))}</span><span>${esc(row.reads)}</span></p>` : ""}${
        row.open ? link(String(index), builderText("rules.openInLogic", undefined, words)) : ""
      }</div>
    </details>`
    )
    .join("")}${ways.newRule ? link("new", ways.newRule.label) : ""}`;
}

/**
 * The Logic tab: every rule the engine evaluates, each off or written as a formula. See
 * `property-editor/rules-model.ts` for what the box holds and what the draft gets.
 */
export function rulesTabHtml(options: RulesTabOptions): string {
  if (options.ways) {
    return waysHtml(options.ways, options.words);
  }
  const note =
    options.note !== undefined
      ? esc(options.note)
      : htmlWith((slots) => builderText("rules.note", slots, options.words), {
          row: "<code>row.</code>",
          ancestor: "<code>ancestor.</code>",
          host: "<code>host.</code>"
        });
  return `<p class="rules-note">${note}</p>
    ${options.states
      .map((state) =>
        ruleHtml(state, {
          open: options.openRules.has(state.key) || state.mode !== "off",
          error: options.errors.get(state.key) ?? state.problem,
          notes: options.notes?.get(state.key),
          openInLogic: options.openInLogic === true,
          editorFailed: options.editorFailed === true,
          words: options.words
        })
      )
      .join("")}`;
}

/** Selectable ids for a rule's field box: every component on the form except the one edited. */
export function ruleFieldOptions(
  view: NestedTreeNodeView,
  excludeId: string | undefined
): InspectorChoice[] {
  const out: InspectorChoice[] = [];
  const walk = (node: NestedTreeNodeView): void => {
    if (node.id !== excludeId && node.depth > 0) {
      out.push({ value: node.id, label: `${node.label} (${node.type})` });
    }
    for (const slot of node.slots) {
      for (const child of slot.children) {
        walk(child);
      }
    }
  };
  walk(view);
  return out;
}

export type InspectorTab = "properties" | "style" | "rules" | "tree" | "json";

/**
 * The sections the inspector's Style tab holds: how a component looks —
 * its presentation and its PDF appearance — apart from what it is, says and stores, which the
 * Field tab keeps. Named options only; no class picker is added. The "On paper" group is not
 * here: whether and how a component prints is a choice about the component, so it closes the
 * Field tab, after everything about the component on screen.
 */
export const STYLE_SECTION_IDS: ReadonlySet<string> = new Set(["presentation", "pdf"]);

/** Whether a component's model has anything for the Style tab. */
export function hasStyleSections(model: InspectorModel | undefined): boolean {
  return model !== undefined && model.mode !== "none" && model.sections.some((section) => STYLE_SECTION_IDS.has(section.id));
}

/** What the form-level Identity section renders from; see {@link identitySectionHtml}. */
export interface IdentityPanelOptions {
  /** The identity being edited — the form root draft's view of the definition's id and versions. */
  value: FormIdentity;
  /** What is wrong with a box, in words, drawn under it (`BuilderController.identityProblems`). */
  problems?: { id?: string; version?: string };
}

/**
 * The form-level Identity section: the definition's `id`, `version` and `schemaVersion` —
 * how a submission envelope, a saved draft and the host's storage name this form. Not any
 * component's configuration: the properties panel routes the boxes through
 * `BuilderController.setDraftIdentity`, so Save / Cancel govern them like every other
 * form-root property. A box left blank keeps its current value on Save.
 */
export function identitySectionHtml(options: IdentityPanelOptions, open: boolean, words?: BuilderTextOptions): string {
  const box = (field: keyof FormIdentity, label: string, example: string): string => {
    const problem = field === "id" || field === "version" ? options.problems?.[field] : undefined;
    const target = `identity.${field}`;
    return `<label class="property-row"><strong>${esc(label)}</strong>
        <input type="text" data-identity-field="${field}" value="${esc(options.value[field])}"
          placeholder="${esc(builderText("identity.eg", { example }, words))}" spellcheck="false" autocomplete="off"${
            problem !== undefined ? ` aria-invalid="true" aria-describedby="${problemDomId(target)}"` : ""
          } /></label>${problem !== undefined ? fieldErrorHtml(target, problem) : ""}`;
  };
  return `<details class="inspector-section" data-inspector-section="identity"${open ? " open" : ""}>
      <summary>${esc(builderText("identity.title", undefined, words))}</summary>
      <div class="inspector-section-body">
        <p class="locale-hint">${esc(builderText("identity.hint", undefined, words))}</p>
        ${box("id", builderText("identity.formId", undefined, words), "customer-intake")}
        ${box("version", builderText("identity.version", undefined, words), "1.0.0")}
        ${box("schemaVersion", builderText("identity.schemaVersion", undefined, words), "1")}
      </div>
    </details>`;
}

/** The inspector's editable JSON; see {@link PropertiesPanelOptions.jsonEdit}. */
export interface JsonEditView {
  /** The text the box holds: the draft's JSON, or what the author typed that does not apply yet. */
  text: string;
  /** What the box is, for assistive technology. */
  label: string;
  /** Why the text does not apply, with the line and column when there is one to point at. */
  problem?: { message: string; line?: number | undefined; column?: number | undefined } | undefined;
  /** Whether the component has children, which the JSON leaves to the canvas (a line above the box says so). */
  hasChildren?: boolean;
}

export interface PropertiesPanelOptions {
  tab: InspectorTab;
  /**
   * The coverage the pointer line under the component's texts speaks of:
   * one entry per language besides the default. Absent or empty draws no line, which is what a
   * single-language form, a component with no text, and the `translations` feature
   * turned off all look like.
   */
  translationCoverage?: readonly TranslationCoverageEntry[];
  /** Whether the pointer line offers Open in Languages (the shell has the workspace); default true. */
  openInLanguages?: boolean;
  /**
   * Whether the panel offers the Style tab: the Field tab ("properties") then leaves out the
   * {@link STYLE_SECTION_IDS} sections, which the Style tab shows. Off, the Field tab has them all.
   */
  splitStyle?: boolean;
  /** The component tree, rendered as the selectable list on the Tree tab. */
  treeView: NestedTreeNodeView;
  /** Component ids the canvas preview is currently hiding. */
  hiddenIds: ReadonlySet<string>;
  /**
   * What holds the component's Save back (the controller's `problemsOf`, plus what the panel
   * itself could not read, such as an expression that does not parse), each drawn under its
   * own box. When given, the three single-problem options below are ignored.
   */
  problems?: ReadonlyArray<{ target: string; message: string }>;
  /** The pending id's problem alone; see {@link problems}. */
  idError?: string | undefined;
  /** When false the ID is shown read-only (e.g. the form root). */
  idEditable: boolean;
  /**
   * How the tree's owner wants the ID row drawn (`BuilderController.idRow`): hidden,
   * read-only with its own text, or editable where {@link idEditable} allows; its `help`
   * replaces the row's "?" text. Absent: as {@link idEditable} says, with the builder's help.
   */
  idRow?: BuilderIdRow | undefined;
  isRoot: boolean;
  /** Property paths whose "?" description the author expanded; see {@link labeledRowHtml}. */
  openHelp?: ReadonlySet<string>;
  /** Property sections the author collapsed. Sections not named here render open. */
  collapsedSections?: ReadonlySet<string>;
  /**
   * Property sections the author opened that start folded (`InspectorSection.folded`).
   * A folded section not named here renders folded.
   */
  openedSections?: ReadonlySet<string>;
  /**
   * The tree owner's advisory notes about the component (`BuilderController.notesOf`):
   * each under the box its `target` names, the rest above the sections. Never blocking.
   */
  notes?: ReadonlyArray<InspectorNoteView & { target?: string | undefined }>;
  /**
   * Lines that only inform about the component (`inspectorHints`: a rule calculates
   * its answer), drawn once above the sections of the Field tab. Never blocking, never counted.
   */
  hints?: readonly string[];
  /**
   * Which adapter draws the component and whose it is (`BuilderController.drawnByLine`), one
   * line of the same kind as the hints, after them. Absent before the canvas has drawn it.
   */
  drawnBy?: string | undefined;
  /**
   * The binding's classes that apply to the component, for the Style tab (`BuilderController.styleOptions`),
   * and the classes the draft carries now; each option is a toggle of its class, and the options of a
   * group are one choice among them with a way back to none.
   */
  styleOptions?: { choices: ReadonlyArray<{ name: string; label: string; description?: string | undefined; group?: string | undefined; groupLabel?: string | undefined }>; active: readonly string[] };
  /** The cssClass value's problem alone; see {@link problems}. */
  cssClassError?: string | undefined;
  /** Advisory note about cssClass entries the binding does not declare. */
  cssClassWarning?: string | undefined;
  /** The data key's problem alone; see {@link problems}. */
  dataKeyError?: string | undefined;
  /**
   * Where the selection's answer is stored (`billing.street`, `items[].sku`), shown as a line
   * under its type when it is not simply the id; unset for a component with no place of its own.
   */
  dataPath?: string | undefined;
  /**
   * Whether the tree is the form's own rather than another mode's, such as a PDF layout
   *. Only the form's components store answers, so only they get the ID help's
   * sentence about where. Default true.
   */
  formTree?: boolean;
  /** Text of `expression` controls as typed, by property path; see {@link expressionFieldHtml}. */
  expressionDrafts?: ReadonlyMap<string, string>;
  /** Parse failures of `expression` controls, by property path, shown under the box. */
  expressionErrors?: ReadonlyMap<string, string>;
  /** Why a `file` control refused the last pick, by property path; see {@link fileFieldHtml}. */
  fileErrors?: ReadonlyMap<string, string>;
  /** The formula boxes of `formula` controls, by property path; see {@link FormulaFieldView}. */
  formulas?: ReadonlyMap<string, FormulaFieldView>;
  /** The builder's locale and catalog for the panel's own words; the Rules tab's `words` when absent. */
  words?: BuilderTextOptions | undefined;
  /** Everything the Rules tab needs. Omit and the tab renders as unavailable. */
  rules?: RulesTabOptions;
  /**
   * The JSON view as a box to edit: the text as the author has it, and why it does
   * not apply. Omit and the JSON tab shows the node read-only, children and all.
   */
  jsonEdit?: JsonEditView;
  /** Renders the form-level Identity section (form id, version, schema version); {@link isRoot} only. */
  identity?: IdentityPanelOptions;
  /**
   * Settings other builder modes add to the form's own, a section per mode after
   * the form's sections; {@link isRoot} only. See {@link modeSettingsSectionHtml}.
   */
  modeSettings?: ReadonlyArray<ModeSettingsGroupView>;
  /** The form's formula-error policy (Formulas section); {@link isRoot} on the form's own panel only. */
  formulaSettings?: FormulaSettingsView;
  /** The author's switch for assistants in the browser (Browser assistants section); {@link isRoot} on the form's own panel only, whatever the builder's features. */
  assistantsSettings?: AssistantsSettingsView;
  /**
   * Which optional parts of the inspector exist: a part the builder's `features`
   * list leaves out is absent here, not merely dimmed. Every key defaults to true. `formulas` is the
   * Form panel's Formulas section, `print` the component's "On paper" group, `pdfAction` the Button's
   * "Download as PDF" action and `webauthn` its passkey signature choice. A stored value the choice list no longer offers stays in the select as the
   * unrecognized value it is, so a round trip through the box rewrites nothing.
   */
  parts?: Partial<Record<InspectorPart, boolean>>;
  /**
   * Property paths the host manages (`managed-settings`): the box is not
   * drawn; its label and a one-line "managed by the site" note stand in its place.
   */
  managedSettings?: readonly string[];
}

/** The inspector parts {@link PropertiesPanelOptions.parts} can switch off. */
export type InspectorPart = "formulas" | "print" | "pdfAction" | "webauthn";

/** The button choices a part owns: component type, property path, and the value that part gates. */
const BUTTON_PART_CHOICES: ReadonlyArray<{ part: InspectorPart; path: string; value: string }> = [
  { part: "pdfAction", path: "action", value: "pdf" },
  { part: "webauthn", path: "signature", value: "webauthn" }
];

/** One mode's rows in the Form panel, as {@link modeSettingsSectionHtml} draws them. */
export interface ModeSettingsGroupView {
  /** The mode's id: the section's and the open button's key. */
  mode: string;
  title: string;
  rows: ReadonlyArray<{
    id: string;
    label: string;
    description?: string | undefined;
    choices: readonly InspectorChoice[];
    /** The value as the author sees it: drafted, else committed. */
    value: string;
    note?: string | undefined;
    open?: { label: string; document?: string | undefined } | undefined;
  }>;
  /** Rows that only say something, after the choices: a label, its words, the open button. */
  readOnlyRows?: ReadonlyArray<{
    id: string;
    label: string;
    note: string;
    open?: { label: string; document?: string | undefined } | undefined;
  }>;
}

/** The button under a mode's row that opens the mode (`data-root-setting-open`), on a document when it names one. */
function modeSettingOpenHtml(mode: string, open: { label: string; document?: string | undefined } | undefined): string {
  return open
    ? `<button type="button" class="btn" data-root-setting-open="${esc(mode)}"${
        open.document !== undefined ? ` data-root-setting-document="${esc(open.document)}"` : ""
      }>${esc(open.label)}</button>`
    : "";
}

/**
 * A mode's settings in the Form panel: a section under the mode's heading, a
 * select per row (`data-root-setting` names the setting, drafted on the form root), its
 * description and note — both read with the select (`aria-describedby`), since what is at stake
 * belongs with the choice — and a button that opens the mode (`data-root-setting-open`). A
 * read-only row is its label over its words (`data-root-setting-readonly`), with no
 * control to draft. Nothing without rows.
 */
export function modeSettingsSectionHtml(group: ModeSettingsGroupView, open: boolean, words?: BuilderTextOptions): string {
  const readOnlyRows = group.readOnlyRows ?? [];
  if (group.rows.length === 0 && readOnlyRows.length === 0) {
    return "";
  }
  const said = readOnlyRows
    .map((row) => {
      // Read in order, label then words: there is no control for them to describe.
      return `<div class="property-row" data-root-setting-readonly="${esc(row.id)}"><strong>${esc(row.label)}</strong></div>
        <p class="options-note" data-root-setting-note="${esc(row.id)}">${esc(row.note)}</p>${modeSettingOpenHtml(group.mode, row.open)}`;
    })
    .join("");
  const rows = group.rows
    .map((row) => {
      const known = row.choices.some((choice) => choice.value === row.value);
      const options = [...(!known ? [{ value: row.value, label: builderText("inspector.unknownChoice", { value: row.value }, words) }] : []), ...row.choices]
        .map((choice) => `<option value="${esc(choice.value)}"${choice.value === row.value ? " selected" : ""}>${esc(choice.label)}</option>`)
        .join("");
      const open = modeSettingOpenHtml(group.mode, row.open);
      const base = `mode-setting-${row.id.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
      const descriptionId = row.description ? `${base}-desc` : undefined;
      const noteId = row.note ? `${base}-note` : undefined;
      const describedBy = [descriptionId, noteId].filter((id) => id !== undefined).join(" ");
      return `<label class="property-row"><strong>${esc(row.label)}</strong>
          <select data-root-setting="${esc(row.id)}"${describedBy ? ` aria-describedby="${describedBy}"` : ""}>${options}</select></label>${
            row.description ? `<p class="options-note" id="${descriptionId}">${esc(row.description)}</p>` : ""
          }${row.note ? `<p class="options-note" id="${noteId}" data-root-setting-note="${esc(row.id)}">${esc(row.note)}</p>` : ""}${open}`;
    })
    .join("");
  return `<details class="inspector-section" data-inspector-section="mode-${esc(group.mode)}" data-mode-settings="${esc(group.mode)}"${open ? " open" : ""}>
      <summary>${esc(group.title)}</summary>
      <div class="inspector-section-body">${rows}${said}</div>
    </details>`;
}

/** The controls drawn as a labelled row (see {@link labeledRowHtml}), which a note can sit under. */
const NOTED_CONTROLS: ReadonlyArray<InspectorField["control"]> = ["text", "number", "select", "checkbox", "localized-text", "formula", "value-map"];

/**
 * The inspector's JSON as a box to edit. The <textarea> is the text's source and
 * the box itself until the panel mounts the editor beside it (json-viewer.ts), and stays the
 * box if the editor's chunk never loads. A problem is said under it, the box
 * names it through `aria-describedby`, and the footer's line leads to it.
 */
function jsonEditHtml(view: JsonEditView, words?: BuilderTextOptions): string {
  const problemId = problemDomId("json");
  const where =
    view.problem?.line !== undefined && view.problem.column !== undefined
      ? builderText("inspector.jsonAt", { line: view.problem.line, column: view.problem.column }, words)
      : "";
  const note = view.hasChildren ? `<p class="json-note" data-json-note>${esc(builderText("inspector.childrenNote", undefined, words))}</p>` : "";
  // The newline after the tag is the one the parser drops, so a text that starts with one keeps it.
  return `${note}<textarea class="json-edit" data-json-view data-json-edit spellcheck="false" autocomplete="off" aria-label="${esc(view.label)}"${
    view.problem ? ` aria-invalid="true" aria-describedby="${problemId}"` : ""
  }>\n${esc(view.text)}</textarea>${
    view.problem ? `<p class="field-error json-error" id="${problemId}" data-problem="json">${esc(where + view.problem.message)}</p>` : ""
  }`;
}

export function propertiesPanelHtml(
  model: InspectorModel | undefined,
  selectedNode: ComponentNode | undefined,
  options: PropertiesPanelOptions
): string {
  const words = options.words ?? options.rules?.words;
  if (options.tab === "tree") {
    return treeTabHtml(options.treeView, {
      selectedId: selectedNode?.id,
      hiddenIds: options.hiddenIds,
      words
    });
  }
  if (options.tab === "json") {
    if (!selectedNode) {
      return `<p class="empty">${esc(builderText("inspector.selectJson", undefined, words))}</p>`;
    }
    if (options.jsonEdit) {
      return jsonEditHtml(options.jsonEdit, words);
    }
    // The selected node's own subtree, exactly as it is persisted — the properties tab shows
    // what the inspector knows how to edit, this shows everything the node actually carries
    // (`collection` included, which the inspector does not reach). The panel mounts a
    // read-only editor over this <pre> once the markup is in place (json-viewer.ts).
    return `<pre data-json-view>${esc(JSON.stringify(selectedNode, null, 2))}</pre>`;
  }
  if (options.tab === "rules") {
    if (!selectedNode || !options.rules) {
      return `<p class="empty">${esc(builderText("inspector.selectRules", undefined, words))}</p>`;
    }
    return rulesTabHtml(options.rules);
  }
  if (!selectedNode || !model) {
    return `<p class="empty">${esc(builderText("inspector.selectProperties", undefined, words))}</p>`;
  }
  const problems = new Map<string, string>(
    (
      options.problems ?? [
        ...(options.idError ? [{ target: "id", message: options.idError }] : []),
        ...(options.cssClassError ? [{ target: "cssClass", message: options.cssClassError }] : []),
        ...(options.dataKeyError ? [{ target: DATA_KEY_PROPERTY, message: options.dataKeyError }] : [])
      ]
    ).map((problem) => [problem.target, problem.message])
  );
  /*
   * The tree owner's notes: under the box each names, when this tab draws that box
   * as a labelled row; the rest — about the component as a whole, a rule, a box drawn some
   * other way — above the sections. A box whose value has a problem shows the problem alone.
   */
  const boxed = new Set(
    model.sections.flatMap((section) =>
      section.fields.filter((field) => NOTED_CONTROLS.includes(field.control)).map((field) => field.propertyPath)
    )
  );
  const notesByBox = new Map<string, InspectorNoteView[]>();
  const looseNotes: InspectorNoteView[] = [];
  for (const note of options.notes ?? []) {
    if (note.target !== undefined && problems.has(note.target)) {
      continue;
    }
    const view: InspectorNoteView = { message: note.message, ...(note.severity !== undefined ? { severity: note.severity } : {}) };
    if (note.target !== undefined && boxed.has(note.target)) {
      notesByBox.set(note.target, [...(notesByBox.get(note.target) ?? []), view]);
    } else {
      looseNotes.push(view);
    }
  }
  const notesBlock =
    looseNotes.length > 0 && model.mode !== "none"
      ? `<div class="inspector-notes" data-inspector-notes>${fieldNotesHtml("component", looseNotes)}</div>`
      : "";
  const hints = options.hints ?? [];
  const hintsBlock =
    (hints.length > 0 || options.drawnBy !== undefined) && model.mode !== "none"
      ? `<div class="inspector-notes" data-inspector-hints>${hints
          .map((hint) => `<p class="field-note" data-severity="info" data-inspector-hint>${esc(hint)}</p>`)
          .join("")}${options.drawnBy !== undefined ? `<p class="field-note" data-severity="info" data-inspector-drawn>${esc(options.drawnBy)}</p>` : ""}</div>`
      : "";
  const partOn = (part: InspectorPart): boolean => options.parts?.[part] !== false;
  const fieldContext: FieldRenderContext = {
    openHelp: options.openHelp ?? new Set<string>(),
    problems,
    cssClassWarning: options.cssClassWarning,
    notes: notesByBox,
    expressionDrafts: options.expressionDrafts ?? new Map<string, string>(),
    expressionErrors: options.expressionErrors ?? new Map<string, string>(),
    fileErrors: options.fileErrors ?? new Map<string, string>(),
    formulas: options.formulas ?? new Map<string, FormulaFieldView>(),
    hiddenChoices:
      selectedNode.type === "button"
        ? new Map(
            BUTTON_PART_CHOICES.filter((entry) => !partOn(entry.part)).map((entry) => [entry.path, entry.value] as const)
          )
        : new Map<string, string>(),
    managed: new Set(options.managedSettings ?? []),
    words
  };
  const collapsedSections = options.collapsedSections ?? new Set<string>();
  const openedSections = options.openedSections ?? new Set<string>();
  /*
   * Sections fold. The inspector model already groups fields into logical sections
   * (Content / Settings / Validation / …, see `inspector-model.ts`); rendering each as a
   * `<details>` lets the author put away what they are not editing. Open by default and
   * only `collapsedSections` closes one, so a section never starts hidden — unless the tree's
   * owner folds it (a journey's Wording), which then stays folded until the author
   * opens it (`openedSections`).
   */
  const sectionOpen = (section: InspectorSection): boolean =>
    section.folded === true ? openedSections.has(section.id) : !collapsedSections.has(section.id);
  const styleTab = options.tab === "style";
  // "On paper" is the Print workspace's part of the inspector: a list without `print` has no group.
  const shownSections = model.sections
    .filter((section) => section.id !== "print" || partOn("print"))
    .filter((section) => styleTab ? STYLE_SECTION_IDS.has(section.id) : !(options.splitStyle && STYLE_SECTION_IDS.has(section.id)));
  // The pointer to the Languages workspace sits under the texts: at the end of the last shown
  // section that holds a translatable string.
  const pointerSection = model.mode === "none" ? undefined : [...shownSections].reverse().find((section) => section.fields.some((field) => field.control === "localized-text"));
  const sections =
    model.mode === "none"
      ? `<p class="empty">${esc(builderText("inspector.noProperties", undefined, words))}</p>`
      : styleTab && shownSections.length === 0
        ? `<p class="empty">${esc(builderText("inspector.noStyle", undefined, words))}</p>`
        : shownSections
          .map(
            (section) => `<details class="inspector-section" data-inspector-section="${esc(
              section.id
            )}"${section.folded === true ? " data-folded" : ""}${sectionOpen(section) ? " open" : ""}>
              <summary>${esc(section.title ?? builderText("inspector.properties", undefined, words))}</summary>
              <div class="inspector-section-body">
              ${section.fields.map((field) => inspectorFieldHtml(field, fieldContext)).join("\n")}
              ${section === pointerSection ? translationPointerHtml(options.translationCoverage ?? [], words, options.openInLanguages !== false) : ""}
              </div>
            </details>`
          )
          .join("\n");
  const idProblem = problems.get("id");
  // The ID and Saved as rows are the panel's own, not fields of the model, but they explain
  // themselves like one: a "?" beside the name.
  const idLabel = builderText("inspector.id", undefined, words);
  const idHelp = identityHelpHtml("id", idLabel, options.idRow?.help ?? idHelpText(selectedNode, {
    isRoot: options.isRoot,
    formTree: options.formTree ?? true
  }, words), fieldContext.openHelp, words);
  // A tree whose ids are the builder's own bookkeeping (a journey's) may show a
  // name of its choosing read-only, or no row at all.
  const idMode = options.idRow?.mode === "hidden" ? "hidden" : options.idEditable && options.idRow?.mode !== "static" ? "edit" : "static";
  // The id's problem sits under the id box, where the author typed it, not after every section.
  const idRow =
    idMode === "hidden"
      ? ""
      : idMode === "edit"
        ? `<div class="property-row property-row--help"><span class="property-label"><label for="prop-id"><strong>${esc(idLabel)}</strong></label>
        ${idHelp.toggle}</span>
        <input id="prop-id" data-prop="id" type="text" value="${esc(selectedNode.id)}"${
          idProblem !== undefined ? ' aria-invalid="true"' : ""
        } aria-describedby="${idHelp.id}${idProblem !== undefined ? ` ${problemDomId("id")}` : ""}" />
        ${idHelp.text}
        ${idProblem !== undefined ? fieldErrorHtml("id", idProblem) : ""}</div>`
        : `<div class="property-row property-row--help"><span class="property-label"><strong>${esc(idLabel)}</strong>
        ${idHelp.toggle}</span><span class="property-static">${esc(options.idRow?.text ?? selectedNode.id)}</span>
        ${idHelp.text}</div>`;
  // "Saves to" always: where the answer lands, even when the path is the id itself.
  // A PDF layout's tree stores no answers, and the root is the whole record.
  const savedAsPath = options.dataPath !== undefined && !options.isRoot && (options.formTree ?? true) ? options.dataPath : undefined;
  const savedAs =
    savedAsPath !== undefined
      ? identityHelpHtml("savedAs", builderText("inspector.savesTo", undefined, words), savedAsHelpText(selectedNode, savedAsPath, words), fieldContext.openHelp, words)
      : undefined;
  if (styleTab) {
    return `${styleOptionsHtml(options.styleOptions, words)}${sections}`;
  }
  // Definition-level sections follow the component's own: the identity.
  const identitySection =
    options.isRoot && options.identity
      ? identitySectionHtml(options.identity, !collapsedSections.has("identity"), words)
      : "";
  // What the form does with a formula it cannot read (Formulas, drafted on the root).
  const formulaSection =
    options.isRoot && options.formulaSettings && partOn("formulas")
      ? formulaSettingsSectionHtml(options.formulaSettings, !collapsedSections.has("formulas"))
      : "";
  // Whether assistants in the browser may fill the form (Browser assistants): no part gates it.
  const assistantsSection =
    options.isRoot && options.assistantsSettings
      ? assistantsSettingsSectionHtml(options.assistantsSettings, !collapsedSections.has("assistants"))
      : "";
  // Then what other modes add to the form's settings, a section each.
  const modeSettingsSections = options.isRoot
    ? (options.modeSettings ?? []).map((group) => modeSettingsSectionHtml(group, !collapsedSections.has(`mode-${group.mode}`), words)).join("")
    : "";
  // No "you are editing the form" note: the Form panel's own head says so, and on
  // the inspector the root is never the subject.
  // The ID and where its answer is saved: what the component is rather than
  // how it behaves, kept together so the floating drawer draws them as one card. The path is
  // a read-only box like the ID's: readonly rather than disabled, so it can still be selected
  // and copied, and it carries no data-prop, so nothing in it reaches the draft.
  const savesToRow =
    savedAs && savedAsPath !== undefined
      ? `<div class="property-row property-row--help" data-saved-as><span class="property-label"><label for="${propertyDomId("savedAs")}"><strong>${esc(builderText("inspector.savesTo", undefined, words))}</strong></label>
        ${savedAs.toggle}</span>
        <input id="${propertyDomId("savedAs")}" type="text" readonly value="${esc(savedAsPath)}" aria-describedby="${savedAs.id}" />
        ${savedAs.text}</div>`
      : "";
  const aboutCard =
    idRow || savesToRow ? `<div class="inspector-about" data-inspector-about>${idRow}${savesToRow}</div>` : "";
  return `
    ${
      model.unknownType
        ? `<p class="note drop-error" data-tone="error" data-unknown-type>${esc(builderText("inspector.unknownType", { type: selectedNode.type }, words))}</p>`
        : ""
    }
    ${aboutCard}
    ${hintsBlock}${notesBlock}
    ${sections}
    ${identitySection}
    ${formulaSection}
    ${assistantsSection}
    ${modeSettingsSections}`;
}

/** The builder's words for the four shared panel looks, by class name. */
const PANEL_LOOK_TEXTS: Readonly<Record<string, { label: BuilderTextKey; help: BuilderTextKey }>> = {
  "panel-plain": { label: "inspector.styleLook.plain", help: "inspector.styleLook.plainHelp" },
  "panel-outlined": { label: "inspector.styleLook.outlined", help: "inspector.styleLook.outlinedHelp" },
  "panel-shaded": { label: "inspector.styleLook.shaded", help: "inspector.styleLook.shadedHelp" },
  "panel-card": { label: "inspector.styleLook.card", help: "inspector.styleLook.cardHelp" }
};

/**
 * The Style tab's options: the classes the binding declares for this component, by name, as
 * toggles, never a picker of raw class names. Classes that share a group exclude each other: they
 * are drawn as one set of radio buttons under a legend, with a "Default" choice first that clears
 * the set (a native radio group, so the arrow keys move between the choices and the group is one
 * Tab stop). A group with a single class offered has nothing to exclude and is a toggle.
 * A shared panel look is worded through the builder's text tables (so a host's translation of the
 * tab reaches it) while the binding declares it as the shared one; a binding that relabels a look,
 * or declares a class of its own, is worded as it declares it. The radios check the last active
 * class of a group, the one the form draws when a hand-written list holds two. Nothing when the
 * binding declares none that applies.
 */
export function styleOptionsHtml(view: PropertiesPanelOptions["styleOptions"], words?: BuilderTextOptions): string {
  if (!view || view.choices.length === 0) {
    return "";
  }
  const active = new Set(view.active);
  let helpIndex = 0;
  // What a choice is called and says: the builder's words for a shared look the binding leaves as shared, else its own.
  const worded = <T extends { name: string; label: string; description?: string | undefined }>(choice: T): T => {
    const shared = PANEL_LOOK_CLASSES.find((look) => look.name === choice.name);
    const own = PANEL_LOOK_TEXTS[choice.name];
    if (!shared || !own) {
      return choice;
    }
    return {
      ...choice,
      label: choice.label === shared.label ? builderText(own.label, undefined, words) : choice.label,
      ...(choice.description === undefined || choice.description === shared.description ? { description: builderText(own.help, undefined, words) } : {})
    };
  };
  const optionHtml = (choice: { label: string; description?: string | undefined }, input: (describedBy: string) => string): string => {
    const helpId = choice.description ? `style-option-${helpIndex++}-help` : "";
    const help = helpId ? `<span class="style-option-help" id="${helpId}">${esc(choice.description ?? "")}</span>` : "";
    return `<label class="style-option">${input(helpId)}<span class="style-option-text"><span>${esc(choice.label)}</span>${help}</span></label>`;
  };
  const described = (helpId: string): string => (helpId ? ` aria-describedby="${helpId}"` : "");
  const box = (choice: { name: string; label: string; description?: string | undefined }): string =>
    optionHtml(worded(choice), (helpId) => `<input type="checkbox" data-style-option="${esc(choice.name)}"${active.has(choice.name) ? " checked" : ""}${described(helpId)} />`);

  const groups = new Map<string, typeof view.choices[number][]>();
  for (const choice of view.choices) {
    if (choice.group !== undefined) {
      groups.set(choice.group, [...(groups.get(choice.group) ?? []), choice]);
    }
  }
  const drawn = new Set<string>();
  const body = view.choices
    .map((choice) => {
      const members = choice.group === undefined ? undefined : groups.get(choice.group);
      if (choice.group === undefined || members === undefined || members.length < 2) {
        return box(choice);
      }
      if (drawn.has(choice.group)) {
        return "";
      }
      drawn.add(choice.group);
      const group = choice.group;
      // The last active class of the group is the one drawn: print and the canvas read a hand-written list the same way.
      const chosen = [...view.active].reverse().find((name) => members.some((member) => member.name === name));
      const field = `style-group-${group}`;
      const legend =
        group === PANEL_LOOK_GROUP
          ? builderText("inspector.styleGroup.panelLook", undefined, words)
          : (members.find((member) => member.groupLabel !== undefined)?.groupLabel ?? builderText("inspector.styleGroup.other", undefined, words));
      const none = optionHtml(
        { label: builderText("inspector.styleGroup.default", undefined, words), description: builderText("inspector.styleGroup.defaultHelp", undefined, words) },
        (helpId) => `<input type="radio" name="${esc(field)}" data-style-group-clear="${esc(group)}"${chosen === undefined ? " checked" : ""}${described(helpId)} />`
      );
      const radios = members.map((member) =>
        optionHtml(worded(member), (helpId) => `<input type="radio" name="${esc(field)}" data-style-option="${esc(member.name)}"${member.name === chosen ? " checked" : ""}${described(helpId)} />`)
      );
      return `<fieldset class="style-option-group" data-style-group="${esc(group)}"><legend>${esc(legend)}</legend>${none}${radios.join("")}</fieldset>`;
    })
    .join("");
  return `<fieldset class="style-options" data-style-options>
      <legend>${esc(builderText("inspector.themeOptions", undefined, words))}</legend>
      ${body}
    </fieldset>`;
}

export interface InspectorFooterOptions {
  /** No selection at all — the footer is not rendered. */
  hasSelection: boolean;
  /** Whether the draft differs from what is committed. Drives Save / Cancel. */
  dirty: boolean;
  /** The form root cannot be deleted, so it gets no delete control. */
  deletable: boolean;
  /**
   * What holds the Save back, in the order the panel shows them, each with the name of the
   * box it is under. Save stays usable: pressing it with a problem leads to the first one
   * instead of saving, and the line above it leads to each.
   */
  problems?: ReadonlyArray<{ target: string; label: string; message: string }>;
  /** Whether the list the count opens is open (only with more than one problem). */
  problemsOpen?: boolean;
  /**
   * Whether Apply is held back (`applyBlockers`: a pattern that is no regular
   * expression, a minimum above its maximum). The one exception to the rule below: Apply is
   * disabled while it holds, and the message under the box and the line above say why.
   */
  applyBlocked?: boolean;
  /** The builder's words (locale and catalog); English when absent. */
  words?: BuilderTextOptions | undefined;
}

/** "1 problem", "3 problems". */
export function problemCountText(count: number, words?: BuilderTextOptions): string {
  return builderPlural("problems.count", count, undefined, words);
}

/** A problem in words: `CSS classes: "2cols" is not…`, or the message alone when it names its box already (`ID "city" already exists.`). */
export function problemText(problem: { label: string; message: string }, words?: BuilderTextOptions): string {
  return problem.message.toLowerCase().startsWith(problem.label.toLowerCase())
    ? problem.message
    : builderText("problem.labelled", { label: problem.label, message: problem.message }, words);
}

function problemTextHtml(problem: { label: string; message: string }): string {
  return problem.message.toLowerCase().startsWith(problem.label.toLowerCase())
    ? esc(problem.message)
    : `<strong>${esc(problem.label)}</strong> ${esc(problem.message)}`;
}

/**
 * Save / Cancel / Delete. The panel edits into a draft rather than writing through on every
 * keystroke, so these are how an edit actually lands (or is thrown away) — which also makes a
 * session of typing one entry in the undo history instead of one per character. Save is never
 * disabled by a problem: a disabled button says nothing and cannot be reached, so Save leads
 * to the problem instead, and the line above it says what is wrong and leads to each one.
 */
export function inspectorFooterHtml(options: InspectorFooterOptions): string {
  if (!options.hasSelection) {
    return "";
  }
  const words = options.words;
  const deleteButton = options.deletable
    ? `<button type="button" class="btn danger" data-inspector-delete>${esc(builderText("common.delete", undefined, words))}</button>`
    : "";
  const problems = options.problems ?? [];
  const listed = problems.length > 1 && options.problemsOpen === true;
  // One problem: its message, which goes straight to its box. Several: their count, which opens their list.
  const first = problems[0];
  const summary =
    problems.length === 0 || !first
      ? ""
      : problems.length === 1
        ? `<button type="button" class="problem-summary" data-inspector-problems title="${esc(builderText("problem.goTo", undefined, words))}"><span class="problem-summary__count">${esc(problemCountText(1, words))}:</span> ${problemTextHtml(first)}</button>`
        : `<button type="button" class="problem-summary" data-inspector-problems aria-expanded="${listed ? "true" : "false"}" aria-controls="inspector-problem-list"><span class="problem-summary__count">${esc(problemCountText(problems.length, words))}</span></button>`;
  const list = listed
    ? `<ul class="problem-list" id="inspector-problem-list" data-inspector-problem-list>${problems
        .map(
          (problem) =>
            `<li><button type="button" class="problem-item" data-problem-go="${esc(problem.target)}">${problemTextHtml(problem)}</button></li>`
        )
        .join("")}</ul>`
    : "";
  return `<div class="inspector-footer">
      ${summary}
      ${list}
      <div class="inspector-footer-row">
        <span class="spacer"></span>
        ${options.dirty ? `<span class="dirty-flag" data-not-applied>${esc(builderText("problem.notApplied", undefined, words))}</span>` : ""}
        <button type="button" class="btn" data-inspector-cancel ${options.dirty ? "" : "disabled"}>${esc(builderText("common.discard", undefined, words))}</button>
        <button type="button" class="btn primary" data-inspector-save ${options.dirty && options.applyBlocked !== true ? "" : "disabled"}>${esc(builderText("common.apply", undefined, words))}</button>
        ${deleteButton}
      </div>
    </div>`;
}
