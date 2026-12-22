/**
 * The markup of the inspector's dialogs: the options and messages editor and the larger text
 * editor, drawn in the same frame. Part of their lazy chunk (panels/inspector-dialogs.ts), so their
 * words are that chunk's table; the views they draw are described in markup.ts, where the panel
 * that keeps them reads them.
 */
import { isCodeText } from "../../property-editor/long-text-model.js";
import type { BuilderTextOptions } from "../../logic/builder-texts.js";
import { builderText } from "../panels/inspector-dialogs-texts-en.js";
import {
  esc,
  htmlWith,
  type OptionsEditorKind,
  type OptionsEditorRow,
  type OptionsEditorSuggestion,
  type OptionsEditorSuggestionGroup,
  type OptionsEditorView,
  type TextEditorView
} from "./markup.js";

/** Whether a row carries any text at all. */
export function optionsRowHasText(row: OptionsEditorRow): boolean {
  return row.label.trim().length > 0;
}

/** The words the dialog uses for one {@link OptionsEditorKind}. */
interface OptionsEditorCaptions {
  /** What one row is, for the row's accessible names ("option", "message"). */
  noun: string;
  keyHeader: string;
  textHeader: string;
  hint: string;
  emptyText: string;
  newKeyPlaceholder: string;
  newTextPlaceholder: string;
  addLabel: string;
  exportTitle: string;
  importTitle: string;
  closeLabel: string;
  /** Whether the rows' order means anything — for options it does, for a code map it does not. */
  reorder: boolean;
}

function optionsCaptions(kind: OptionsEditorKind, words: BuilderTextOptions | undefined): OptionsEditorCaptions {
  const t = (
    part:
      | "noun"
      | "keyHeader"
      | "textHeader"
      | "hint"
      | "empty"
      | "newKeyPlaceholder"
      | "newTextPlaceholder"
      | "addLabel"
      | "exportTitle"
      | "importTitle"
      | "close"
  ): string => builderText(`optionsEditor.${kind}.${part}`, undefined, words);
  return {
    noun: t("noun"),
    keyHeader: t("keyHeader"),
    textHeader: t("textHeader"),
    hint: t("hint"),
    emptyText: t("empty"),
    newKeyPlaceholder: t("newKeyPlaceholder"),
    newTextPlaceholder: t("newTextPlaceholder"),
    addLabel: t("addLabel"),
    exportTitle: t("exportTitle"),
    importTitle: t("importTitle"),
    closeLabel: t("close"),
    reorder: kind === "options"
  };
}

/**
 * The suggestion chips under the table: one button per key, disabled once a row carries it,
 * its meaning and the details it may quote on hover. A collapsed group is a `<details>`
 * whose summary counts what it holds.
 */
function suggestionGroupsHtml(view: OptionsEditorView): string {
  const groups = view.suggestions ?? [];
  if (groups.length === 0) {
    return "";
  }
  const present = new Set(view.rows.map((row) => row.value.trim()));
  const chip = (entry: OptionsEditorSuggestion): string => {
    const details = entry.parameters?.length
      ? builderText(
          "optionsEditor.chip.details",
          { names: entry.parameters.map((name) => `{${name}}`).join(builderText("common.sep", undefined, view.words)) },
          view.words
        )
      : "";
    const taken = present.has(entry.value);
    // A host's label may already end its sentence; one full stop either way.
    const meaning = entry.label.trim().replace(/[.。]+$/, "");
    const state = builderText(taken ? "optionsEditor.chip.taken" : "optionsEditor.chip.free", undefined, view.words);
    const title = [`${meaning}.`, details, state].filter((part) => part !== "").join(" ");
    return `<button type="button" class="db-options-chip" data-options-suggest="${esc(entry.value)}" title="${esc(title)}"${
      taken ? " disabled" : ""
    }>${esc(entry.value)}</button>`;
  };
  const body = (group: OptionsEditorSuggestionGroup): string => {
    if (group.suggestions.length > 0) {
      return group.suggestions.map(chip).join("");
    }
    if (group.emptyText) {
      return `<span class="db-options-suggest__none">${esc(group.emptyText)}</span>`;
    }
    return "";
  };
  const html = groups
    .filter((group) => group.suggestions.length > 0 || group.emptyText)
    .map((group) =>
      group.collapsed
        ? `<details class="db-options-suggest__more"><summary>${esc(group.title)} (${group.suggestions.length})</summary><div class="db-options-suggest__group">${body(group)}</div></details>`
        : `<div class="db-options-suggest__group"><span class="db-options-suggest__title">${esc(group.title)}</span>${body(group)}</div>`
    )
    .join("");
  return html ? `<div class="db-options-suggest" data-options-suggestions>${html}</div>` : "";
}

function optionsEditorRowHtml(
  row: OptionsEditorRow,
  index: number,
  view: OptionsEditorView,
  captions: OptionsEditorCaptions
): string {
  const noun = captions.noun;
  const words = view.words;
  const messages = (view.kind ?? "options") === "messages";
  const ofRow = (part: string): string => builderText("optionsEditor.partOf", { part, noun, n: index + 1 }, words);
  // A message row is named by its code ("required message"), never "Message of message 1": the
  // code is what the author recognises, and the noun repeating itself read as a stutter.
  const rowName = messages && row.value.trim() !== "" ? row.value.trim() : undefined;
  const textLabel = (): string =>
    rowName === undefined
      ? ofRow(captions.textHeader)
      : builderText("optionsEditor.messageOf", { code: rowName, part: captions.textHeader.toLowerCase() }, words);
  const cell = (part: "value" | "label" | "description", ariaLabel: string, value: string, placeholder = ""): string =>
    `<td><input type="text" data-option-row="${index}" data-option-part="${part}" aria-label="${esc(ariaLabel)}" value="${esc(value)}"${
      placeholder ? ` placeholder="${esc(placeholder)}"` : ""
    } /></td>`;
  // The help under the option — only once asked for.
  const descriptionCells =
    !messages && view.showDescriptions
      ? cell(
          "description",
          builderText("optionsEditor.descriptionOf", { noun, n: index + 1 }, words),
          row.description ?? ""
        )
      : "";
  // A blank option label shows its key on the form, so the key is the placeholder; a blank
  // message shows the page's wording (when the page words the code), which the code is not.
  const fallback = messages ? row.fallback : undefined;
  const textPlaceholder = messages ? (fallback?.default ?? "") : row.value;
  const last = view.rows.length - 1;
  const reorder = captions.reorder
    ? `<button type="button" class="btn" data-options-move="${index}:-1" aria-label="${esc(builderText("optionsEditor.moveUpLabel", { noun, n: index + 1 }, words))}" title="${esc(builderText("common.moveUp", undefined, words))}"${index === 0 ? " disabled" : ""}>↑</button>
        <button type="button" class="btn" data-options-move="${index}:1" aria-label="${esc(builderText("optionsEditor.moveDownLabel", { noun, n: index + 1 }, words))}" title="${esc(builderText("common.moveDown", undefined, words))}"${index === last ? " disabled" : ""}>↓</button>
        `
    : "";
  const seeded = messages && row.seeded === true;
  // A code the component's checks raise is the row's identity, not something to retype; a
  // code the author added stays editable. Both name what they mean beside the code.
  const keyCell = seeded
    ? `<th scope="row" data-option-row="${index}" data-option-part="value"><code>${esc(row.value)}</code></th>`
    : cell("value", ofRow(captions.keyHeader), row.value);
  const meaningCell = messages
    ? `<td class="db-options-meaning" title="${esc(row.meaning ?? "")}">${row.meaning ? esc(row.meaning) : '<span class="db-translations-none">—</span>'}</td>`
    : "";
  // A blank row with a page wording can start from it; a worded seeded row is cleared, never
  // removed, since the check still raises the code.
  const useDefault =
    fallback && !optionsRowHasText(row)
      ? `<button type="button" class="btn" data-options-default="${index}" aria-label="${esc(builderText("optionsEditor.useDefaultLabel", { noun, n: index + 1 }, words))}" title="${esc(builderText("optionsEditor.useDefaultTitle", undefined, words))}">${esc(builderText("optionsEditor.useDefault", undefined, words))}</button>`
      : "";
  let action: string;
  if (!seeded) {
    action = `${useDefault}<button type="button" class="btn" data-options-remove="${index}" aria-label="${esc(builderText("optionsEditor.removeLabel", { noun, n: index + 1 }, words))}">${esc(builderText("common.remove", undefined, words))}</button>`;
  } else if (optionsRowHasText(row)) {
    action = `<button type="button" class="btn" data-options-clear="${index}" aria-label="${esc(builderText("optionsEditor.clearLabel", { noun, n: index + 1 }, words))}" title="${esc(builderText("optionsEditor.clearTitle", undefined, words))}">${esc(builderText("common.clear", undefined, words))}</button>`;
  } else {
    action = useDefault;
  }
  return `<tr data-options-row="${index}"${messages ? ` data-option-code="${esc(row.value)}"` : ""}>
      ${keyCell}${meaningCell}
      ${cell("label", textLabel(), row.label, textPlaceholder)}
      ${descriptionCells}
      <td class="db-options-actions">
        ${reorder}${action}
      </td>
    </tr>`;
}

/**
 * The keyed-text editor: a `<dialog>` the properties panel shows modally (see
 * `CONFIRM_STYLES` for why a dialog), holding one row per entry — its key and its default
 * text — with add, remove and (for options) reorder,
 * and Export / Import of the same JSON the schema carries. It edits a field's inline options
 * (key → label) and a component's validation messages (code → message) alike; see
 * {@link OptionsEditorKind}. Nothing changes until Apply; Apply then writes every value
 * straight to the form as one undo step (through `controller.setProperties`), so the panel's
 * own Save has nothing left to write for it.
 *
 * The panel owns the working copy ({@link OptionsEditorView}) and repaints the whole dialog
 * on each structural change; typing in a cell updates the copy without a repaint, so the
 * caret stays where it is.
 */
export function optionsEditorHtml(view: OptionsEditorView): string {
  const kind: OptionsEditorKind = view.kind ?? "options";
  const words = view.words;
  const captions = optionsCaptions(kind, words);
  const meaningHeader =
    kind === "messages" ? `<th scope="col">${esc(builderText("optionsEditor.meaning", undefined, words))}</th>` : "";
  const descriptions = kind === "options" && view.showDescriptions === true;
  const columns = 3 + (kind === "messages" ? 1 : 0) + (descriptions ? 1 : 0);
  const body =
    view.rows.length === 0
      ? `<tr><td colspan="${columns}" class="db-options-empty">${esc(captions.emptyText)}</td></tr>`
      : view.rows.map((row, index) => optionsEditorRowHtml(row, index, view, captions)).join("");
  const descriptionHeaders = descriptions
    ? `<th scope="col">${esc(builderText("optionsEditor.description", undefined, words))}</th>`
    : "";
  // A line of help under each option is the exception, so its columns come and go on demand.
  const descriptionsToggle =
    kind === "options"
      ? `<button type="button" class="btn" data-options-descriptions aria-pressed="${descriptions ? "true" : "false"}" title="${esc(builderText("optionsEditor.descriptionsTitle", undefined, words))}">${esc(builderText("optionsEditor.descriptions", undefined, words))}</button>`
      : "";
  const sourceNote = view.sourceId
    ? ` ${htmlWith((slots) => builderText("optionsEditor.source", slots, words), { source: `<code>${esc(view.sourceId)}</code>` })}`
    : "";
  return `<dialog class="db-confirm db-options-editor${view.maximized ? " maximized" : ""}" role="dialog" aria-labelledby="options-editor-title" data-options-dialog data-options-kind="${kind}" data-options-path="${esc(view.path)}">
      ${dialogHeadHtml("options-editor-title", view.title, view.maximized, captions.closeLabel, words)}
      <p class="db-options-hint">${esc(captions.hint)}${sourceNote}</p>
      <div class="db-options-tools">
        <button type="button" class="btn" data-options-export title="${esc(captions.exportTitle)}">${esc(builderText("common.export", undefined, words))}</button>
        <button type="button" class="btn" data-options-import title="${esc(captions.importTitle)}">${esc(builderText("common.import", undefined, words))}</button>
        <input type="file" accept="application/json,.json" data-options-file hidden />${descriptionsToggle}
      </div>
      <div class="db-options-scroll">
        <table class="db-options-table">
          <thead><tr><th scope="col">${esc(captions.keyHeader)}</th>${meaningHeader}<th scope="col">${esc(captions.textHeader)}</th>${descriptionHeaders}<th scope="col" aria-label="${esc(builderText("common.rowActions", undefined, words))}"></th></tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>
      ${suggestionGroupsHtml(view)}
      <div class="db-options-add">
        <input type="text" data-options-new="value" aria-label="${esc(builderText("optionsEditor.newPart", { noun: captions.noun, part: captions.keyHeader.toLowerCase() }, words))}" placeholder="${esc(captions.newKeyPlaceholder)}" value="${esc(view.newValue)}" />
        <input type="text" data-options-new="label" aria-label="${esc(builderText("optionsEditor.newPart", { noun: captions.noun, part: captions.textHeader.toLowerCase() }, words))}" placeholder="${esc(captions.newTextPlaceholder)}" value="${esc(view.newLabel)}" />
        <button type="button" class="btn" data-options-add>${esc(captions.addLabel)}</button>
      </div>
      ${view.error ? `<p role="alert" class="db-options-error">${esc(view.error)}</p>` : ""}
      <div class="db-confirm-actions">
        <button type="button" class="btn" data-options-cancel>${esc(builderText("common.cancel", undefined, words))}</button>
        <button type="button" class="btn primary" data-options-apply>${esc(builderText("common.apply", undefined, words))}</button>
      </div>
    </dialog>`;
}

/**
 * The title bar of a dialog drawn in the keyed-text dialogs' frame (dialog-frame.ts): dragged by it,
 * with Maximize (or Restore size) and Close at its end.
 */
function dialogHeadHtml(
  titleId: string,
  title: string,
  maximized: boolean,
  closeLabel: string,
  words: BuilderTextOptions | undefined
): string {
  const size = esc(builderText(maximized ? "common.restore" : "common.maximize", undefined, words));
  return `<div class="db-options-head" data-options-drag>
        <h4 id="${titleId}">${esc(title)}</h4>
        <button type="button" class="icon-btn" data-options-maximize aria-label="${size}" title="${size}">${maximized ? "⤡" : "⤢"}</button>
        <button type="button" class="icon-btn" data-options-close aria-label="${esc(closeLabel)}" title="${esc(builderText("common.close", undefined, words))}">×</button>
      </div>`;
}

/**
 * The larger editor of a text too long for its box in the panel: the setting's label and help over
 * one large box, with Cancel and Done. Done writes the panel's draft, as typing in the small box
 * does, and applies nothing. Drawn in the options editor's frame, and answering to the same title
 * bar and Cancel. The box is marked with its kind, so it refuses the line breaks the small one does.
 */
export function textEditorHtml(view: TextEditorView, words?: BuilderTextOptions): string {
  const code = isCodeText(view.path, view.kind);
  return `<dialog class="db-confirm db-options-editor db-text-editor${view.maximized ? " maximized" : ""}" role="dialog" aria-labelledby="text-editor-title" data-options-dialog data-text-editor="${esc(view.path)}">
      ${dialogHeadHtml("text-editor-title", view.title, view.maximized, builderText("common.close", undefined, words), words)}
      ${view.help ? `<p class="db-options-hint" id="text-editor-help">${esc(view.help)}</p>` : ""}
      <textarea data-text-editor-box data-text-kind="${view.kind}" aria-labelledby="text-editor-title"${view.help ? ' aria-describedby="text-editor-help"' : ""}${
        code ? ' class="is-code" spellcheck="false" autocapitalize="off" autocomplete="off"' : ""
      }>\n${esc(view.text)}</textarea>
      <div class="db-confirm-actions">
        <button type="button" class="btn" data-options-cancel>${esc(builderText("common.cancel", undefined, words))}</button>
        <button type="button" class="btn primary" data-text-editor-done>${esc(builderText("textEditor.done", undefined, words))}</button>
      </div>
    </dialog>`;
}
