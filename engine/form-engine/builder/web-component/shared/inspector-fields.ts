/**
 * The inspector's rows: one per field kind, with the ids, problem lines and notes under a box,
 * the help under the id and saved-as rows, and a translatable row's coverage; and the Logic
 * tab's rules, whose formula box a formula row draws too.
 */
import type {
  InspectorAssetChoice,
  InspectorChoice,
  InspectorField,
  InspectorSection
} from "../../property-editor/inspector-model.js";
import {
  formatExpressionJson,
  isExpression,
  ruleRunControl,
  type RuleEditorMode,
  type RuleEditorState,
  type RuleRunControl
} from "../../property-editor/rules-model.js";
import {
  builderPlural,
  builderText,
  formatListText,
  type BuilderTextKey,
  type BuilderTextOptions
} from "../../logic/builder-texts.js";
import { walkTreeView, type NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import type { BuilderModeWays } from "../shell/builder-modes.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import type { BuilderController, TranslatableText } from "../../controller/builder-controller.js";
import type { FormTranslations, TranslationCatalog } from "../../../core/localization/translations.js";
import { textsCoverage, translationColumns, wordedTexts } from "../../languages/languages-cells.js";
import { formatFileSize, isBase64FileAttachment, isFileAttachment } from "../../../core/schema/file-upload.js";
import { holdsData, isDataScopeContainer } from "../../../core/tree/data-scope.js";
import { esc, htmlWith, chromeFieldHtml } from "./markup.js";
import { growingTextHtml } from "./growing-text.js";
import {
  largerTextKind,
  longTextKind,
  offersLarger,
  type LargerTextKind
} from "../../property-editor/long-text-model.js";
import { sideBySide, type SettingPair } from "../../property-editor/setting-pairs-model.js";
import type { RequiredRuleLine } from "../../property-editor/required-rule-model.js";

/** A DOM id for a property path: `style.font.size` becomes `prop-style-font-size`. */
export function propertyDomId(propertyPath: string): string {
  return `prop-${propertyPath.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
}

/** Which rows' help is open, asked by property path (or an about row's key): a set of them, or a rule for every one. */
export type OpenHelp = Pick<ReadonlySet<string>, "has">;

/** The controls {@link labeledRowHtml} draws, whose description is behind a "?"; the rest draw a row of their own. */
const HELP_TOGGLE_CONTROLS: ReadonlyArray<InspectorField["control"]> = [
  "text",
  "number",
  "select",
  "checkbox",
  "localized-text"
];

/** The choices of a select that say what they do, in order; none for any other control. */
function describedChoices(field: Pick<InspectorField, "control" | "choices">): InspectorChoice[] {
  return field.control === "select" ? field.choices.filter((choice) => Boolean(choice.description)) : [];
}

/**
 * Whether a setting's row has a "?": it has help of its own, or it is a select some of whose choices
 * say what they do (a setting the site manages is handed over without either).
 */
export function hasHelpToggle(field: InspectorField): boolean {
  return (
    (Boolean(field.description) || describedChoices(field).length > 0) && HELP_TOGGLE_CONTROLS.includes(field.control)
  );
}

/**
 * What a select's choices say under it: the line for the choice it displays (empty when that one
 * says nothing) and the choices listed under the setting's help, of those the select draws.
 */
interface ChoiceHelp {
  line: string;
  listed: InspectorChoice[];
}

/**
 * The choice a select displays: the one holding `current`, else, while nothing is stored, the first
 * entry that can be chosen, as a browser shows a select none of whose entries is marked. A stored
 * value no choice holds is none of them.
 */
function shownChoice(offered: readonly InspectorChoice[], current: string): InspectorChoice | undefined {
  return (
    offered.find((choice) => choice.value === current) ??
    (current === "" ? offered.find((choice) => choice.disabled !== true) : undefined)
  );
}

/** The DOM ids of what a row draws under its box for its choices: the chosen one's line, and what its "?" opens. */
function choiceIds(propertyPath: string): { line: string; opened: string } {
  const id = propertyDomId(propertyPath);
  return { line: `${id}-choice`, opened: `${id}-more` };
}

/**
 * The line under a select saying what the choice now chosen does, in the box's description; hidden,
 * and left out of the description, while the chosen choice says nothing. Choosing paints nothing,
 * so {@link followChoice} keeps it in step.
 */
function choiceLineHtml(propertyPath: string, line: string): string {
  return `<p class="property-choice" id="${choiceIds(propertyPath).line}" data-choice-line${line === "" ? " hidden" : ""}>${esc(line)}</p>`;
}

/**
 * Every choice that says what it does, under its label: drawn under the setting's help, outside the
 * paragraph the box is described by, so focusing the box does not read the whole list.
 */
function choiceListHtml(listed: readonly InspectorChoice[]): string {
  return `<dl class="property-choices" data-choice-list>${listed
    .map((choice) => `<div><dt>${esc(choice.label)}</dt><dd>${esc(choice.description ?? "")}</dd></div>`)
    .join("")}</dl>`;
}

/**
 * The line under `select` put in step with the choice it shows now: its words, whether it is shown,
 * and whether the box is described by it (first, before the help). A select with no such line is left alone.
 */
export function followChoice(select: HTMLSelectElement): void {
  const line = select.closest(".property-row")?.querySelector<HTMLElement>(":scope > [data-choice-line]");
  if (!line) {
    return;
  }
  const says = select.selectedOptions[0]?.dataset.says ?? "";
  if (line.textContent !== says) {
    line.textContent = says;
  }
  line.hidden = says === "";
  describeFirst(select, line.id, says !== "");
}

/** `name` set on `element` to `value`, or taken off it when there is none. */
export function setOrRemove(element: Element, name: string, value: string | undefined): void {
  if (value) {
    element.setAttribute(name, value);
  } else {
    element.removeAttribute(name);
  }
}

/** `box` described by `id` first while `shown`, and not by it otherwise; the rest of its description kept, in order. */
function describeFirst(box: Element, id: string, shown: boolean): void {
  const ids = (box.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((entry) => entry !== "" && entry !== id);
  if (shown) {
    ids.unshift(id);
  }
  setOrRemove(box, "aria-describedby", ids.join(" "));
}

/**
 * Every property select under `root` put back to the choice it was painted with, its line with it. A
 * choice is a live write that paints nothing, and a paint whose markup is the markup already on the
 * page writes nothing, so after a discard the select would otherwise keep showing what was chosen.
 */
export function syncChoicesToPainted(root: ParentNode): void {
  for (const select of root.querySelectorAll<HTMLSelectElement>("select[data-prop]")) {
    const options = [...select.options];
    const painted =
      options.filter((option) => option.defaultSelected).at(-1) ?? options.find((option) => !option.disabled);
    if (painted && !painted.selected) {
      painted.selected = true;
    }
    followChoice(select);
  }
}

/** The property path of Required, the box a "Required when" rule's line is drawn under. */
const REQUIRED_PATH = "required";

/** The DOM id of the words of the line under Required, which the box is described by. */
const REQUIRED_RULE_ID = `${propertyDomId(REQUIRED_PATH)}-rule`;

/**
 * What the line under Required says (see {@link RequiredRuleLine}): the rule in the Logic
 * workspace's sentence, the fields it names set apart as that workspace sets them, else "Has a
 * rule"; and with the tick on as well, that the field is always required.
 */
function requiredRuleSaysHtml(line: RequiredRuleLine, words: BuilderTextOptions | undefined): string {
  const rule = line.sentence
    ? line.sentence
        .map((token) => (token.kind === "field" ? `<strong>${esc(token.text)}</strong>` : esc(token.text)))
        .join("")
    : esc(builderText("inspector.requiredRule.hasRule", undefined, words));
  return line.ticked
    ? `${rule} <span class="required-rule-ticked">${esc(builderText("inspector.requiredRule.ticked", undefined, words))}</span>`
    : rule;
}

/**
 * The line under Required where the panel offers a "Required when" rule: its words, then Edit, which
 * opens the rule where it is edited. Drawn hidden, and left out of the box's description, while
 * there is no rule, so {@link followRequiredRule} can bring it in place.
 */
function requiredRuleHtml(view: RequiredRuleView, label: string, words: BuilderTextOptions | undefined): string {
  const line = view.line;
  return `<div class="required-rule" data-required-rule${line ? "" : " hidden"}><p class="required-rule-says" id="${REQUIRED_RULE_ID}" data-required-rule-says>${
    line ? requiredRuleSaysHtml(line, words) : ""
  }</p><button type="button" class="btn small" data-required-rule-edit aria-label="${esc(
    builderText("inspector.requiredRule.editOf", { label }, words)
  )}">${esc(builderText("inspector.requiredRule.edit", undefined, words))}</button></div>`;
}

/**
 * The line under Required put in step with `line` in place, without a paint: its words, whether it
 * is shown, and whether the box is described by it (first). The Edit button is kept, so focus on it
 * stays. Answers whether anything changed: the panel's markup then no longer says what is shown.
 */
export function followRequiredRule(
  root: ParentNode,
  line: RequiredRuleLine | undefined,
  words: BuilderTextOptions | undefined
): boolean {
  let changed = false;
  for (const shown of root.querySelectorAll<HTMLElement>("[data-required-rule]")) {
    const says = shown.querySelector<HTMLElement>("[data-required-rule-says]");
    // Compared as the page writes it back: the markup's escapes are not the serializer's.
    const fresh = shown.ownerDocument.createElement("template");
    fresh.innerHTML = line ? requiredRuleSaysHtml(line, words) : "";
    if (says && says.innerHTML !== fresh.innerHTML) {
      says.innerHTML = fresh.innerHTML;
      changed = true;
    }
    if (shown.hidden !== !line) {
      shown.hidden = !line;
      changed = true;
    }
    const box = shown.closest(".property-row")?.querySelector<HTMLInputElement>(`input[data-prop="${REQUIRED_PATH}"]`);
    if (box) {
      describeFirst(box, REQUIRED_RULE_ID, Boolean(line));
    }
  }
  return changed;
}

/**
 * A labelled row for a plain control (text, number, select, checkbox, the default box of a
 * localized text). Without a description it is the label-wrapped row the panel has always
 * drawn. With one, the label gains a "?" toggle and the description sits under the control,
 * hidden until asked for (hover reads it as a tooltip). The toggle is a button, and a button
 * cannot live inside a `<label>` (it is labelable itself and would steal the association), so
 * that variant is a `<div>` with an explicit `for` / `id` pair. The label text stays inside
 * `<strong>` and the toggle outside it: the property filter matches rows on that element's
 * text. `openHelp` says which paths' descriptions are open. `notes` are
 * the tree owner's advisory notes about the box, drawn under it and read with it,
 * without marking it invalid. `after` is what is drawn straight under the box (its Open larger
 * button, or the line under Required); being a control of its own it takes the `<div>` variant too,
 * and `afterId`, when given, is the part of it the box is described by first. `choices` is what a select's
 * choices say (see {@link ChoiceHelp}): the line under the box, which the box is described by first,
 * and the choices listed under the help paragraph. A row with such choices has a "?" whether or not
 * it has help of its own, and its "?" then opens the paragraph and the list together.
 */
function labeledRowHtml(
  field: InspectorField,
  openHelp: OpenHelp,
  control: (extraAttrs: string) => string,
  problem?: string,
  notes: readonly InspectorNoteView[] = [],
  words?: BuilderTextOptions,
  after = "",
  choices?: ChoiceHelp,
  afterId?: string
): string {
  if (!field.description && !choices && problem === undefined && notes.length === 0 && after === "") {
    return `<label class="property-row"><strong>${esc(field.label)}</strong>
    ${control("")}</label>`;
  }
  const id = propertyDomId(field.propertyPath);
  const helpId = `${id}-help`;
  const errorId = problemDomId(field.propertyPath);
  const open = openHelp.has(field.propertyPath);
  const noteIds = notes.map((_, index) => noteDomId(field.propertyPath, index));
  const choiceId = choiceIds(field.propertyPath);
  const describedBy = [
    afterId,
    choices && choices.line !== "" ? choiceId.line : undefined,
    field.description ? helpId : undefined,
    problem !== undefined ? errorId : undefined,
    ...noteIds
  ]
    .filter(Boolean)
    .join(" ");
  const helped = Boolean(field.description) || choices !== undefined;
  // What the "?" opens: the help paragraph alone, or the paragraph and the choices' list in one block.
  const opened = choices ? choiceId.opened : helpId;
  const help = helped
    ? helpToggleHtml(field.propertyPath, field.label, opened, open, field.description || undefined, words)
    : "";
  const paragraph = (hidden: boolean): string =>
    field.description
      ? `<p class="property-help" id="${helpId}"${hidden ? " hidden" : ""}>${esc(field.description)}</p>`
      : "";
  const below = choices
    ? `${choiceLineHtml(field.propertyPath, choices.line)}${after}<div class="property-help-more" id="${opened}"${open ? "" : " hidden"}>${paragraph(false)}${choiceListHtml(choices.listed)}</div>`
    : `${after}${paragraph(!open)}`;
  return `<div class="property-row${helped ? " property-row--help" : ""}">
    <span class="property-label"><label for="${id}"><strong>${esc(field.label)}</strong></label>
      ${help}</span>
    ${control(` id="${id}"${describedBy ? ` aria-describedby="${describedBy}"` : ""}${problem !== undefined ? ' aria-invalid="true"' : ""}`)}
    ${below}
    ${problem !== undefined ? fieldErrorHtml(field.propertyPath, problem) : ""}
    ${fieldNotesHtml(field.propertyPath, notes)}
  </div>`;
}

/**
 * The "?" beside a setting's name: remembered open under `key`, opening `controls`, named for the
 * setting's `label`, its `title` the help a hover reads.
 */
function helpToggleHtml(
  key: string,
  label: string,
  controls: string,
  open: boolean,
  title: string | undefined,
  words: BuilderTextOptions | undefined
): string {
  return `<button type="button" class="property-help-toggle" data-help-toggle="${esc(key)}"
        aria-expanded="${open ? "true" : "false"}" aria-controls="${controls}"
        aria-label="${esc(builderText("inspector.helpOf", { label }, words))}"${title !== undefined ? ` title="${esc(title)}"` : ""}>?</button>`;
}

/**
 * The "?" and its note for one of the panel's own rows, the ID and Saved as, drawn as
 * {@link labeledRowHtml} draws a described property's. `key` is what the panel remembers the
 * note open under, beside the property paths.
 */
export function identityHelpHtml(
  key: "id" | "savedAs",
  label: string,
  text: string,
  openHelp: OpenHelp,
  words?: BuilderTextOptions
): { id: string; toggle: string; text: string } {
  const id = `${propertyDomId(key)}-help`;
  const open = openHelp.has(key);
  return {
    id,
    toggle: helpToggleHtml(key, label, id, open, text, words),
    text: `<p class="property-help" id="${id}"${open ? "" : " hidden"}>${esc(text)}</p>`
  };
}

/**
 * What the ID's "?" says. An id names its component across the whole tree, so no two share
 * one, whatever containers they sit in. On the form's own tree it also says how the id relates
 * to where the component's data is stored, which the Saved as line shows when the two differ
 *. A PDF layout's components store nothing: they show the form's answers.
 */
export function idHelpText(
  node: ComponentNode,
  place: { isRoot: boolean; formTree: boolean },
  words?: BuilderTextOptions
): string {
  if (!place.formTree) {
    return builderText(place.isRoot ? "idHelp.layoutRoot" : "idHelp.layout", undefined, words);
  }
  if (place.isRoot) {
    return builderText("idHelp.formRoot", undefined, words);
  }
  const name = builderText("idHelp.name", undefined, words);
  let rest: BuilderTextKey;
  if (node.collection !== undefined) {
    rest = "idHelp.collection";
  } else if (isDataScopeContainer(node)) {
    rest = "idHelp.scope";
  } else if (holdsData(node)) {
    rest = "idHelp.data";
  } else {
    rest = "idHelp.none";
  }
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
  const entry = path.includes("[]")
    ? builderText("savedAsHelp.entry", { example: path.replace("[]", "[0]") }, words)
    : "";
  const sentences = isDataScopeContainer(node)
    ? [builderText("savedAsHelp.container", undefined, words), made, entry]
    : [
        builderText("savedAsHelp.answer", undefined, words),
        made,
        entry,
        builderText("savedAsHelp.tail", undefined, words)
      ];
  return sentences.filter((sentence) => sentence !== "").join(" ");
}

/** The DOM id of the message a problem at `target` draws under its box (`"id"`, a property path, `rules:<key>`). */
export function problemDomId(target: string): string {
  return `problem-${target.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
}

/** A problem's message as its box draws it: the box names it through `aria-describedby`. */
export function fieldErrorHtml(target: string, message: string): string {
  return `<p class="field-error" id="${problemDomId(target)}" data-problem="${esc(target)}">${esc(message)}</p>`;
}

/**
 * An advisory note as the panel draws it (`BuilderNote`): under the box it is about,
 * or above the sections. Never a problem: it is not listed by the footer and holds nothing back.
 */
export interface InspectorNoteView {
  message: string;
  /** How it is drawn: `info` is the quiet look of advice (a clash of two settings). Default `warning`. */
  severity?: "error" | "warning" | "info" | undefined;
}

/** The DOM id of the `index`th note under the box at `target`. */
function noteDomId(target: string, index: number): string {
  return `note-${target.replace(/[^a-zA-Z0-9_-]+/g, "-")}-${index}`;
}

/** The notes under the box at `target`, each named by the box's `aria-describedby`. */
export function fieldNotesHtml(target: string, notes: readonly InspectorNoteView[]): string {
  return notes
    .map(
      (note, index) =>
        `<p class="field-note" id="${noteDomId(target, index)}" data-note="${esc(target)}" data-severity="${note.severity ?? "warning"}">${esc(note.message)}</p>`
    )
    .join("");
}

/**
 * "Open larger", under the end corner of a text's box, when the panel asks for it
 * (`FieldRenderContext.openLarger`) and the setting is one it is offered on. It is in the markup
 * hidden while the text fits, as typing paints nothing: {@link followTextLength} shows and hides it.
 */
function openLargerHtml(field: InspectorField, text: string, context: FieldRenderContext): string {
  const kind = context.openLarger === true ? largerTextKind(field.propertyPath, field.control) : undefined;
  if (kind === undefined) {
    return "";
  }
  const name = builderText("inspector.openLargerOf", { label: field.label }, context.words);
  return `<button type="button" class="btn small open-larger" data-open-larger="${esc(field.propertyPath)}" data-open-larger-kind="${kind}"
      aria-haspopup="dialog" aria-label="${esc(name)}"${offersLarger(kind, text.length) ? "" : " hidden"}>${esc(builderText("inspector.openLarger", undefined, context.words))}</button>
    `;
}

/** The Open larger button under `box`, if it has one, shown or hidden by the text the box now holds. */
export function followTextLength(box: HTMLInputElement | HTMLTextAreaElement): void {
  const button = box.closest(".property-row")?.querySelector<HTMLElement>("[data-open-larger]");
  if (button) {
    button.hidden = !offersLarger(button.dataset.openLargerKind as LargerTextKind, box.value.length);
  }
}

/**
 * A `localized-text` field is a translatable string: one plain box for the
 * default-language text. Its translations are the Languages workspace's, reached from the
 * pointer line under the component's texts (see {@link translationPointerHtml}). A text written
 * in sentences (`long-text-model.ts`) is a box that grows with it (see {@link growingTextHtml}).
 */
function localizedTextFieldHtml(field: InspectorField, context: FieldRenderContext): string {
  const text = typeof field.value === "string" ? field.value : "";
  const attrs = `data-prop="${esc(field.propertyPath)}" data-control="localized-text"`;
  const long = longTextKind(field.propertyPath);
  return labeledRowHtml(
    field,
    context.openHelp,
    (extra) =>
      long !== undefined
        ? growingTextHtml(long, `${attrs}${extra}`, text)
        : `<input ${attrs}${extra} type="text" value="${esc(text)}" />`,
    context.problems.get(field.propertyPath),
    context.notes.get(field.propertyPath),
    context.words,
    openLargerHtml(field, text, context)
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
export function translationCoverageOf(
  controller: CoverageSource,
  pick: (text: TranslatableText) => boolean
): TranslationCoverageEntry[] {
  return translationCoverageReader(controller)(pick);
}

/** What {@link translationCoverageOf} reads from the controller. */
type CoverageSource = Pick<
  BuilderController,
  "localization" | "translatableTexts" | "translations" | "translationCatalog"
>;

/**
 * {@link translationCoverageOf} for several picks over one read of the form: the Header & footer
 * panel asks once per part, and the texts are read once for all of them (and not at all for a
 * form of one language). The rules are the Languages model's own leaf (`languages-cells.ts`:
 * the same texts listed, the same cell status), so the pointer and the Texts grid cannot
 * disagree, and the model's chunk stays lazy.
 */
export function translationCoverageReader(
  controller: CoverageSource
): (pick: (text: TranslatableText) => boolean) => TranslationCoverageEntry[] {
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

/** The words of the pointer line: the languages that have everything, then each that lacks some with how many. */
export function translationPointerText(
  coverage: readonly TranslationCoverageEntry[],
  words?: BuilderTextOptions
): string {
  const complete = coverage.filter((entry) => entry.missing === 0).map((entry) => entry.label);
  const lacking = coverage.filter((entry) => entry.missing > 0);
  return [
    ...(complete.length > 0 ? [builderText("inspector.pointer.done", { languages: complete.join(" · ") }, words)] : []),
    ...lacking.map((entry) =>
      builderText("inspector.pointer.missing", { language: entry.label, count: entry.missing }, words)
    )
  ].join(" · ");
}

/**
 * The one line under a component's texts when the form declares more than one language
 *: the languages that have everything, then each that lacks some with how
 * many, and (`offerOpen`, when the shell has the workspace) the way to the Languages workspace
 * filtered to this component (or, with `target`, to a header or footer part: the button names it
 * for the Header & footer panel's goto). Nothing is drawn for a single-language form, or when
 * the component shows no text (`coverage` empty).
 */
export function translationPointerHtml(
  coverage: readonly TranslationCoverageEntry[],
  words?: BuilderTextOptions,
  offerOpen = true,
  target?: { id: string; label: string }
): string {
  if (coverage.length === 0) {
    return "";
  }
  return `<div class="translation-pointer" data-translation-pointer>
    <span class="translation-pointer-text" data-translation-coverage>${esc(translationPointerText(coverage, words))}</span>
    ${
      offerOpen
        ? `<button type="button" class="btn" data-open-in-languages${target ? `="${esc(target.id)}" aria-label="${esc(builderText("inspector.pointer.openPart", { part: target.label }, words))}"` : ""}>${esc(builderText("inspector.pointer.open", undefined, words))}</button>`
        : ""
    }</div>`;
}

/** Per-render context threaded to every field, so a field can reach panel-level state. */
export interface FieldRenderContext {
  /** Property paths whose "?" description the author expanded; see {@link labeledRowHtml}. */
  openHelp: OpenHelp;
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
  /** Whether the caller has the larger text editor, so a long text's row offers it ("Open larger"). */
  openLarger?: boolean | undefined;
  /**
   * The value maps shown whole, by property path, for a caller that keeps them: a long one not
   * among them shows its first rows and "Show all". Absent: every value map is shown whole.
   */
  openValueMaps?: ReadonlySet<string> | undefined;
  /** The line under Required, where the panel offers a "Required when" rule; see {@link RequiredRuleView}. */
  requiredRule?: RequiredRuleView | undefined;
  /** The builder's words (locale and catalog); English when absent. */
  words?: BuilderTextOptions | undefined;
}

/**
 * The line under Required while a "Required when" rule is on (`required-rule-model.ts`); `line`
 * absent while there is none, the line then drawn hidden so it can come in place.
 */
export interface RequiredRuleView {
  line: RequiredRuleLine | undefined;
}

/**
 * The rows of one inspector section as the properties panel draws them, for a surface that
 * shows a component's fields outside the inspector (the Print workspace's "On paper" card): the
 * same markup, `data-prop` attributes and problem lines. `problems` is `BuilderController.problemsOf`
 * for the component, by box. The caller listens for the boxes' `input`/`change` events and writes
 * through the controller. No row offers the larger text editor there: it writes a draft, which such a
 * surface has none of.
 */
export function inspectorSectionRowsHtml(
  section: Pick<InspectorSection, "fields">,
  options: {
    problems?: ReadonlyArray<{ target: string; message: string }>;
    words?: BuilderTextOptions | undefined;
    openHelp?: OpenHelp;
  } = {}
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
  return sideBySide(section.fields, (field) => field)
    .map((run) =>
      "pair" in run
        ? settingPairHtml(run.pair, [
            inspectorFieldHtml(run.items[0], context),
            inspectorFieldHtml(run.items[1], context)
          ])
        : inspectorFieldHtml(run.items[0], context)
    )
    .join("\n");
}

/**
 * Two settings that go together (`setting-pairs-model.ts`), each its own row with its label, "?", help
 * and problem under its own box, side by side where the row has room for two usable boxes (the pair's
 * `fit`) and one under the other where it has not. In the markup the first comes first, so Tab and a
 * screen reader take them in that order either way.
 */
export function settingPairHtml(pair: SettingPair, rows: readonly [string, string]): string {
  return `<div class="property-pair" data-setting-pair="${esc(pair.start)}" data-pair-fit="${pair.fit}">${rows[0]}${rows[1]}</div>`;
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
  let text = "";
  if (draft !== undefined) {
    text = draft;
  } else if (isExpression(field.value)) {
    text = formatExpressionJson(field.value);
  } else if (typeof field.value === "string") {
    text = field.value;
  }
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

/** How many names a line shows before it counts the rest. */
const SUMMARY_NAMES = 2;

/**
 * Some names as a line that has room for few of them, for a folded section's heading and a list's
 * row: the first two, how many more there are, and every name as a list, which is what a screen
 * reader is given. `total` is how many things there are, where some have no name to show.
 */
export function summaryNames(
  names: readonly string[],
  words: BuilderTextOptions | undefined,
  total = names.length
): { shown: string; more: string | undefined; read: string } {
  const shown = names.slice(0, SUMMARY_NAMES);
  return {
    shown: shown.join(builderText("common.sep", undefined, words)),
    more:
      total > shown.length
        ? builderText("inspector.sectionSummary.more", { count: total - shown.length }, words)
        : undefined,
    read: formatListText([...names], { ...words, type: "conjunction" })
  };
}

/**
 * What a list's row says: how many things the list holds (`count`, in words), then their names,
 * "3 options: Alberta, British Columbia, +1". One line, whose end gives way to an ellipsis while the
 * "+1" stays; a screen reader reads every name in its place, from text kept off screen.
 */
function listSummaryHtml(
  attribute: "data-options-count" | "data-messages-count",
  count: string,
  names: readonly string[],
  total: number,
  words: BuilderTextOptions | undefined
): string {
  if (names.length === 0) {
    return `<span ${attribute}>${esc(count)}</span>`;
  }
  const { shown, more, read } = summaryNames(names, words, total);
  const line = builderText("inspector.countNamed", { count, names: shown }, words);
  const sep = more !== undefined ? builderText("common.sep", undefined, words).trimEnd() : "";
  return `<span class="list-summary" ${attribute}><span class="list-summary-line" aria-hidden="true"><span class="list-summary-names">${esc(
    `${line}${sep}`
  )}</span>${more !== undefined ? ` <span class="list-summary-more">${esc(more)}</span>` : ""}</span><span class="list-summary-full">${esc(
    builderText("inspector.countNamed", { count, names: read }, words)
  )}</span></span>`;
}

/**
 * The inline-options row: how many options the draft holds and the first of them by name (an
 * option without a label by its value), and the button that opens the options editor (see
 * {@link optionsEditorHtml}). A named data source is noted, because it takes precedence over the
 * inline list and an author editing options that never show would otherwise be left guessing why.
 */
function optionsFieldHtml(field: InspectorField, words?: BuilderTextOptions): string {
  const editor = field.optionsEditor;
  const count = editor?.options.length ?? 0;
  if (editor?.sourceId) {
    // A named source wins outright, so the inline list is dead data while one is
    // set: nothing renders it, and a failing source never falls back to it. The editor is
    // not offered — a control with no effect is one an author learns to distrust — but the
    // saved list is kept and named, so clearing the source brings it straight back.
    const note =
      count === 0
        ? builderText("inspector.sourceNote", undefined, words)
        : builderPlural("inspector.sourceNoteKept", count, undefined, words);
    return `<div class="property-row options-row"><strong>${esc(field.label)}</strong>
    <span class="options-summary" data-options-source="${esc(editor.sourceId)}"><span data-options-count>${htmlWith((slots) => builderText("inspector.fromSource", slots, words), { source: `<code>${esc(editor.sourceId)}</code>` })}</span></span></div>
    <p class="options-note">${esc(note)}</p>`;
  }
  const summary =
    count === 0
      ? builderText("inspector.optionsCount.none", undefined, words)
      : builderPlural("inspector.optionsCount", count, undefined, words);
  const names = (editor?.options ?? []).flatMap((option) => option.label.trim() || option.value.trim() || []);
  return `<div class="property-row options-row"><strong>${esc(field.label)}</strong>
    <span class="options-summary">${listSummaryHtml("data-options-count", summary, names, count, words)}
      <button type="button" class="btn" data-options-edit="${esc(field.propertyPath)}">${esc(builderText("inspector.editOptions", undefined, words))}</button></span></div>`;
}

/**
 * The validation-messages row: how many codes the draft words and the first of them, as that
 * editor lists them, and the button that opens the same table editor the options use (see
 * {@link optionsEditorHtml}).
 */
function messagesFieldHtml(field: InspectorField, words?: BuilderTextOptions): string {
  const codes = (field.messagesEditor?.entries ?? []).map((entry) => entry.code);
  const count = codes.length;
  const summary =
    count === 0
      ? builderText("inspector.messagesCount.none", undefined, words)
      : builderPlural("inspector.messagesCount", count, undefined, words);
  return `<div class="property-row options-row"><strong>${esc(field.label)}</strong>
    <span class="options-summary">${listSummaryHtml("data-messages-count", summary, codes, count, words)}
      <button type="button" class="btn" data-messages-edit="${esc(field.propertyPath)}">${esc(builderText("inspector.editMessages", undefined, words))}</button></span></div>${
        field.description ? `<p class="options-note">${esc(field.description)}</p>` : ""
      }`;
}

/** The ready-made value an envelope is, if it is one: the same storage and reference. */
export function assetChoiceOf(
  value: unknown,
  choices: readonly InspectorAssetChoice[]
): InspectorAssetChoice | undefined {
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
  let summary: string;
  if (chosen) {
    summary = `${chosen.label}${chosen.group ? ` · ${chosen.group.toLowerCase()}` : ""}`;
  } else if (isBase64FileAttachment(value)) {
    summary = builderText("inspector.file.inline", { name: value.name, size: formatFileSize(value.size) }, words);
  } else if (isFileAttachment(value)) {
    summary = builderText("inspector.file.host", { name: value.name, storage: value.storage }, words);
  } else {
    summary = builderText("inspector.file.none", undefined, words);
  }
  const attrs = `data-prop="${esc(field.propertyPath)}" data-control="file"`;
  const accept = field.accept ? ` accept="${esc(field.accept)}"` : "";
  const error = context.fileErrors.get(field.propertyPath);
  let control: string;
  if (choices.length > 0) {
    const groups = new Map<string | undefined, InspectorAssetChoice[]>();
    for (const choice of choices) {
      groups.set(choice.group, [...(groups.get(choice.group) ?? []), choice]);
    }
    let selected: string;
    if (chosen) {
      selected = chosen.id;
    } else if (isFileAttachment(value)) {
      selected = FILE_CHOICE_CUSTOM;
    } else {
      selected = FILE_CHOICE_NONE;
    }
    const option = (id: string, label: string, extra = ""): string =>
      `<option value="${esc(id)}"${id === selected ? " selected" : ""}${extra}>${esc(label)}</option>`;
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

/** How many rows of a value map are shown until the author asks for them all. */
const VALUE_MAP_ROWS = 6;

/**
 * Under the first rows of a long value map: how many of all its rows have a value set, so one
 * further down is no surprise, and the button that shows the rest in place.
 */
function valueMapRestHtml(field: InspectorField, id: string, words: BuilderTextOptions | undefined): string {
  const rows = field.valueMap!.rows;
  const mapped = rows.filter((row) => row.target !== "").length;
  return `<span class="options-summary"><span id="${id}-mapped" data-value-map-mapped>${esc(
    builderText("inspector.valueMap.mapped", { count: mapped, total: rows.length }, words)
  )}</span>
      <button type="button" class="btn" data-value-map-all="${esc(field.propertyPath)}" aria-describedby="${id}-mapped">${esc(
        builderText("inspector.valueMap.showAll", { count: rows.length }, words)
      )}</button></span>`;
}

/**
 * The value-map row: a select per answer, set to "Same value" until the author picks
 * what is written to the PDF for it, and a button that pairs the answers with the targets by
 * order. Of a long list the first rows are drawn, until the author shows it whole (see
 * {@link FieldRenderContext.openValueMaps}). A stored target the list lacks (a layout written for
 * another PDF) keeps its own option, marked, rather than vanish and be rewritten by the next edit.
 * The panel writes the whole object.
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
  const describedBy = [
    field.description ? `${id}-help` : undefined,
    problem !== undefined ? problemDomId(field.propertyPath) : undefined,
    ...noteIds
  ]
    .filter(Boolean)
    .join(" ");
  const folded = map.rows.length > VALUE_MAP_ROWS && context.openValueMaps?.has(field.propertyPath) === false;
  const rows = (folded ? map.rows.slice(0, VALUE_MAP_ROWS) : map.rows)
    .map((row, index) => {
      const known = row.target === "" || map.targets.some((target) => target.value === row.target);
      const options = [
        `<option value=""${row.target === "" ? " selected" : ""}>${esc(map.sameLabel)}</option>`,
        ...(known ? [] : [`<option value="${esc(row.target)}" selected>${esc(row.target)}</option>`]),
        ...map.targets.map(
          (target) =>
            `<option value="${esc(target.value)}"${target.value === row.target ? " selected" : ""}>${esc(target.label)}</option>`
        )
      ].join("");
      const shown =
        row.label !== row.value ? `${esc(row.label)} <code>${esc(row.value)}</code>` : `<code>${esc(row.value)}</code>`;
      return `<li><label for="${id}-${index}">${shown}</label><select id="${id}-${index}" data-value-map-row="${esc(row.value)}" data-value-map-prop="${esc(field.propertyPath)}">${options}</select></li>`;
    })
    .join("");
  return `<div class="property-row options-row value-map" role="group" aria-labelledby="${id}-label"${describedBy ? ` aria-describedby="${describedBy}"` : ""} data-value-map="${esc(field.propertyPath)}">
    <strong id="${id}-label">${esc(field.label)}</strong>
    ${field.description ? `<p class="options-note" id="${id}-help">${esc(field.description)}</p>` : ""}
    <ul class="value-map-rows">${rows}</ul>
    ${folded ? valueMapRestHtml(field, id, context.words) : ""}
    <span class="options-summary">${
      map.rows.length > 0
        ? `<button type="button" class="btn" data-value-map-order="${esc(field.propertyPath)}"${map.byOrderHint ? ` title="${esc(map.byOrderHint)}"` : ""}>${esc(map.byOrderLabel)}</button>`
        : ""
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

export function inspectorFieldHtml(field: InspectorField, context: FieldRenderContext): string {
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
    // Required, where a "Required when" rule is offered: the rule's line under the tick.
    const rule = field.propertyPath === REQUIRED_PATH ? context.requiredRule : undefined;
    return labeledRowHtml(
      field,
      context.openHelp,
      (extra) => `<input ${attrs}${extra} type="checkbox" ${field.value === true ? "checked" : ""} />`,
      problem,
      notes,
      context.words,
      rule ? requiredRuleHtml(rule, field.label, context.words) : "",
      undefined,
      rule?.line ? REQUIRED_RULE_ID : undefined
    );
  }
  if (field.control === "select") {
    const current = field.value === undefined ? "" : String(field.value);
    // An unrecognized stored value (e.g. authored by a newer builder) would otherwise vanish
    // from the picker and be silently rewritten on the next edit — keep it as an option.
    const hidden = context.hiddenChoices?.get(field.propertyPath);
    const offered = hidden === undefined ? field.choices : field.choices.filter((choice) => choice.value !== hidden);
    const known = offered.some((choice) => choice.value === current);
    const options = (
      [
        ...(current !== "" && !known
          ? [{ value: current, label: builderText("inspector.unknownChoice", { value: current }, context.words) }]
          : []),
        ...offered
      ] as InspectorChoice[]
    )
      .map(
        (choice) =>
          `<option value="${esc(choice.value)}"${choice.value === current ? " selected" : ""}${choice.disabled === true ? " disabled" : ""}${
            choice.description ? ` data-says="${esc(choice.description)}"` : ""
          }>${esc(choice.label)}</option>`
      )
      .join("");
    // What the choices say, of those drawn: a choice a left-out feature owns says nothing here either.
    const listed = describedChoices({ control: "select", choices: offered });
    const choices: ChoiceHelp | undefined =
      listed.length > 0 ? { line: shownChoice(offered, current)?.description ?? "", listed } : undefined;
    return labeledRowHtml(
      field,
      context.openHelp,
      (extra) => `<select ${attrs}${extra}>${options}</select>`,
      problem,
      notes,
      context.words,
      "",
      choices
    );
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
  const listId =
    field.suggestions && field.suggestions.length > 0 ? `${propertyDomId(field.propertyPath)}-list` : undefined;
  const list = listId !== undefined ? ` list="${listId}"` : "";
  const datalist =
    listId !== undefined
      ? `<datalist id="${listId}">${field.suggestions!.map((choice) => `<option value="${esc(choice.value)}">${esc(choice.label)}</option>`).join("")}</datalist>`
      : "";
  const text = field.value === undefined ? "" : String(field.value);
  const row = labeledRowHtml(
    field,
    context.openHelp,
    (extra) =>
      `<input ${attrs}${extra} type="${type}"${bounds}${placeholder}${list} value="${esc(text)}" />${datalist}`,
    problem,
    notes,
    context.words,
    openLargerHtml(field, text, context)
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
  if (run === "browser") {
    return "run.browser";
  }
  if (run === "server") {
    return "run.server";
  }
  if (run === "server-secret") {
    return "run.secret";
  }
  return "run.both";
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
    .map((token) => {
      if (token.kind === "field") {
        return `<span class="ref-chip">${esc(token.text)}</span>`;
      }
      if (token.kind === "value") {
        return `<span class="ref-chip val">${esc(token.text)}</span>`;
      }
      return `<span>${esc(token.text)}</span>`;
    })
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
export function ruleBoxDescription(
  key: string,
  options: Pick<RuleHtmlOptions, "error" | "notes">
): { invalid: boolean; describedBy: string | undefined } {
  // The notes under the rule are named by its box, as a property box names its own
  // (`labeledRowHtml`): a screen reader moving by Tab hears them with the formula. A box
  // that does not parse names its problem instead.
  const noteIds = options.error ? [] : (options.notes ?? []).map((_, index) => noteDomId(`rules:${key}`, index));
  const described = options.error ? problemDomId(`rules:${key}`) : noteIds.join(" ");
  return {
    invalid: options.error !== undefined && options.error !== "",
    describedBy: described === "" ? undefined : described
  };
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
          .map(
            (example) =>
              `<button type="button" class="try-chip" data-rule="${esc(key)}" data-rule-try="${esc(example)}">${esc(example)}</button>`
          )
          .join("")}</div>`
      : "";
  const warnings = (state.warnings ?? [])
    .map((warning) => `<p class="rule-warning" data-rule-warning="${esc(key)}">${esc(warning)}</p>`)
    .join("");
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
export function ruleFormulaBoxHtml(
  state: RuleView,
  options: Pick<RuleHtmlOptions, "error" | "notes" | "words">,
  label: string
): string {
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

/** The link under a step's way (`data-rule-way`): its index, or `new` for New rule. */
function wayLinkHtml(way: string, label: string): string {
  return `<p class="rule-links"><button type="button" class="link-btn" data-rule-way="${way}">${esc(label)}</button></p>`;
}

/**
 * One of a step's Go to rules, the `index`th of `ways`, as {@link ruleHtml} draws a rule: its
 * words, "Reads as" and Open in Logic.
 */
export function wayRowHtml(ways: BuilderModeWays, index: number, words: BuilderTextOptions | undefined): string {
  const row = ways.rows[index];
  if (!row) {
    return "";
  }
  return `<details class="rule" data-rule-section="way:${index}" open>
      <summary>${esc(row.title)}</summary>
      <div class="rule-body">${row.reads ? `<p class="rule-reads"><span class="rule-reads-label">${esc(builderText("editor.readsAs", undefined, words))}</span><span>${esc(row.reads)}</span></p>` : ""}${
        row.open ? wayLinkHtml(String(index), builderText("rules.openInLogic", undefined, words)) : ""
      }</div>
    </details>`;
}

/**
 * One rule of the Logic tab on its own, as the tab draws it: open while the author has it open
 * or it is on, with its problem, notes, Open in Logic and the editor's failed-load line as
 * `options` say for the tab.
 */
export function ruleRowHtml(state: RuleView, options: RulesTabOptions): string {
  return ruleHtml(state, {
    open: options.openRules.has(state.key) || state.mode !== "off",
    error: options.errors.get(state.key) ?? state.problem,
    notes: options.notes?.get(state.key),
    openInLogic: options.openInLogic === true,
    editorFailed: options.editorFailed === true,
    words: options.words
  });
}

/**
 * The Logic tab around its rows (each a {@link ruleRowHtml}, or a step's {@link wayRowHtml}):
 * the line at the top, the rows, and for a step's ways New rule last. The tab holds every rule
 * the engine evaluates, each off or written as a formula; a step's Go to rules in their place.
 * See `property-editor/rules-model.ts` for what the box holds and what the draft gets.
 */
export function rulesTabFrameHtml(options: RulesTabOptions, rows: readonly string[]): string {
  if (options.ways) {
    return `<p class="rules-note">${esc(options.ways.note)}</p>${rows.join("")}${
      options.ways.newRule ? wayLinkHtml("new", options.ways.newRule.label) : ""
    }`;
  }
  const note =
    options.note !== undefined
      ? esc(options.note)
      : htmlWith((slots) => builderText("rules.note", slots, options.words), {
          row: "<code>row.</code>",
          host: "<code>host.</code>",
          // The English names no `ancestor.`; a host's own wording of the line may.
          ancestor: "<code>ancestor.</code>"
        });
  return `<p class="rules-note">${note}</p>
    ${rows.join("")}`;
}

/** Selectable ids for a rule's field box: every component on the form except the one edited. */
export function ruleFieldOptions(view: NestedTreeNodeView, excludeId: string | undefined): InspectorChoice[] {
  const out: InspectorChoice[] = [];
  walkTreeView(view, (node) => {
    if (node.id !== excludeId && node.depth > 0) {
      out.push({ value: node.id, label: `${node.label} (${node.type})` });
    }
  });
  return out;
}
