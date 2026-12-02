/**
 * The inspector's options and messages dialog: a choice field's options or a field's validation
 * messages edited as rows (added, pasted, imported, exported, reordered), checked and committed as
 * one edit, with the discard prompt and the dialog's frame (dragged, maximized). The inspector
 * holds one of these and draws and binds it; what it reads of the inspector is an
 * {@link InspectorOptionsDialogHost}.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import { BuilderWords, builderText, type BuilderTextOptions } from "../../logic/builder-texts.js";
import { resolveLocalizedText } from "../../../core/localization/localized-text.js";
import {
  MAX_IMPORTED_OPTIONS,
  MAX_IMPORTED_OPTIONS_BYTES,
  parseInlineOptions,
  type InlineOption
} from "../../../core/schema/inline-options.js";
import type { InspectorField } from "../../property-editor/inspector-model.js";
import {
  optionsRowHasText,
  type OptionsEditorFrame,
  type OptionsEditorRow,
  type OptionsEditorSuggestionGroup,
  type OptionsEditorView,
  esc
} from "../builder-shared.js";
import { applyDialogFrame, beginDialogDrag, captureDialogFrame, openDialogModally } from "../dialog-frame.js";
import { showBuilderModal } from "../modal-place.js";
import type { FocusedControl } from "./inspector-element.js";

/** A component's label as the panel names it: the string it stores, "" when it is not text. */
function labelText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** A `messages` map as the panel reads it: only the entries whose text is a string, by code. */
function authoredMessages(value: unknown): Record<string, string> {
  const messages: Record<string, string> = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [code, text] of Object.entries(value)) {
      if (code.trim().length > 0 && typeof text === "string") {
        // Defined, not assigned: a code named `__proto__` is an entry, not a prototype.
        Object.defineProperty(messages, code, { value: text, enumerable: true, writable: true, configurable: true });
      }
    }
  }
  return messages;
}

/** A value as JSON with object keys sorted and `undefined` members left out: equal configurations compare equal. */
function sameConfigurationValue(left: unknown, right: unknown): boolean {
  const canonical = (value: unknown): string =>
    JSON.stringify(value ?? null, (_key, entry: unknown) =>
      typeof entry === "object" && entry !== null && !Array.isArray(entry)
        ? Object.fromEntries(
            Object.keys(entry)
              .sort()
              .filter((key) => (entry as Record<string, unknown>)[key] !== undefined)
              .map((key) => [key, (entry as Record<string, unknown>)[key]])
          )
        : entry
    );
  return canonical(left) === canonical(right);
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
    (editor.rows.length !== editor.opened.length || editor.rows.some((row, index) => row.value.trim() !== editor.opened[index]?.value.trim()))
  ) {
    count = 1;
  }
  return count + (editor.newValue.trim().length > 0 || editor.newLabel.trim().length > 0 ? 1 : 0);
}

/** What the options dialog reads of the inspector; see {@link InspectorOptionsDialog}. */
export interface InspectorOptionsDialogHost {
  readonly root: ShadowRoot;
  readonly ctrl: BuilderController | undefined;
  readonly words: BuilderWords;
  wordsFor(fallbackLocale: string | undefined): BuilderTextOptions;
  subjectId(): string | undefined;
  paint(): void;
  captureFocus(): FocusedControl | undefined;
  restoreFocus(snapshot: FocusedControl | undefined): void;
}

/** The options and messages dialog of one inspector; see the module's comment. */
export class InspectorOptionsDialog {
  public constructor(private readonly host: InspectorOptionsDialogHost) {}

  /**
   * The inline-options editor while it is open: the working copy of the selected component's
   * options (see `optionsEditorHtml`). Nothing reaches the form until Apply, which commits it
   *. `opened` is the rows as the dialog opened on them, what Escape counts changes
   * against.
   */
  public optionsEditor: (OptionsEditorView & { nodeId: string; opened: readonly OptionsEditorRow[] }) | undefined;
  /**
   * The question Escape puts over the options dialog when it holds changes: how
   * many, and the control the author was on, which Keep editing gives focus back to.
   */
  public optionsDiscard: { count: number; focus: FocusedControl | undefined } | undefined;

  // --- inline options editor ------------------------------------------------

  /**
   * Shows the keyed-text dialog that is up — the options editor —
   * modally, like the prompts (see {@link openPrompt}): the dialog is a fresh element after
   * every repaint, so this runs after each one. Escape — the browser's close request — is
   * Cancel.
   */
  public openOptionsEditor(): void {
    const dialog = this.host.root.querySelector<HTMLDialogElement>("dialog[data-options-dialog]");
    if (!dialog) {
      return;
    }
    applyDialogFrame(dialog, this.optionsEditor?.frame);
    // Focus goes to the key box.
    openDialogModally(
      dialog,
      this.host.root,
      "[data-options-new='value']",
      () => this.escapeActiveDialog()
    );
    // The discard question, over the options dialog (shown after it, so it is the top one).
    const discard = this.host.root.querySelector<HTMLDialogElement>("dialog[data-options-discard-prompt]");
    if (!discard) {
      return;
    }
    if (typeof discard.showModal === "function") {
      if (!discard.open) {
        showBuilderModal(discard);
      }
    } else {
      discard.setAttribute("open", "");
    }
    // Escape here is Keep editing: a second Escape never discards.
    discard.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.keepEditingOptions();
    });
    if (!discard.contains(this.host.root.activeElement)) {
      discard.querySelector<HTMLElement>("[autofocus]")?.focus();
    }
  }

  /**
   * The options dialog's discard question, in the same modal `<dialog>` as the
   * panel's other confirmations; `""` when it is not asked. Focus lands on Keep editing.
   */
  public optionsDiscardHtml(): string {
    const pending = this.optionsDiscard;
    if (!pending || !this.optionsEditor) {
      return "";
    }
    return `<dialog class="db-confirm" role="alertdialog" aria-labelledby="options-discard-title" aria-describedby="options-discard-body" data-options-discard-prompt>
        <h4 id="options-discard-title">${esc(this.host.words.plural("optionsEditor.discard.title", pending.count))}</h4>
        <p id="options-discard-body">${esc(this.host.words.text("optionsEditor.discard.body"))}</p>
        <div class="db-confirm-actions">
          <button type="button" class="btn" data-options-discard-keep autofocus>${esc(this.host.words.text("optionsEditor.discard.keep"))}</button>
          <button type="button" class="btn danger" data-options-discard-confirm>${esc(this.host.words.text("common.discard"))}</button>
        </div>
      </dialog>`;
  }

  /**
   * Escape on a keyed-text dialog. The options dialog with changes asks first:
   * Escape is the easiest key to press by accident, and it took every typed row with it.
   * Nothing changed: it closes, as Cancel does.
   */
  public escapeActiveDialog(): void {
    const editor = this.optionsEditor;
    if (!editor) {
      this.closeActiveDialog();
      return;
    }
    if (this.optionsDiscard) {
      this.keepEditingOptions();
      return;
    }
    const count = optionsDialogChangeCount(editor);
    if (count === 0) {
      this.closeOptionsEditor();
      return;
    }
    this.captureOptionsFrame();
    this.optionsDiscard = { count, focus: this.host.captureFocus() };
    this.host.paint();
  }

  /** Keep editing: the question goes, and focus goes back to the control the author was on. */
  private keepEditingOptions(): void {
    const pending = this.optionsDiscard;
    if (!pending) {
      return;
    }
    this.optionsDiscard = undefined;
    this.host.paint();
    this.host.restoreFocus(pending.focus);
  }

  /** The keyed-text dialog that is up, for its frame (drag, resize, maximize). */
  private activeDialog(): { maximized: boolean; frame?: OptionsEditorFrame | undefined } | undefined {
    return this.optionsEditor;
  }

  private closeActiveDialog(): void {
    if (this.optionsEditor) {
      this.closeOptionsEditor();
    }
  }

  /** Opens the editor on the inspected component's drafted options for `path`. */
  public startOptionsEditor(path: string): void {
    const controller = this.host.ctrl;
    const nodeId = this.host.subjectId();
    if (!controller || !nodeId) {
      return;
    }
    const field = controller
      .inspectorModel(nodeId)
      ?.sections.flatMap((section) => section.fields)
      .find((candidate) => candidate.propertyPath === path);
    const options = parseInlineOptions(controller.draftProperty(nodeId, path));
    const label = labelText(controller.draftProperty(nodeId, "label"));
    const rows = options.map(InspectorOptionsDialog.optionRow);
    this.optionsDiscard = undefined;
    this.optionsEditor = {
      nodeId,
      path,
      title: this.host.words.text("optionsEditor.titleOptions", { name: label && label.length > 0 ? label : nodeId }),
      rows,
      opened: structuredClone(rows),
      newValue: "",
      newLabel: "",
      error: undefined,
      sourceId: field?.optionsEditor?.sourceId,
      // The Description columns open by themselves when an option already has one.
      showDescriptions: options.some((option) => option.description !== undefined),
      maximized: false
    };
    this.host.paint();
  }

  /** One inline option as the editor works on it: its label and description, in the default language. */
  private static optionRow(option: InlineOption): OptionsEditorRow {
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
  public startMessagesEditor(path: string): void {
    const controller = this.host.ctrl;
    const nodeId = this.host.subjectId();
    if (!controller || !nodeId) {
      return;
    }
    const field = controller
      .inspectorModel(nodeId)
      ?.sections.flatMap((section) => section.fields)
      .find((candidate) => candidate.propertyPath === path);
    const catalog = authoredMessages(controller.draftProperty(nodeId, path));
    const isRoot = nodeId === controller.rootId();
    const label = isRoot ? undefined : labelText(controller.draftProperty(nodeId, "label"));
    // Every code the component's checks raise is a row (the whole form's on the root), in
    // the order the constraints declare them, whether or not it has wording yet; what the
    // author added beyond those follows. A known code carries its meaning beside it.
    const editorModel = field?.messagesEditor;
    const meanings = new Map(
      [...(editorModel?.usedCodes ?? []), ...(editorModel?.engineCodes ?? []), ...(editorModel?.hostCodes ?? [])].map((entry) => [entry.code, entry.label])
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
    this.optionsDiscard = undefined;
    this.optionsEditor = {
      nodeId,
      kind: "messages",
      path,
      title: this.host.words.text("optionsEditor.titleMessages", {
        name: isRoot ? this.host.words.text("shell.panel.form.short") : label && label.length > 0 ? label : nodeId
      }),
      rows,
      opened: structuredClone(rows),
      newValue: "",
      newLabel: "",
      error: undefined,
      sourceId: undefined,
      suggestions: InspectorOptionsDialog.messageCodeGroups(field?.messagesEditor, this.host.wordsFor(undefined)),
      maximized: false
    };
    this.host.paint();
  }

  /**
   * The code chips the messages editor offers: the codes beyond what the
   * component's own checks raise — those are rows already. On the form, the engine's other
   * codes and the page's, in view; on a field, all of them behind a "more" disclosure.
   */
  private static messageCodeGroups(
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
    return [{ title: builderText("optionsEditor.group.other", undefined, words), suggestions: chips([...editor.engineCodes, ...editor.hostCodes]), collapsed: true }];
  }

  /** Which button opened an options or messages editor. */
  private static optionsOpener(editor: { kind?: string | undefined; path: string }): { attribute: "data-options-edit" | "data-messages-edit"; path: string } {
    return { attribute: editor.kind === "messages" ? "data-messages-edit" : "data-options-edit", path: editor.path };
  }

  /**
   * Focus back on the button that opened the editor, so a keyboard user is not dropped at the
   * top of the panel. That very button (its own attribute and path), not the first opener in
   * the panel.
   * The panel keeps its scroll across the repaint; focus must not move it either.
   */
  private focusEditorOpener(opener: { attribute: "data-options-edit" | "data-messages-edit"; path?: string | undefined }): void {
    const target = [...this.host.root.querySelectorAll<HTMLElement>(`[${opener.attribute}]`)].find(
      (button) => opener.path === undefined || button.getAttribute(opener.attribute) === opener.path
    );
    target?.focus({ preventScroll: true });
  }

  private closeOptionsEditor(): void {
    const editor = this.optionsEditor;
    if (!editor) {
      return;
    }
    this.optionsEditor = undefined;
    this.optionsDiscard = undefined;
    this.host.paint();
    this.focusEditorOpener(InspectorOptionsDialog.optionsOpener(editor));
  }

  /**
   * Rows as the schema stores validation messages: a map from code to its default-language
   * text. `undefined` for no rows, so an emptied editor leaves no `messages: {}` behind.
   */
  private static messagesToSchema(rows: readonly OptionsEditorRow[]): Record<string, string> | undefined {
    // A raised code listed without wording is not an entry: the page's or engine's text applies.
    const worded = rows.filter((row) => optionsRowHasText(row));
    if (worded.length === 0) {
      return undefined;
    }
    const catalog: Record<string, string> = {};
    for (const row of worded) {
      // Defined, not assigned: a code named `__proto__` is an entry, not a prototype.
      Object.defineProperty(catalog, row.value.trim(), { value: row.label.trim(), enumerable: true, writable: true, configurable: true });
    }
    return catalog;
  }

  /** Why the message rows cannot be applied as they stand, or `undefined` when they can. */
  private static messagesProblem(rows: readonly OptionsEditorRow[], words?: BuilderTextOptions): string | undefined {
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
  private static optionsToSchema(rows: readonly OptionsEditorRow[]): InlineOption[] {
    return rows.map((row) => {
      const description = row.description?.trim() ?? "";
      return { value: row.value.trim(), label: row.label.trim() || row.value.trim(), ...(description.length > 0 ? { description } : {}) };
    });
  }

  /** Why the rows cannot be applied as they stand, or `undefined` when they can. */
  private static optionsProblem(rows: readonly OptionsEditorRow[], words?: BuilderTextOptions): string | undefined {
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

  public addOptionRow(): void {
    const editor = this.optionsEditor;
    if (!editor) {
      return;
    }
    const messages = editor.kind === "messages";
    const key = editor.newValue.trim();
    if (key.length === 0) {
      editor.error = this.host.words.text(messages ? "optionsEditor.err.enterCode" : "optionsEditor.err.enterKey");
      this.host.paint();
      return;
    }
    if (editor.rows.some((row) => row.value.trim() === key)) {
      editor.error = messages ? this.host.words.text("optionsEditor.err.codeHasMessage", { code: key }) : this.host.words.text("optionsEditor.err.keyExists", { key });
      this.host.paint();
      return;
    }
    editor.rows.push({ value: key, label: editor.newLabel.trim() });
    editor.newValue = "";
    editor.newLabel = "";
    editor.error = undefined;
    this.host.paint();
    // The next option is usually typed straight after this one.
    this.host.root.querySelector<HTMLElement>("[data-options-new='value']")?.focus();
  }

  private applyOptionsEditor(): void {
    const editor = this.optionsEditor;
    const controller = this.host.ctrl;
    if (!editor || !controller) {
      return;
    }
    const messages = editor.kind === "messages";
    // A half-typed add row is not dropped without a word.
    const unfinished = this.takePendingOptionRow(editor);
    if (unfinished) {
      editor.error = unfinished.message;
      this.captureOptionsFrame();
      this.host.paint();
      // Focus the box the problem is in: a clashing or missing key (a message's code) is in the
      // key box, the rest in the label box.
      this.host.root.querySelector<HTMLElement>(`[data-options-new='${unfinished.box}']`)?.focus();
      return;
    }
    const problem = messages
      ? InspectorOptionsDialog.messagesProblem(editor.rows, this.host.wordsFor(undefined))
      : InspectorOptionsDialog.optionsProblem(editor.rows, this.host.wordsFor(undefined));
    if (problem) {
      editor.error = problem;
      this.host.paint();
      return;
    }
    const { nodeId, path, rows } = editor;
    this.optionsEditor = undefined;
    this.optionsDiscard = undefined;
    // Straight into the form, one undo step: the dialog's Apply is the commit, not
    // a second draft the panel's Apply must then save.
    this.commitDialogEdits(controller, nodeId, [
      {
        path,
        value: messages ? InspectorOptionsDialog.messagesToSchema(rows) : InspectorOptionsDialog.optionsToSchema(rows)
      }
    ]);
    this.host.paint();
    this.focusEditorOpener(InspectorOptionsDialog.optionsOpener(editor));
  }

  /**
   * The add row as Apply finds it: nothing typed, nothing to do; a label, a row
   * (under its key, or one made from the label); a key with no label, the reason it is not
   * applied. A key some row already has is refused as Add refuses it. In the messages editor a
   * row needs both: a code and its message are a row, and either one alone is the reason it is
   * not applied (a code is never made from the message).
   */
  private takePendingOptionRow(editor: OptionsEditorView): { message: string; box: "value" | "label" } | undefined {
    const key = editor.newValue.trim();
    const label = editor.newLabel.trim();
    if (key.length === 0 && label.length === 0) {
      return undefined;
    }
    if (editor.kind === "messages") {
      if (key.length === 0) {
        return { message: this.host.words.text("optionsEditor.err.enterCode"), box: "value" };
      }
      if (editor.rows.some((row) => row.value.trim() === key)) {
        return { message: this.host.words.text("optionsEditor.err.codeHasMessage", { code: key }), box: "value" };
      }
      if (label.length === 0) {
        return { message: this.host.words.text("optionsEditor.err.messageEmpty", { code: key }), box: "label" };
      }
      editor.rows.push({ value: key, label });
      editor.newValue = "";
      editor.newLabel = "";
      return undefined;
    }
    if (label.length === 0) {
      return { message: this.host.words.text("optionsEditor.err.rowUnfinished", { n: editor.rows.length + 1 }), box: "label" };
    }
    const taken = new Set(editor.rows.map((row) => row.value.trim()));
    if (key.length > 0 && taken.has(key)) {
      return { message: this.host.words.text("optionsEditor.err.keyExists", { key }), box: "value" };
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
  public pasteOptionList(lines: readonly string[], after: number | undefined): void {
    const editor = this.optionsEditor;
    if (!editor) {
      return;
    }
    if (after === undefined) {
      // The pasted lines are the add row's content now; a key typed there would be left with no label.
      editor.newValue = "";
      editor.newLabel = "";
    }
    if (editor.rows.length + lines.length > MAX_IMPORTED_OPTIONS) {
      editor.error = this.host.words.text("optionsEditor.err.tooMany", { max: MAX_IMPORTED_OPTIONS });
      this.host.paint();
      return;
    }
    const taken = new Set([...editor.rows.map((row) => row.value.trim()), editor.newValue.trim()].filter((key) => key.length > 0));
    const pasted: OptionsEditorRow[] = lines.map((label) => ({ value: optionKeyFromLabel(label, taken), label }));
    const at = after === undefined ? editor.rows.length : Math.min(after + 1, editor.rows.length);
    editor.rows.splice(at, 0, ...pasted);
    editor.error = undefined;
    this.captureOptionsFrame();
    this.host.paint();
    this.host.root.querySelector<HTMLElement>(`[data-option-row="${at + pasted.length - 1}"][data-option-part="label"]`)?.focus();
  }

  /**
   * A keyed-text dialog's Apply: every value straight to the tree as one undo step,
   * the open draft kept in step by `setProperties`, so the panel shows no "Not applied" for it
   * and a later Apply of the panel cannot write the old value back. A value the tree already
   * holds is only set in the draft (no empty undo step). A text inside a list (a header or
   * footer part, `chrome.header.0.text`) is committed only while that part is the same in the
   * draft and the form; a part the draft added or moved stays a draft edit, applied with it.
   */
  private commitDialogEdits(controller: BuilderController, nodeId: string, edits: ReadonlyArray<{ path: string; value: unknown }>): void {
    const commits: Array<{ componentId: string; propertyPath: string; value: unknown }> = [];
    const drafted: Array<{ path: string; value: unknown }> = [];
    for (const edit of edits) {
      if (!InspectorOptionsDialog.commitsStraight(controller, nodeId, edit.path)) {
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
  private static commitsStraight(controller: BuilderController, nodeId: string, path: string): boolean {
    const segments = path.split(".");
    if (!segments.some((segment) => /^\d+$/.test(segment))) {
      return true;
    }
    // The part the text belongs to, whole (its text included): the same in the form and in the
    // draft, the write lands on what the author sees whatever the list's order; else not.
    const parent = segments.slice(0, -1).join(".");
    const committed = controller.getProperty(nodeId, parent);
    const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
    return isObject(committed) && sameConfigurationValue(committed, controller.draftProperty(nodeId, parent));
  }

  /** The working copy in the schema's own shape, whichever list the dialog is editing. */
  private editorToSchema(editor: OptionsEditorView): unknown {
    return editor.kind === "messages"
      ? (InspectorOptionsDialog.messagesToSchema(editor.rows) ?? {})
      : InspectorOptionsDialog.optionsToSchema(editor.rows);
  }

  /** Hands the working copy to the browser as an options.json download — the schema's own shape. */
  private exportOptions(): void {
    const editor = this.optionsEditor;
    if (!editor) {
      return;
    }
    if (typeof URL.createObjectURL !== "function") {
      editor.error = this.host.words.text("optionsEditor.err.downloads");
      this.host.paint();
      return;
    }
    const json = JSON.stringify(this.editorToSchema(editor), null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = editor.kind === "messages" ? "messages.json" : "options.json";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  /** Replaces the working copy with an uploaded options document (nothing is applied until Apply). */
  public importOptions(files: FileList | null): void {
    const editor = this.optionsEditor;
    const file = files?.[0];
    if (!editor || !file) {
      return;
    }
    const tooLarge = (): void => {
      const current = this.optionsEditor;
      if (current) {
        current.error = this.host.words.text("optionsEditor.err.tooLarge", { file: file.name, max: MAX_IMPORTED_OPTIONS });
        this.host.paint();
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
      const current = this.optionsEditor;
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
        current.error = this.host.words.text("optionsEditor.err.notJson", { file: file.name });
        this.host.paint();
        return;
      }
      const count = Array.isArray(parsed) ? parsed.length : parsed && typeof parsed === "object" ? Object.keys(parsed).length : 0;
      if (count > MAX_IMPORTED_OPTIONS) {
        tooLarge();
        return;
      }
      if (current.kind === "messages") {
        // The schema's own shape: a map from code to text. An empty map clears the list.
        const catalog = authoredMessages(parsed);
        const isMap = !!parsed && typeof parsed === "object" && !Array.isArray(parsed);
        if (!isMap || (Object.keys(parsed as object).length > 0 && Object.keys(catalog).length === 0)) {
          current.error = this.host.words.text("optionsEditor.err.notMessages", { file: file.name });
          this.host.paint();
          return;
        }
        current.rows = Object.entries(catalog).map(([code, text]) => ({ value: code, label: text }));
        current.error = undefined;
        this.host.paint();
        return;
      }
      const options = parseInlineOptions(parsed);
      if (!Array.isArray(parsed) || (parsed.length > 0 && options.length === 0)) {
        current.error = this.host.words.text("optionsEditor.err.notOptions", { file: file.name });
        this.host.paint();
        return;
      }
      current.rows = options.map(InspectorOptionsDialog.optionRow);
      current.showDescriptions = current.showDescriptions || options.some((option) => option.description !== undefined);
      current.error = undefined;
      this.host.paint();
    };
    reader.onerror = () => {
      const current = this.optionsEditor;
      if (current) {
        current.error = this.host.words.text("optionsEditor.err.unreadable", { file: file.name });
        this.host.paint();
      }
    };
    reader.readAsText(file);
  }

  /**
   * Remembers where the dialog is and how big it is — once the author has moved it (inline
   * `left`/`top`) or resized it from the corner (the browser writes inline `width`/`height`) —
   * so the repaint that follows a row edit draws it back in the same place.
   */
  public captureOptionsFrame(): void {
    captureDialogFrame(this.host.root.querySelector<HTMLDialogElement>("dialog[data-options-dialog]"), this.activeDialog());
  }

  /** Dragging the title bar moves the dialog; its buttons keep their own click behaviour. */
  public beginOptionsDrag(event: PointerEvent, handle: HTMLElement): void {
    beginDialogDrag(event, handle, handle.closest<HTMLDialogElement>("dialog[data-options-dialog]"), this.activeDialog(), () =>
      this.captureOptionsFrame()
    );
  }

  /** Full viewport, and back to wherever (and however large) the dialog was before. */
  private toggleOptionsMaximized(): void {
    const editor = this.activeDialog();
    if (!editor) {
      return;
    }
    if (!editor.maximized) {
      this.captureOptionsFrame();
    }
    editor.maximized = !editor.maximized;
    this.host.paint();
  }

  /** Routes a click inside the options editor; `true` when it was one. */
  public handleOptionsClick(target: Element): boolean {
    if (!this.optionsEditor) {
      return false;
    }
    // The discard question is modal over the dialog: its two answers are the only clicks.
    if (this.optionsDiscard) {
      if (target.closest?.("[data-options-discard-confirm]")) {
        this.closeOptionsEditor();
      } else if (target.closest?.("[data-options-discard-keep]")) {
        this.keepEditingOptions();
      }
      return true;
    }
    if (target.closest?.("[data-options-close]") || target.closest?.("[data-options-cancel]")) {
      this.closeOptionsEditor();
      return true;
    }
    if (target.closest?.("[data-options-apply]")) {
      this.applyOptionsEditor();
      return true;
    }
    if (target.closest?.("[data-options-add]")) {
      this.addOptionRow();
      return true;
    }
    const suggested = target.closest<HTMLButtonElement>("[data-options-suggest]");
    if (suggested) {
      if (!suggested.disabled) {
        // The key goes into the add row; the text is still the author's to write.
        this.optionsEditor.newValue = suggested.dataset.optionsSuggest ?? "";
        this.optionsEditor.error = undefined;
        this.host.paint();
        this.host.root.querySelector<HTMLElement>("[data-options-new='label']")?.focus();
      }
      return true;
    }
    if (target.closest?.("[data-options-export]")) {
      this.exportOptions();
      return true;
    }
    if (target.closest?.("[data-options-import]")) {
      this.host.root.querySelector<HTMLInputElement>("[data-options-file]")?.click();
      return true;
    }
    if (target.closest?.("[data-options-maximize]")) {
      this.toggleOptionsMaximized();
      return true;
    }
    if (target.closest?.("[data-options-descriptions]")) {
      // The columns come and go; what was typed in them stays on the rows either way.
      this.captureOptionsFrame();
      this.optionsEditor.showDescriptions = !this.optionsEditor.showDescriptions;
      this.host.paint();
      this.host.root.querySelector<HTMLElement>("[data-options-descriptions]")?.focus();
      return true;
    }
    const remove = target.closest<HTMLElement>("[data-options-remove]")?.dataset.optionsRemove;
    if (remove !== undefined) {
      this.optionsEditor.rows.splice(Number(remove), 1);
      this.optionsEditor.error = undefined;
      this.host.paint();
      return true;
    }
    // The page's wording copied into the row, to edit from rather than retype.
    const useDefault = target.closest<HTMLElement>("[data-options-default]")?.dataset.optionsDefault;
    if (useDefault !== undefined) {
      const row = this.optionsEditor.rows[Number(useDefault)];
      if (row?.fallback) {
        row.label = row.fallback.default;
      }
      this.optionsEditor.error = undefined;
      this.host.paint();
      this.host.root.querySelector<HTMLElement>(`[data-option-row="${useDefault}"][data-option-part="label"]`)?.focus();
      return true;
    }
    // A raised code's row stays; only its wording goes.
    const clear = target.closest<HTMLElement>("[data-options-clear]")?.dataset.optionsClear;
    if (clear !== undefined) {
      const row = this.optionsEditor.rows[Number(clear)];
      if (row) {
        row.label = "";
      }
      this.optionsEditor.error = undefined;
      this.host.paint();
      this.host.root.querySelector<HTMLElement>(`[data-option-row="${clear}"][data-option-part="label"]`)?.focus();
      return true;
    }
    const move = target.closest<HTMLElement>("[data-options-move]")?.dataset.optionsMove;
    if (move !== undefined) {
      const [from, delta] = move.split(":").map(Number);
      const to = (from ?? 0) + (delta ?? 0);
      const rows = this.optionsEditor.rows;
      if (from !== undefined && to >= 0 && to < rows.length) {
        const [row] = rows.splice(from, 1);
        if (row) {
          rows.splice(to, 0, row);
        }
        this.host.paint();
        // Focus follows the row: the same control at its new index — or, at the end of the
        // list where that one is disabled, the row's other move button.
        (
          this.host.root.querySelector<HTMLElement>(`[data-options-move="${to}:${delta}"]:not([disabled])`) ??
          this.host.root.querySelector<HTMLElement>(`[data-options-move="${to}:${-(delta ?? 0)}"]:not([disabled])`) ??
          this.host.root.querySelector<HTMLElement>(`[data-options-remove="${to}"]`)
        )?.focus();
      }
      return true;
    }
    // Any other click inside the dialog (a cell, the hint) is the dialog's own.
    return !!target.closest?.("dialog[data-options-dialog]");
  }

  /** Typing in the options editor edits the working copy in place — no repaint, so the caret stays. */
  public handleOptionsInput(target: HTMLInputElement): boolean {
    const editor = this.optionsEditor;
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

}
