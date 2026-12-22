/**
 * The inspector's options and messages dialog: a choice field's options or a field's validation
 * messages edited as rows (added, pasted, imported, exported, reordered), checked and committed as
 * one edit, with the discard prompt and the dialog's frame (dragged, maximized), both of which the
 * larger text editor (inspector-text-dialog.ts) shares. The inspector draws and binds these,
 * handing itself over as an {@link InspectorInternals}; the state they keep is the inspector's.
 * Part of the dialogs' lazy chunk (inspector-dialogs.ts), which the inspector loads the first time
 * one is opened (inspector-dialogs-loader.ts).
 */
import { BuilderController } from "../../controller/builder-controller.js";
import type { BuilderTextOptions, BuilderWords } from "../../logic/builder-texts.js";
import { areaWords, builderText } from "./inspector-dialogs-texts-en.js";
import { resolveLocalizedText } from "../../../core/localization/localized-text.js";
import {
  MAX_IMPORTED_OPTIONS,
  MAX_IMPORTED_OPTIONS_BYTES,
  parseInlineOptions,
  type InlineOption
} from "../../../core/schema/inline-options.js";
import { fieldAt, storedMessages, type InspectorField } from "../../property-editor/inspector-model.js";
import {
  type OptionsEditorFrame,
  type OptionsEditorRow,
  type OptionsEditorSuggestionGroup,
  type OptionsEditorView,
  esc
} from "../builder-shared.js";
import { optionsRowHasText } from "../shared/dialog-markup.js";
import { applyDialogFrame, beginDialogDrag, captureDialogFrame, openDialogModally } from "../shared/dialog-frame.js";
import { showBuilderModal } from "../shared/modal-place.js";
import type { InspectorInternals } from "./inspector-shared.js";
import { captureFocus, restoreFocus } from "./inspector-focus.js";
import { closeTextEditor, finishTextEditor, textEditorChanged } from "./inspector-text-dialog.js";
import { canonicalJson, isRecord } from "../../../core/util/values.js";
import { formLoad, hold } from "../../held.js";

/** The panel's words (its locale and the host's catalog), reading the dialogs' English too. */
function dialogWords(panel: InspectorInternals): BuilderWords {
  return areaWords(panel.words);
}

/** A component's label as the panel names it: the string it stores, "" when it is not text. */
function labelText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Whether two configuration values are equal, whatever order their keys were written in (see `canonicalJson`). */
function sameConfigurationValue(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

/**
 * A stored key for a pasted option: its label in lower case, letters and digits
 * with `_` between them, accents dropped; `option` when nothing is left. Unique against
 * `taken`, which it joins.
 */
function optionKeyFromLabel(label: string, taken: Set<string>): string {
  const base =
    label
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40)
      .replace(/_+$/, "") || "option";
  let key = base;
  for (let n = 2; taken.has(key); n += 1) {
    key = `${base}_${n}`;
  }
  taken.add(key);
  return key;
}

/**
 * How many changes the options dialog holds since it opened: rows whose text
 * changed, plus rows added or removed (a key renamed counts once), plus a half-typed add row;
 * a list only reordered is one change.
 */
function optionsDialogChangeCount(editor: OptionsEditorView & { opened: readonly OptionsEditorRow[] }): number {
  const print = (row: OptionsEditorRow): string => JSON.stringify([row.label, row.description ?? ""]);
  const before = new Map(editor.opened.map((row) => [row.value.trim(), print(row)]));
  const after = new Map(editor.rows.map((row) => [row.value.trim(), print(row)]));
  let changed = 0;
  let added = 0;
  for (const [key, text] of after) {
    const was = before.get(key);
    if (was === undefined) {
      added += 1;
    } else if (was !== text) {
      changed += 1;
    }
  }
  const removed = [...before.keys()].filter((key) => !after.has(key)).length;
  let count = changed + Math.max(added, removed);
  if (
    count === 0 &&
    (editor.rows.length !== editor.opened.length ||
      editor.rows.some((row, index) => row.value.trim() !== editor.opened[index]?.value.trim()))
  ) {
    count = 1;
  }
  return count + (editor.newValue.trim().length > 0 || editor.newLabel.trim().length > 0 ? 1 : 0);
}

// --- inline options editor ------------------------------------------------

/**
 * Shows the dialog that is up — the options editor, or the larger text editor —
 * modally, like the prompts (see {@link openPrompt}): the dialog is a fresh element after
 * every repaint, so this runs after each one. Escape — the browser's close request — is
 * Cancel.
 */
export function openOptionsEditor(panel: InspectorInternals): void {
  const dialog = panel.root.querySelector<HTMLDialogElement>("dialog[data-options-dialog]");
  if (!dialog) {
    return;
  }
  applyDialogFrame(dialog, activeDialog(panel)?.frame);
  // Focus goes to the key box, or to the larger editor's one box.
  openDialogModally(dialog, panel.root, "[data-options-new='value'], [data-text-editor-box]", () =>
    escapeActiveDialog(panel)
  );
  // The larger editor's box is a fresh one too: its caret and scroll go back where they were.
  const large = dialog.querySelector<HTMLTextAreaElement>("[data-text-editor-box]");
  const place = panel.textEditor?.place;
  if (large && place) {
    large.setSelectionRange(place.start, place.end);
    large.scrollTop = place.scrollTop;
  }
  // The discard question, over the options dialog (shown after it, so it is the top one).
  const discard = panel.root.querySelector<HTMLDialogElement>("dialog[data-options-discard-prompt]");
  if (!discard) {
    return;
  }
  showBuilderModal(discard);
  // Escape here is Keep editing: a second Escape never discards.
  discard.addEventListener("cancel", (event) => {
    event.preventDefault();
    keepEditingOptions(panel);
  });
  if (!discard.contains(panel.root.activeElement)) {
    discard.querySelector<HTMLElement>("[autofocus]")?.focus();
  }
}

/**
 * The discard question over the dialog that is up, in the same modal `<dialog>` as the
 * panel's other confirmations; `""` when it is not asked. Focus lands on Keep editing.
 */
export function optionsDiscardHtml(panel: InspectorInternals): string {
  const pending = panel.optionsDiscard;
  if (!pending || !activeDialog(panel)) {
    return "";
  }
  // A list says how many of its rows changed; a text is one change, and is named as one.
  const [title, body] = panel.textEditor
    ? [dialogWords(panel).text("confirm.discard.title"), dialogWords(panel).text("textEditor.discard.body")]
    : [
        dialogWords(panel).plural("optionsEditor.discard.title", pending.count),
        dialogWords(panel).text("optionsEditor.discard.body")
      ];
  return `<dialog class="db-confirm" role="alertdialog" aria-labelledby="options-discard-title" aria-describedby="options-discard-body" data-options-discard-prompt>
      <h4 id="options-discard-title">${esc(title)}</h4>
      <p id="options-discard-body">${esc(body)}</p>
      <div class="db-confirm-actions">
        <button type="button" class="btn" data-options-discard-keep autofocus>${esc(dialogWords(panel).text("optionsEditor.discard.keep"))}</button>
        <button type="button" class="btn danger" data-options-discard-confirm>${esc(dialogWords(panel).text("common.discard"))}</button>
      </div>
    </dialog>`;
}

/**
 * Escape on the dialog that is up. With changes it asks first:
 * Escape is the easiest key to press by accident, and it took every typed row with it.
 * Nothing changed: it closes, as Cancel does.
 */
export function escapeActiveDialog(panel: InspectorInternals): void {
  const editor = panel.optionsEditor;
  if (panel.optionsDiscard) {
    keepEditingOptions(panel);
    return;
  }
  const count = editor ? optionsDialogChangeCount(editor) : Number(textEditorChanged(panel));
  if (count === 0) {
    closeActiveDialog(panel);
    return;
  }
  captureOptionsFrame(panel);
  panel.optionsDiscard = { count, focus: captureFocus(panel.root) };
  panel.paint();
}

/** Keep editing: the question goes, and focus goes back to the control the author was on. */
function keepEditingOptions(panel: InspectorInternals): void {
  const pending = panel.optionsDiscard;
  if (!pending) {
    return;
  }
  panel.optionsDiscard = undefined;
  panel.paint();
  restoreFocus(panel.root, pending.focus);
}

/** The dialog that is up, for its frame (drag, resize, maximize). */
function activeDialog(
  panel: InspectorInternals
): { maximized: boolean; frame?: OptionsEditorFrame | undefined } | undefined {
  return panel.optionsEditor ?? panel.textEditor;
}

function closeActiveDialog(panel: InspectorInternals): void {
  if (panel.optionsEditor) {
    closeOptionsEditor(panel);
  } else if (panel.textEditor) {
    closeTextEditor(panel);
  }
}

/** Opens the editor on the inspected component's drafted options for `path`. */
export function startOptionsEditor(panel: InspectorInternals, path: string): void {
  const controller = panel.ctrl;
  const nodeId = panel.subjectId();
  if (!controller || !nodeId) {
    return;
  }
  const field = fieldAt(controller.inspectorModel(nodeId), path);
  const options = parseInlineOptions(controller.draftProperty(nodeId, path));
  const label = labelText(controller.draftProperty(nodeId, "label"));
  const rows = options.map(optionRow);
  panel.optionsDiscard = undefined;
  panel.optionsEditor = {
    nodeId,
    path,
    title: dialogWords(panel).text("optionsEditor.titleOptions", { name: label && label.length > 0 ? label : nodeId }),
    rows,
    opened: structuredClone(rows),
    held: hold(
      formLoad(() => panel.ctrl),
      () => panel.subjectId()
    ),
    newValue: "",
    newLabel: "",
    error: undefined,
    sourceId: field?.optionsEditor?.sourceId,
    // The Description columns open by themselves when an option already has one.
    showDescriptions: options.some((option) => option.description !== undefined),
    maximized: false
  };
  panel.paint();
}

/** One inline option as the editor works on it: its label and description, in the default language. */
function optionRow(option: InlineOption): OptionsEditorRow {
  const row: OptionsEditorRow = { value: option.value, label: option.label };
  if (option.description !== undefined) {
    row.description = option.description;
  }
  return row;
}

/**
 * Opens the same editor on the inspected component's drafted validation messages for
 * `path`: one row per code, the message as its text. On the form root the
 * messages are the form's defaults; on a field, that field's own wording.
 */
export function startMessagesEditor(panel: InspectorInternals, path: string): void {
  const controller = panel.ctrl;
  const nodeId = panel.subjectId();
  if (!controller || !nodeId) {
    return;
  }
  const field = fieldAt(controller.inspectorModel(nodeId), path);
  const catalog = storedMessages(controller.draftProperty(nodeId, path));
  const isRoot = nodeId === controller.rootId();
  const label = isRoot ? undefined : labelText(controller.draftProperty(nodeId, "label"));
  // Every code the component's checks raise is a row (the whole form's on the root), in
  // the order the constraints declare them, whether or not it has wording yet; what the
  // author added beyond those follows. A known code carries its meaning beside it.
  const editorModel = field?.messagesEditor;
  const meanings = new Map(
    [...(editorModel?.usedCodes ?? []), ...(editorModel?.engineCodes ?? []), ...(editorModel?.hostCodes ?? [])].map(
      (entry) => [entry.code, entry.label]
    )
  );
  const rowFor = (code: string, seeded: boolean): OptionsEditorRow => {
    const row: OptionsEditorRow = { value: code, label: catalog[code] ?? "" };
    const meaning = meanings.get(code);
    if (meaning !== undefined) {
      row.meaning = meaning;
    }
    if (seeded) {
      row.seeded = true;
    }
    // The page's own wording, if it words this code: the cells' placeholders, and what
    // "Use default" copies in.
    const pageText = editorModel?.defaults[code];
    if (pageText !== undefined) {
      // The page's catalog is host data: its wording in the form's language is the fallback shown.
      row.fallback = { default: resolveLocalizedText(pageText, controller.currentLocale()) ?? "" };
    }
    return row;
  };
  const seededCodes = (editorModel?.usedCodes ?? []).map((entry) => entry.code);
  const rows = [
    ...seededCodes.map((code) => rowFor(code, true)),
    ...Object.keys(catalog)
      .filter((code) => !seededCodes.includes(code))
      .map((code) => rowFor(code, false))
  ];
  panel.optionsDiscard = undefined;
  let name: string;
  if (isRoot) {
    name = dialogWords(panel).text("shell.panel.form.short");
  } else if (label && label.length > 0) {
    name = label;
  } else {
    name = nodeId;
  }
  panel.optionsEditor = {
    nodeId,
    kind: "messages",
    path,
    title: dialogWords(panel).text("optionsEditor.titleMessages", { name }),
    rows,
    opened: structuredClone(rows),
    held: hold(
      formLoad(() => panel.ctrl),
      () => panel.subjectId()
    ),
    newValue: "",
    newLabel: "",
    error: undefined,
    sourceId: undefined,
    suggestions: messageCodeGroups(field?.messagesEditor, panel.wordsFor(undefined)),
    maximized: false
  };
  panel.paint();
}

/**
 * The code chips the messages editor offers: the codes beyond what the
 * component's own checks raise — those are rows already. On the form, the engine's other
 * codes and the page's, in view; on a field, all of them behind a "more" disclosure.
 */
function messageCodeGroups(
  editor: InspectorField["messagesEditor"] | undefined,
  words?: BuilderTextOptions
): OptionsEditorSuggestionGroup[] {
  if (!editor) {
    return [];
  }
  const chips = (codes: ReadonlyArray<{ code: string; label: string; parameters: readonly string[] }>) =>
    codes.map((entry) => ({ value: entry.code, label: entry.label, parameters: entry.parameters }));
  if (editor.scope === "form") {
    return [
      { title: builderText("optionsEditor.group.engine", undefined, words), suggestions: chips(editor.engineCodes) },
      { title: builderText("optionsEditor.group.page", undefined, words), suggestions: chips(editor.hostCodes) }
    ];
  }
  return [
    {
      title: builderText("optionsEditor.group.other", undefined, words),
      suggestions: chips([...editor.engineCodes, ...editor.hostCodes]),
      collapsed: true
    }
  ];
}

/** Which button opened an options or messages editor. */
function optionsOpener(editor: { kind?: string | undefined; path: string }): {
  attribute: "data-options-edit" | "data-messages-edit";
  path: string;
} {
  return { attribute: editor.kind === "messages" ? "data-messages-edit" : "data-options-edit", path: editor.path };
}

/**
 * Focus back on the button that opened the editor, so a keyboard user is not dropped at the
 * top of the panel. That very button (its own attribute and path), not the first opener in
 * the panel.
 * The panel keeps its scroll across the repaint; focus must not move it either.
 */
function focusEditorOpener(
  panel: InspectorInternals,
  opener: { attribute: "data-options-edit" | "data-messages-edit"; path?: string | undefined }
): void {
  const target = [...panel.root.querySelectorAll<HTMLElement>(`[${opener.attribute}]`)].find(
    (button) => opener.path === undefined || button.getAttribute(opener.attribute) === opener.path
  );
  target?.focus({ preventScroll: true });
}

function closeOptionsEditor(panel: InspectorInternals): void {
  const editor = panel.optionsEditor;
  if (!editor) {
    return;
  }
  panel.optionsEditor = undefined;
  panel.optionsDiscard = undefined;
  panel.paint();
  focusEditorOpener(panel, optionsOpener(editor));
}

/**
 * Rows as the schema stores validation messages: a map from code to its default-language
 * text. `undefined` for no rows, so an emptied editor leaves no `messages: {}` behind.
 */
function messagesToSchema(rows: readonly OptionsEditorRow[]): Record<string, string> | undefined {
  // A raised code listed without wording is not an entry: the page's or engine's text applies.
  const worded = rows.filter((row) => optionsRowHasText(row));
  if (worded.length === 0) {
    return undefined;
  }
  const catalog: Record<string, string> = {};
  for (const row of worded) {
    // Defined, not assigned: a code named `__proto__` is an entry, not a prototype.
    Object.defineProperty(catalog, row.value.trim(), {
      value: row.label.trim(),
      enumerable: true,
      writable: true,
      configurable: true
    });
  }
  return catalog;
}

/** Why the message rows cannot be applied as they stand, or `undefined` when they can. */
function messagesProblem(rows: readonly OptionsEditorRow[], words?: BuilderTextOptions): string | undefined {
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const code = row.value.trim();
    if (code.length === 0) {
      return builderText("optionsEditor.err.messageNoCode", { n: index + 1 }, words);
    }
    if (seen.has(code)) {
      return builderText("optionsEditor.err.codeDup", { code }, words);
    }
    // A raised code may sit blank (the default wording applies); a code the author added must say something.
    if (row.label.trim().length === 0 && !row.seeded) {
      return builderText("optionsEditor.err.messageEmpty", { code }, words);
    }
    seen.add(code);
  }
  return undefined;
}

/**
 * Rows as the schema stores them: strings in the default language; a description
 * is written only where the row has one.
 */
function optionsToSchema(rows: readonly OptionsEditorRow[]): InlineOption[] {
  return rows.map((row) => {
    const description = row.description?.trim() ?? "";
    return {
      value: row.value.trim(),
      label: row.label.trim() || row.value.trim(),
      ...(description.length > 0 ? { description } : {})
    };
  });
}

/** Why the rows cannot be applied as they stand, or `undefined` when they can. */
function optionsProblem(rows: readonly OptionsEditorRow[], words?: BuilderTextOptions): string | undefined {
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const key = row.value.trim();
    if (key.length === 0) {
      return builderText("optionsEditor.err.optionNoKey", { n: index + 1 }, words);
    }
    if (seen.has(key)) {
      return builderText("optionsEditor.err.keyDup", { key }, words);
    }
    seen.add(key);
  }
  return undefined;
}

export function addOptionRow(panel: InspectorInternals): void {
  const editor = panel.optionsEditor;
  if (!editor) {
    return;
  }
  const messages = editor.kind === "messages";
  const key = editor.newValue.trim();
  if (key.length === 0) {
    editor.error = dialogWords(panel).text(messages ? "optionsEditor.err.enterCode" : "optionsEditor.err.enterKey");
    panel.paint();
    return;
  }
  if (editor.rows.some((row) => row.value.trim() === key)) {
    editor.error = messages
      ? dialogWords(panel).text("optionsEditor.err.codeHasMessage", { code: key })
      : dialogWords(panel).text("optionsEditor.err.keyExists", { key });
    panel.paint();
    return;
  }
  editor.rows.push({ value: key, label: editor.newLabel.trim() });
  editor.newValue = "";
  editor.newLabel = "";
  editor.error = undefined;
  panel.paint();
  // The next option is usually typed straight after this one.
  panel.root.querySelector<HTMLElement>("[data-options-new='value']")?.focus();
}

function applyOptionsEditor(panel: InspectorInternals): void {
  const editor = panel.optionsEditor;
  const controller = panel.ctrl;
  if (!editor || !controller) {
    return;
  }
  // Opened on another document (the panel was handed another controller, or the form was
  // reloaded, while a paint that would have dropped the dialog was held back): Apply is the
  // dialog going away, never a write into whatever the panel holds now.
  if (!editor.held()) {
    panel.optionsEditor = undefined;
    panel.optionsDiscard = undefined;
    panel.paint();
    return;
  }
  const messages = editor.kind === "messages";
  // A half-typed add row is not dropped without a word.
  const unfinished = takePendingOptionRow(panel, editor);
  if (unfinished) {
    editor.error = unfinished.message;
    captureOptionsFrame(panel);
    panel.paint();
    // Focus the box the problem is in: a clashing or missing key (a message's code) is in the
    // key box, the rest in the label box.
    panel.root.querySelector<HTMLElement>(`[data-options-new='${unfinished.box}']`)?.focus();
    return;
  }
  const problem = messages
    ? messagesProblem(editor.rows, panel.wordsFor(undefined))
    : optionsProblem(editor.rows, panel.wordsFor(undefined));
  if (problem) {
    editor.error = problem;
    panel.paint();
    return;
  }
  const { nodeId, path, rows } = editor;
  panel.optionsEditor = undefined;
  panel.optionsDiscard = undefined;
  // Straight into the form, one undo step: the dialog's Apply is the commit, not
  // a second draft the panel's Apply must then save.
  commitDialogEdits(controller, nodeId, [
    {
      path,
      value: messages ? messagesToSchema(rows) : optionsToSchema(rows)
    }
  ]);
  panel.paint();
  focusEditorOpener(panel, optionsOpener(editor));
}

/**
 * The add row as Apply finds it: nothing typed, nothing to do; a label, a row
 * (under its key, or one made from the label); a key with no label, the reason it is not
 * applied. A key some row already has is refused as Add refuses it. In the messages editor a
 * row needs both: a code and its message are a row, and either one alone is the reason it is
 * not applied (a code is never made from the message).
 */
function takePendingOptionRow(
  panel: InspectorInternals,
  editor: OptionsEditorView
): { message: string; box: "value" | "label" } | undefined {
  const key = editor.newValue.trim();
  const label = editor.newLabel.trim();
  if (key.length === 0 && label.length === 0) {
    return undefined;
  }
  if (editor.kind === "messages") {
    if (key.length === 0) {
      return { message: dialogWords(panel).text("optionsEditor.err.enterCode"), box: "value" };
    }
    if (editor.rows.some((row) => row.value.trim() === key)) {
      return { message: dialogWords(panel).text("optionsEditor.err.codeHasMessage", { code: key }), box: "value" };
    }
    if (label.length === 0) {
      return { message: dialogWords(panel).text("optionsEditor.err.messageEmpty", { code: key }), box: "label" };
    }
    editor.rows.push({ value: key, label });
    editor.newValue = "";
    editor.newLabel = "";
    return undefined;
  }
  if (label.length === 0) {
    return {
      message: dialogWords(panel).text("optionsEditor.err.rowUnfinished", { n: editor.rows.length + 1 }),
      box: "label"
    };
  }
  const taken = new Set(editor.rows.map((row) => row.value.trim()));
  if (key.length > 0 && taken.has(key)) {
    return { message: dialogWords(panel).text("optionsEditor.err.keyExists", { key }), box: "value" };
  }
  editor.rows.push({ value: key.length > 0 ? key : optionKeyFromLabel(label, taken), label });
  editor.newValue = "";
  editor.newLabel = "";
  return undefined;
}

/**
 * One option per line of a pasted list, each under a key made from its label,
 * after the row it was pasted into, or at the end from the add row. The dialog's working
 * copy only: Apply is still what writes them.
 */
export function pasteOptionList(panel: InspectorInternals, lines: readonly string[], after: number | undefined): void {
  const editor = panel.optionsEditor;
  if (!editor) {
    return;
  }
  if (after === undefined) {
    // The pasted lines are the add row's content now; a key typed there would be left with no label.
    editor.newValue = "";
    editor.newLabel = "";
  }
  if (editor.rows.length + lines.length > MAX_IMPORTED_OPTIONS) {
    editor.error = dialogWords(panel).text("optionsEditor.err.tooMany", { max: MAX_IMPORTED_OPTIONS });
    panel.paint();
    return;
  }
  const taken = new Set(
    [...editor.rows.map((row) => row.value.trim()), editor.newValue.trim()].filter((key) => key.length > 0)
  );
  const pasted: OptionsEditorRow[] = lines.map((label) => ({ value: optionKeyFromLabel(label, taken), label }));
  const at = after === undefined ? editor.rows.length : Math.min(after + 1, editor.rows.length);
  editor.rows.splice(at, 0, ...pasted);
  editor.error = undefined;
  captureOptionsFrame(panel);
  panel.paint();
  panel.root
    .querySelector<HTMLElement>(`[data-option-row="${at + pasted.length - 1}"][data-option-part="label"]`)
    ?.focus();
}

/**
 * A keyed-text dialog's Apply: every value straight to the tree as one undo step,
 * the open draft kept in step by `setProperties`, so the panel shows no "Not applied" for it
 * and a later Apply of the panel cannot write the old value back. A value the tree already
 * holds is only set in the draft (no empty undo step). A text inside a list (a header or
 * footer part, `chrome.header.0.text`) is committed only while that part is the same in the
 * draft and the form; a part the draft added or moved stays a draft edit, applied with it.
 */
function commitDialogEdits(
  controller: BuilderController,
  nodeId: string,
  edits: ReadonlyArray<{ path: string; value: unknown }>
): void {
  const commits: Array<{ componentId: string; propertyPath: string; value: unknown }> = [];
  const drafted: Array<{ path: string; value: unknown }> = [];
  for (const edit of edits) {
    if (!commitsStraight(controller, nodeId, edit.path)) {
      drafted.push(edit);
    } else if (!sameConfigurationValue(edit.value, controller.getProperty(nodeId, edit.path))) {
      commits.push({ componentId: nodeId, propertyPath: edit.path, value: edit.value });
    } else if (!sameConfigurationValue(edit.value, controller.draftProperty(nodeId, edit.path))) {
      drafted.push(edit);
    }
  }
  controller.setProperties(commits);
  for (const edit of drafted) {
    controller.setDraftProperty(nodeId, edit.path, edit.value);
  }
}

/** Whether a dialog's value at `path` can go to the tree on its own (see {@link commitDialogEdits}). */
function commitsStraight(controller: BuilderController, nodeId: string, path: string): boolean {
  const segments = path.split(".");
  if (!segments.some((segment) => /^\d+$/.test(segment))) {
    return true;
  }
  // The part the text belongs to, whole (its text included): the same in the form and in the
  // draft, the write lands on what the author sees whatever the list's order; else not.
  const parent = segments.slice(0, -1).join(".");
  const committed = controller.getProperty(nodeId, parent);
  return isRecord(committed) && sameConfigurationValue(committed, controller.draftProperty(nodeId, parent));
}

/** The working copy in the schema's own shape, whichever list the dialog is editing. */
function editorToSchema(editor: OptionsEditorView): unknown {
  return editor.kind === "messages" ? (messagesToSchema(editor.rows) ?? {}) : optionsToSchema(editor.rows);
}

/** Hands the working copy to the browser as an options.json download — the schema's own shape. */
function exportOptions(panel: InspectorInternals): void {
  const editor = panel.optionsEditor;
  if (!editor) {
    return;
  }
  if (typeof URL.createObjectURL !== "function") {
    editor.error = dialogWords(panel).text("optionsEditor.err.downloads");
    panel.paint();
    return;
  }
  const json = JSON.stringify(editorToSchema(editor), null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = editor.kind === "messages" ? "messages.json" : "options.json";
  anchor.click();
  // Revoked on a later turn: the browser may read the file only after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Replaces the working copy with an uploaded options document (nothing is applied until Apply). */
export function importOptions(panel: InspectorInternals, files: FileList | null): void {
  const editor = panel.optionsEditor;
  const file = files?.[0];
  if (!editor || !file) {
    return;
  }
  const tooLarge = (): void => {
    const current = panel.optionsEditor;
    if (current) {
      current.error = dialogWords(panel).text("optionsEditor.err.tooLarge", {
        file: file.name,
        max: MAX_IMPORTED_OPTIONS
      });
      panel.paint();
    }
  };
  // Refused by size before it is read: nothing is parsed or drawn for a file past the cap.
  if (file.size > MAX_IMPORTED_OPTIONS_BYTES) {
    tooLarge();
    return;
  }
  // FileReader rather than Blob.text(): same result, but also works under jsdom.
  const reader = new FileReader();
  reader.onload = () => {
    const current = panel.optionsEditor;
    if (!current) {
      return;
    }
    if (String(reader.result).length > MAX_IMPORTED_OPTIONS_BYTES) {
      tooLarge();
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(reader.result));
    } catch {
      current.error = dialogWords(panel).text("optionsEditor.err.notJson", { file: file.name });
      panel.paint();
      return;
    }
    let count = 0;
    if (Array.isArray(parsed)) {
      count = parsed.length;
    } else if (parsed && typeof parsed === "object") {
      count = Object.keys(parsed).length;
    }
    if (count > MAX_IMPORTED_OPTIONS) {
      tooLarge();
      return;
    }
    if (current.kind === "messages") {
      // The schema's own shape: a map from code to text. An empty map clears the list.
      const catalog = storedMessages(parsed);
      const isMap = !!parsed && typeof parsed === "object" && !Array.isArray(parsed);
      if (!isMap || (Object.keys(parsed as object).length > 0 && Object.keys(catalog).length === 0)) {
        current.error = dialogWords(panel).text("optionsEditor.err.notMessages", { file: file.name });
        panel.paint();
        return;
      }
      current.rows = Object.entries(catalog).map(([code, text]) => ({ value: code, label: text }));
      current.error = undefined;
      panel.paint();
      return;
    }
    const options = parseInlineOptions(parsed);
    if (!Array.isArray(parsed) || (parsed.length > 0 && options.length === 0)) {
      current.error = dialogWords(panel).text("optionsEditor.err.notOptions", { file: file.name });
      panel.paint();
      return;
    }
    current.rows = options.map(optionRow);
    current.showDescriptions = current.showDescriptions || options.some((option) => option.description !== undefined);
    current.error = undefined;
    panel.paint();
  };
  reader.onerror = () => {
    const current = panel.optionsEditor;
    if (current) {
      current.error = dialogWords(panel).text("optionsEditor.err.unreadable", { file: file.name });
      panel.paint();
    }
  };
  reader.readAsText(file);
}

/**
 * Remembers where the dialog is and how big it is — once the author has moved it (inline
 * `left`/`top`) or resized it from the corner (the browser writes inline `width`/`height`) —
 * so the repaint that follows a row edit draws it back in the same place. The larger text
 * editor's box keeps its caret and its scroll with it.
 */
export function captureOptionsFrame(panel: InspectorInternals): void {
  const dialog = panel.root.querySelector<HTMLDialogElement>("dialog[data-options-dialog]");
  captureDialogFrame(dialog, activeDialog(panel));
  const large = dialog?.querySelector<HTMLTextAreaElement>("[data-text-editor-box]");
  if (large && panel.textEditor) {
    panel.textEditor.place = { start: large.selectionStart, end: large.selectionEnd, scrollTop: large.scrollTop };
  }
}

/** Dragging the title bar moves the dialog; its buttons keep their own click behaviour. */
export function beginOptionsDrag(panel: InspectorInternals, event: PointerEvent, handle: HTMLElement): void {
  beginDialogDrag(
    event,
    handle,
    handle.closest<HTMLDialogElement>("dialog[data-options-dialog]"),
    activeDialog(panel),
    () => captureOptionsFrame(panel)
  );
}

/** Full viewport, and back to wherever (and however large) the dialog was before. */
function toggleOptionsMaximized(panel: InspectorInternals): void {
  const editor = activeDialog(panel);
  if (!editor) {
    return;
  }
  if (!editor.maximized) {
    captureOptionsFrame(panel);
  }
  editor.maximized = !editor.maximized;
  panel.paint();
}

/** Routes a click inside the options editor, or the larger text editor; `true` when it was one. */
export function handleOptionsClick(panel: InspectorInternals, target: Element): boolean {
  if (!activeDialog(panel)) {
    return false;
  }
  // The discard question is modal over the dialog: its two answers are the only clicks.
  if (panel.optionsDiscard) {
    if (target.closest("[data-options-discard-confirm]")) {
      closeActiveDialog(panel);
    } else if (target.closest("[data-options-discard-keep]")) {
      keepEditingOptions(panel);
    }
    return true;
  }
  const leaves = target.closest("[data-options-close]") || target.closest("[data-options-cancel]");
  if (target.closest("[data-options-maximize]")) {
    toggleOptionsMaximized(panel);
    return true;
  }
  if (!panel.optionsEditor) {
    // The larger text editor: leaving it with a change asks, as Escape does.
    if (leaves) {
      escapeActiveDialog(panel);
    } else if (target.closest("[data-text-editor-done]")) {
      finishTextEditor(panel);
    }
    return !!target.closest("dialog[data-options-dialog]");
  }
  if (leaves) {
    closeOptionsEditor(panel);
    return true;
  }
  if (target.closest("[data-options-apply]")) {
    applyOptionsEditor(panel);
    return true;
  }
  if (target.closest("[data-options-add]")) {
    addOptionRow(panel);
    return true;
  }
  const suggested = target.closest<HTMLButtonElement>("[data-options-suggest]");
  if (suggested) {
    if (!suggested.disabled) {
      // The key goes into the add row; the text is still the author's to write.
      panel.optionsEditor.newValue = suggested.dataset.optionsSuggest ?? "";
      panel.optionsEditor.error = undefined;
      panel.paint();
      panel.root.querySelector<HTMLElement>("[data-options-new='label']")?.focus();
    }
    return true;
  }
  if (target.closest("[data-options-export]")) {
    exportOptions(panel);
    return true;
  }
  if (target.closest("[data-options-import]")) {
    panel.root.querySelector<HTMLInputElement>("[data-options-file]")?.click();
    return true;
  }
  if (target.closest("[data-options-descriptions]")) {
    // The columns come and go; what was typed in them stays on the rows either way.
    captureOptionsFrame(panel);
    panel.optionsEditor.showDescriptions = !panel.optionsEditor.showDescriptions;
    panel.paint();
    panel.root.querySelector<HTMLElement>("[data-options-descriptions]")?.focus();
    return true;
  }
  const remove = target.closest<HTMLElement>("[data-options-remove]")?.dataset.optionsRemove;
  if (remove !== undefined) {
    panel.optionsEditor.rows.splice(Number(remove), 1);
    panel.optionsEditor.error = undefined;
    panel.paint();
    return true;
  }
  // The page's wording copied into the row, to edit from rather than retype.
  const useDefault = target.closest<HTMLElement>("[data-options-default]")?.dataset.optionsDefault;
  if (useDefault !== undefined) {
    const row = panel.optionsEditor.rows[Number(useDefault)];
    if (row?.fallback) {
      row.label = row.fallback.default;
    }
    panel.optionsEditor.error = undefined;
    panel.paint();
    panel.root.querySelector<HTMLElement>(`[data-option-row="${useDefault}"][data-option-part="label"]`)?.focus();
    return true;
  }
  // A raised code's row stays; only its wording goes.
  const clear = target.closest<HTMLElement>("[data-options-clear]")?.dataset.optionsClear;
  if (clear !== undefined) {
    const row = panel.optionsEditor.rows[Number(clear)];
    if (row) {
      row.label = "";
    }
    panel.optionsEditor.error = undefined;
    panel.paint();
    panel.root.querySelector<HTMLElement>(`[data-option-row="${clear}"][data-option-part="label"]`)?.focus();
    return true;
  }
  const move = target.closest<HTMLElement>("[data-options-move]")?.dataset.optionsMove;
  if (move !== undefined) {
    const [from, delta] = move.split(":").map(Number);
    const to = (from ?? 0) + (delta ?? 0);
    const rows = panel.optionsEditor.rows;
    if (from !== undefined && to >= 0 && to < rows.length) {
      const [row] = rows.splice(from, 1);
      if (row) {
        rows.splice(to, 0, row);
      }
      panel.paint();
      // Focus follows the row: the same control at its new index — or, at the end of the
      // list where that one is disabled, the row's other move button.
      (
        panel.root.querySelector<HTMLElement>(`[data-options-move="${to}:${delta}"]:not([disabled])`) ??
        panel.root.querySelector<HTMLElement>(`[data-options-move="${to}:${-(delta ?? 0)}"]:not([disabled])`) ??
        panel.root.querySelector<HTMLElement>(`[data-options-remove="${to}"]`)
      )?.focus();
    }
    return true;
  }
  // Any other click inside the dialog (a cell, the hint) is the dialog's own.
  return !!target.closest("dialog[data-options-dialog]");
}

/** Typing in the options editor edits the working copy in place — no repaint, so the caret stays. */
export function handleOptionsInput(panel: InspectorInternals, target: HTMLInputElement): boolean {
  const editor = panel.optionsEditor;
  if (!editor) {
    return false;
  }
  const newPart = target.dataset.optionsNew;
  if (newPart === "value" || newPart === "label") {
    editor[newPart === "value" ? "newValue" : "newLabel"] = target.value;
    return true;
  }
  const index = target.dataset.optionRow;
  const part = target.dataset.optionPart;
  const row = index !== undefined ? editor.rows[Number(index)] : undefined;
  if (!row || !part) {
    return false;
  }
  if (part === "value") {
    row.value = target.value;
  } else if (part === "label") {
    row.label = target.value;
  } else if (part === "description") {
    row.description = target.value;
  }
  return true;
}
