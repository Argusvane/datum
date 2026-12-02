/**
 * The bar's file actions: the File menu and its keys, New, Open, Download and Save, the shared
 * save the person's Save and an assistant's both run, and the confirmation and error the shell
 * shows for them. Functions over the builder element, apart from it because they are one concern
 * the rest of the shell only starts.
 */
import type { ComponentNode } from "../../../core/schema/types.js";
import type { BuilderWords } from "../../logic/builder-texts.js";
import { definitionSizeProblem } from "../definition-size.js";
import type { BuilderController } from "../../controller/builder-controller.js";
import type { BuilderScheme } from "../panel-memory.js";
import type { DatumBuilderPrintElement } from "../../print/print-surface.js";
import { showBuilderModal } from "../modal-place.js";
import type { BuilderFileActions, BuilderFileActionDetail, BuilderSaveOutcome } from "./element-types.js";
import { isApplePlatform } from "./glyphs-and-keys.js";

/** The longest form file Open reads unless the host sets another cap: the 2 MiB the elements hold a definition to. */
export const MAX_OPEN_FILE_BYTES = 2 * 1024 * 1024;

/** A chosen file's text. FileReader rather than Blob.text(): the same result, and it also works under a test DOM. */
export function readFileText(file: Blob, unreadable: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error(unreadable));
    reader.readAsText(file);
  });
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : String(error);
}

/** Whether the keyboard's command key is ⌘ (the menu names Save's key as the platform does). */
/**
 * The Submit button File > New seeds, as it was placed: id "submit", a button whose
 * configuration is exactly its label and its Submit action, nothing else set on it. The
 * controller's own check of the same shape is private to it.
 */
export function isUntouchedSeededSubmit(node: ComponentNode): boolean {
  const { id, type, configuration, children, ...rest } = node;
  const set = Object.entries(configuration ?? {}).filter(([, value]) => value !== undefined);
  const { label, action } = (configuration ?? {}) as { label?: unknown; action?: unknown };
  return (
    id === "submit" &&
    type === "button" &&
    set.length === 2 &&
    label === "Submit" &&
    action === "submit" &&
    Object.values(children ?? {}).every((group) => (group?.length ?? 0) === 0) &&
    Object.values(rest).every((value) => value === undefined)
  );
}

/** What the bar's file actions read and drive on the builder element. */
export interface FileActionsHost extends HTMLElement {
  readonly rootNode: ShadowRoot;
  readonly ctrl: BuilderController;
  fileActionsValue: BuilderFileActions | undefined;
  maxDefinitionBytesValue: number;
  fileConfirmRun: (() => void) | undefined;
  fileConfirmOpener: HTMLElement | undefined;
  fileErrorSource: string | undefined;
  readonly words: BuilderWords;
  printEl: DatumBuilderPrintElement | undefined;
  readonly activeController: BuilderController;
  scheme: BuilderScheme;
  schemeToggleOffered(): boolean;
  toggleScheme(): void;
  syncHostSeparator(): void;
  suppliedFileActions(): Record<BuilderFileActionDetail["action"], boolean>;
  closeFileMenu(focusToggle?: boolean): void;
  fileSave(): void;
  runSave(trigger?: "agent"): Promise<BuilderSaveOutcome>;
  saving: boolean;
  fileNew(opener: HTMLElement): void;
  fileOpen(): void;
  fileDownload(): void;
  localeTargets: Map<string, string>;
  closeDocumentMenu(): void;
  readonly onFileMenuOutside: (event: MouseEvent) => void;
}

/** Which of the file actions the host supplied: each has a button on the bar, the rest none. */
export function suppliedFileActions(shell: FileActionsHost): Record<BuilderFileActionDetail["action"], boolean> {
  const actions = shell.fileActionsValue;
  return {
    new: typeof actions?.new === "function",
    open: typeof actions?.open === "function",
    download: typeof actions?.download === "function",
    save: typeof actions?.save === "function"
  };
}

export function hasFileActions(shell: FileActionsHost): boolean {
  const supplied = shell.suppliedFileActions();
  return supplied.new || supplied.open || supplied.download || supplied.save;
}

/** Shows a button for each file action supplied, and the group only with one; a group put away takes its message and its question with it. */
export function syncFileActions(shell: FileActionsHost): void {
  const group = shell.rootNode.querySelector<HTMLElement>("[data-file-actions]");
  if (!group) {
    return;
  }
  const supplied = shell.suppliedFileActions();
  const show = (selector: string, on: boolean): void => {
    const button = group.querySelector<HTMLElement>(selector);
    if (button) {
      button.hidden = !on;
    }
  };
  show("[data-file-new]", supplied.new);
  show("[data-file-open]", supplied.open);
  show("[data-file-download]", supplied.download);
  show("[data-file-save]", supplied.save);
  // A rule between Save and the rest, only when there is a rest.
  show("[data-file-save-sep]", supplied.save && (supplied.new || supplied.open || supplied.download));
  const label = group.querySelector<HTMLElement>("[data-file-save] .file-item-label");
  if (label) {
    label.textContent = shell.saving ? shell.words.text("shell.file.saving") : shell.fileActionsValue?.saveLabel?.trim() || shell.words.text("shell.file.save");
  }
  const key = group.querySelector<HTMLElement>("[data-file-save-key]");
  if (key) {
    key.textContent = isApplePlatform() ? "⌘S" : "Ctrl+S";
  }
  // Dark mode keeps the menu on the bar even when the host supplies no file action.
  const schemeToggle = shell.schemeToggleOffered();
  show("[data-file-scheme]", schemeToggle);
  show("[data-file-scheme-sep]", schemeToggle && hasFileActions(shell));
  // The item names the scheme it switches to: "Light mode" under a sun while dark is on.
  const dark = shell.scheme === "dark";
  const schemeLabel = group.querySelector<HTMLElement>("[data-file-scheme-label]");
  if (schemeLabel) {
    schemeLabel.textContent = shell.words.text(dark ? "shell.menu.lightMode" : "shell.menu.darkMode");
  }
  show("[data-file-scheme-moon]", !dark);
  show("[data-file-scheme-sun]", dark);
  group.hidden = !hasFileActions(shell) && !schemeToggle;
  if (group.hidden) {
    showFileError(shell, undefined);
    closeFileConfirm(shell);
    shell.closeFileMenu();
  }
  shell.syncHostSeparator();
}

// The file menu: a menu button, its items roved by the arrows as the document menu's are.
export function fileMenuEl(shell: FileActionsHost): HTMLElement | null {
  return shell.rootNode.querySelector<HTMLElement>("[data-file-menu-list]");
}

export function fileMenuItems(shell: FileActionsHost): HTMLElement[] {
  return [...(fileMenuEl(shell)?.querySelectorAll<HTMLElement>("[role=menuitem]:not([hidden]):not([disabled])") ?? [])];
}

export function openFileMenu(shell: FileActionsHost, focus: "first" | "last" | "none" = "first"): void {
  const menu = fileMenuEl(shell);
  if (!menu) {
    return;
  }
  shell.closeDocumentMenu();
  menu.hidden = false;
  shell.rootNode.querySelector<HTMLElement>("[data-file-menu]")?.setAttribute("aria-expanded", "true");
  window.addEventListener("click", shell.onFileMenuOutside);
  const items = fileMenuItems(shell);
  if (focus !== "none") {
    (focus === "first" ? items[0] : items.at(-1))?.focus();
  }
}

export function closeFileMenu(shell: FileActionsHost, focusToggle = false): void {
  const menu = fileMenuEl(shell);
  if (!menu || menu.hidden) {
    return;
  }
  menu.hidden = true;
  window.removeEventListener("click", shell.onFileMenuOutside);
  const toggle = shell.rootNode.querySelector<HTMLElement>("[data-file-menu]");
  toggle?.setAttribute("aria-expanded", "false");
  if (focusToggle) {
    toggle?.focus();
  }
}

/** The menu's keys: the arrows, Home and End walk the items; Escape and Tab put it away. */
export function onFileMenuKeyDown(shell: FileActionsHost, event: KeyboardEvent): void {
  const target = event.target as HTMLElement | null;
  const menu = fileMenuEl(shell);
  if (!menu) {
    return;
  }
  if (target?.dataset?.fileMenu !== undefined) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openFileMenu(shell, event.key === "ArrowDown" ? "first" : "last");
    }
    return;
  }
  if (menu.hidden || !menu.contains(target)) {
    return;
  }
  const items = fileMenuItems(shell);
  const index = items.indexOf(target as HTMLElement);
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    shell.closeFileMenu(true);
  } else if (event.key === "Tab") {
    shell.closeFileMenu();
  } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) && items.length > 0) {
    event.preventDefault();
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }
}

/**
 * Save: past the unsaved-edits guard (an edit still in a panel is not in the form yet), the
 * host's save. One at a time: while a save the host returned is pending, the item says
 * "Saving…" and another is not started.
 */
export function fileSave(shell: FileActionsHost): void {
  const save = shell.fileActionsValue?.save;
  if (typeof save !== "function" || shell.saving) {
    return;
  }
  shell.activeController.requestLeave(() => {
    void shell.runSave();
  });
}

/**
 * The host's save itself, past whatever guard its caller applied: the person's {@link fileSave}
 * (behind the unsaved-edits prompt) and an assistant's {@link requestSave} (which never raises
 * one) share it, so both go through the one "Saving…" latch, mark the languages saved, tell the
 * host (`builder-file-action`) and show a failure beside the File menu alike. Answers how it
 * ended; the person's path ignores the answer. `trigger` reaches the host's save and the event.
 */
export function runSave(shell: FileActionsHost, trigger?: "agent"): Promise<BuilderSaveOutcome> {
  const run = shell.fileActionsValue?.save;
  if (typeof run !== "function") {
    return Promise.resolve({ status: "no-save" });
  }
  if (shell.saving) {
    return Promise.resolve({ status: "busy" });
  }
  flushPrintWrites(shell);
  let result: void | Promise<void>;
  const localeChanges = shell.ctrl.localeChangesSinceSave();
  const changed = localeChanges.removed.length > 0 || localeChanges.renamed.length > 0;
  const asked = trigger === undefined ? {} : { trigger };
  try {
    result = run({ localeChanges, ...asked });
  } catch (error) {
    return Promise.resolve(saveFailed(shell, error));
  }
  const saved = (): BuilderSaveOutcome => {
    fileActionDone(shell, { action: "save", ...(changed ? { localeChanges } : {}), ...asked });
    return { status: "saved", ...(changed ? { localeChanges } : {}) };
  };
  if (!(result instanceof Promise)) {
    shell.ctrl.markLocalesSaved();
    shell.localeTargets = new Map();
    return Promise.resolve(saved());
  }
  // The languages the save was handed are the baseline at once: one renamed or removed while it
  // is pending is the next save's to hand over. A failure puts the baseline back, that move on top.
  const unsaved = shell.ctrl.markLocalesSaving();
  shell.localeTargets = new Map();
  setSaving(shell, true, trigger);
  return result.then(
    () => {
      setSaving(shell, false);
      return saved();
    },
    (error: unknown) => {
      setSaving(shell, false);
      unsaved();
      shell.localeTargets = new Map(shell.ctrl.localeChangesSinceSave().renamed.map((entry) => [entry.from, entry.to]));
      return saveFailed(shell, error);
    }
  );
}

/**
 * Print holds a typed value for a moment before it writes it to the form and has no leave guard to
 * ask first, so a file action that reads or replaces the form (Save by key, an assistant's save,
 * Download, New, Open) lets it write now: the form it reads is the one the author sees.
 */
export function flushPrintWrites(shell: FileActionsHost): void {
  shell.printEl?.flushWrites();
}

/** A save the host threw or rejected: its words beside the File menu, and in the answer. */
export function saveFailed(shell: FileActionsHost, error: unknown): BuilderSaveOutcome {
  const message = errorMessage(error);
  showFileError(shell, shell.words.text("shell.file.saveFailed", { reason: message }), "[data-file-menu]");
  return { status: "failed", message };
}

/**
 * Save's item while the host's save is pending: busy, and named so. An assistant's save
 * (`trigger: "agent"`) never disables the item while the person's focus is on it (an
 * assistant does not take the person's focus): a disabled button drops focus to the page, so it
 * is `aria-disabled` then, which says the same, and nothing starts a second save while `saving`
 * ({@link fileSave} and {@link runSave} both check it). The person's own Save has put the menu
 * away and moved focus to its button before this runs.
 */
export function setSaving(shell: FileActionsHost, on: boolean, trigger?: "agent"): void {
  shell.saving = on;
  const item = shell.rootNode.querySelector<HTMLButtonElement>("[data-file-save]");
  if (item) {
    const focused = on && trigger === "agent" && shell.rootNode.activeElement === item;
    item.toggleAttribute("aria-busy", on);
    item.disabled = on && !focused;
    if (focused) {
      item.setAttribute("aria-disabled", "true");
    } else {
      item.removeAttribute("aria-disabled");
    }
    const label = item.querySelector<HTMLElement>(".file-item-label");
    if (label) {
      label.textContent = on ? shell.words.text("shell.file.saving") : shell.fileActionsValue?.saveLabel?.trim() || shell.words.text("shell.file.save");
    }
  }
}

/** Binds the file actions' controls in freshly built markup: the group's buttons, the file picker, the confirmation. */
export function wireFileActions(shell: FileActionsHost): void {
  // Fresh markup: a question the old markup was asking is gone with it.
  shell.fileConfirmRun = undefined;
  shell.fileConfirmOpener = undefined;
  const group = shell.rootNode.querySelector<HTMLElement>("[data-file-actions]");
  group?.addEventListener("click", (event) => onFileActionsClick(shell, event));
  group?.addEventListener("keydown", (event) => onFileMenuKeyDown(shell, event as KeyboardEvent));
  const input = shell.rootNode.querySelector<HTMLInputElement>("[data-file-input]");
  input?.addEventListener("change", () => onFileChosen(shell, input));
  const dialog = fileConfirmEl(shell);
  if (!dialog) {
    return;
  }
  dialog.addEventListener("click", (event) => {
    const path = event.composedPath() as HTMLElement[];
    if (path.some((el) => el?.dataset?.fileConfirmOk !== undefined)) {
      answerFileConfirm(shell, true);
    } else if (path.some((el) => el?.dataset?.fileConfirmCancel !== undefined)) {
      answerFileConfirm(shell, false);
    }
  });
  // Escape is Cancel: the modal dialog's own cancel, or the key itself where it is only open.
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    answerFileConfirm(shell, false);
  });
  dialog.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      answerFileConfirm(shell, false);
    }
  });
}

/** A click in the file actions' group: a file button, or the message's Dismiss. Matched along the path, like the bar's other buttons. */
export function onFileActionsClick(shell: FileActionsHost, event: Event): void {
  const path = event.composedPath() as HTMLElement[];
  const has = (key: string): HTMLElement | undefined => path.find((el) => el?.dataset?.[key] !== undefined);
  if (has("fileMenu")) {
    if (fileMenuEl(shell)?.hidden === false) {
      shell.closeFileMenu();
    } else {
      openFileMenu(shell);
    }
    return;
  }
  // An item puts the menu away first; focus goes back to the menu's button, where a
  // confirmation also hands it back.
  if (path.some((el) => el?.getAttribute?.("role") === "menuitem")) {
    shell.closeFileMenu(true);
  }
  if (has("fileScheme")) {
    shell.toggleScheme();
    return;
  }
  if (has("fileSave")) {
    shell.fileSave();
    return;
  }
  if (has("fileErrorDismiss")) {
    const source = shell.fileErrorSource;
    showFileError(shell, undefined);
    // The button that had focus is gone with the message: the file button it was about takes
    // it (Open for a refused file, Download for "not available"), else the first one shown.
    const about = source ? shell.rootNode.querySelector<HTMLElement>(source) : null;
    const target =
      // An item counts only while the menu around it is open: focus cannot land in a shut menu.
      about?.isConnected && about.closest("[hidden]") === null
        ? about
        : shell.rootNode.querySelector<HTMLElement>("[data-file-actions] .bar-btn:not([hidden]):not([data-file-error-dismiss])");
    target?.focus();
    return;
  }
  if (has("fileNew")) {
    shell.fileNew(shell.rootNode.querySelector<HTMLElement>("[data-file-menu]") ?? has("fileNew")!);
    return;
  }
  if (has("fileOpen")) {
    shell.fileOpen();
    return;
  }
  if (has("fileDownload")) {
    shell.fileDownload();
  }
}

/**
 * New: past the unsaved-edits guard, the host's empty form in place of this one — asked
 * first, unless the form has nothing to lose (see {@link formIsEmpty} and the host's
 * `isEmpty`).
 */
export function fileNew(shell: FileActionsHost, opener: HTMLElement): void {
  if (typeof shell.fileActionsValue?.new !== "function") {
    return;
  }
  showFileError(shell, undefined);
  shell.activeController.requestLeave(() => {
    flushPrintWrites(shell);
    const run = (): void => {
      const action = shell.fileActionsValue?.new;
      if (typeof action !== "function") {
        return;
      }
      action();
      fileActionDone(shell, { action: "new" });
    };
    // Asked after the guard: a Save there may have been the form's first component. The host
    // has the last word on what else the form holds (PDF layouts, journeys).
    if (formIsEmpty(shell) && (shell.fileActionsValue?.isEmpty?.() ?? true)) {
      run();
      return;
    }
    askFileConfirm(shell,
      {
        title: shell.words.text("shell.file.new"),
        message: shell.words.text("shell.file.newConfirm.message"),
        ok: shell.words.text("shell.file.newConfirm.ok"),
        opener
      },
      run
    );
  });
}

/**
 * Whether the form as committed has nothing a New would lose: no component, nothing set on
 * the form itself (title, header and footer), no languages. A New then asks nothing. A setting
 * cleared on the Form panel can stay behind as a key with no value, which is nothing set.
 * The one Submit button File > New seeds, untouched, is not a component to lose: a New straight
 * after a New asks nothing (the seed is the same form).
 */
export function formIsEmpty(shell: FileActionsHost): boolean {
  const root = shell.ctrl.snapshot();
  return (
    Object.values(root.children ?? {}).every((group) => (group ?? []).every(isUntouchedSeededSubmit)) &&
    Object.values(root.configuration ?? {}).every((value) => value === undefined) &&
    shell.ctrl.localization() === undefined
  );
}

/** Open: the file picker, opened here, inside the author's click — a picker opens on a gesture only. */
export function fileOpen(shell: FileActionsHost): void {
  if (typeof shell.fileActionsValue?.open !== "function") {
    return;
  }
  shell.rootNode.querySelector<HTMLInputElement>("[data-file-input]")?.click();
}

export function onFileChosen(shell: FileActionsHost, input: HTMLInputElement): void {
  const file = input.files?.[0];
  // Cleared so the same file can be chosen again (after fixing it): a file input reports a
  // change only when its value changes.
  input.value = "";
  if (file) {
    void openFile(shell, file);
  }
}

/**
 * Reads the chosen file and hands it to the host to check. A refusal shows on the bar; a
 * file the host accepts goes, past the unsaved-edits guard and a confirmation, in place of
 * this form.
 */
export async function openFile(shell: FileActionsHost, file: File): Promise<void> {
  const name = file.name;
  // A refusal of an earlier file is about that file, not this one: it goes as soon as another is chosen.
  showFileError(shell, undefined);
  // Measured before it is read: a file past the cap is never read into memory, let alone parsed.
  const tooLarge = definitionSizeProblem(file.size, shell.maxDefinitionBytesValue);
  if (tooLarge !== undefined) {
    showFileError(shell, shell.words.text("shell.file.readFailed", { name, reason: tooLarge }), "[data-file-open]");
    return;
  }
  let text: string;
  try {
    text = await readFileText(file, shell.words.text("shell.file.unreadable"));
  } catch (error) {
    showFileError(shell, shell.words.text("shell.file.readFailed", { name, reason: errorMessage(error) }), "[data-file-open]");
    return;
  }
  const open = shell.fileActionsValue?.open;
  if (typeof open !== "function") {
    return;
  }
  let apply: () => void;
  try {
    apply = await open({ name, text });
  } catch (error) {
    showFileError(shell, shell.words.text("shell.file.openFailed", { name, reason: errorMessage(error) }), "[data-file-open]");
    return;
  }
  if (typeof apply !== "function") {
    return;
  }
  const opener = shell.rootNode.querySelector<HTMLElement>("[data-file-menu]") ?? undefined;
  shell.activeController.requestLeave(() => {
    flushPrintWrites(shell);
    askFileConfirm(shell,
      { title: shell.words.text("shell.file.openConfirm.title"), message: shell.words.text("shell.file.openConfirm.message", { name }), ok: shell.words.text("shell.file.openConfirm.ok"), opener },
      () => {
        try {
          apply();
        } catch (error) {
          showFileError(shell, shell.words.text("shell.file.openFailed", { name, reason: errorMessage(error) }), "[data-file-open]");
          return;
        }
        fileActionDone(shell, { action: "open", name });
      }
    );
  });
}

/** Download: past the unsaved-edits guard (an edit still in the inspector is not in the file yet), the host's file as a download. */
export function fileDownload(shell: FileActionsHost): void {
  if (typeof shell.fileActionsValue?.download !== "function") {
    return;
  }
  shell.activeController.requestLeave(() => {
    const download = shell.fileActionsValue?.download;
    if (typeof download !== "function") {
      return;
    }
    flushPrintWrites(shell);
    if (typeof URL.createObjectURL !== "function") {
      showFileError(shell, shell.words.text("shell.file.noDownload"), "[data-file-download]");
      return;
    }
    const file = download();
    const url = URL.createObjectURL(new Blob([file.text], { type: file.type ?? "application/json" }));
    const anchor = shell.ownerDocument.createElement("a");
    anchor.href = url;
    anchor.download = file.name;
    anchor.hidden = true;
    shell.rootNode.append(anchor);
    anchor.click();
    anchor.remove();
    // Revoked a moment later rather than at once: a browser may start reading the blob only after the click.
    setTimeout(() => {
      if (typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(url);
      }
    }, 1000);
    fileActionDone(shell, { action: "download", name: file.name });
  });
}

/**
 * A file action completed: any old message goes, and the host hears which one. After an
 * assistant's save the message stays while the person's focus is in it (its Dismiss): hiding it
 * would drop that focus to the page, and their Dismiss puts it away.
 */
export function fileActionDone(shell: FileActionsHost, detail: BuilderFileActionDetail): void {
  const box = shell.rootNode.querySelector<HTMLElement>("[data-file-error]");
  if (detail.trigger !== "agent" || !box?.contains(shell.rootNode.activeElement)) {
    showFileError(shell, undefined);
  }
  shell.dispatchEvent(
    new CustomEvent<BuilderFileActionDetail>("builder-file-action", { detail, bubbles: true, composed: true })
  );
}

/**
 * Shows a message beside the file actions (replacing any before it), or with `undefined` puts
 * it away. `source` is the selector of the file button it is about, which Dismiss hands focus
 * back to. The line is cut short on the bar, so its title carries the whole of it; the alert
 * reads the whole of it either way.
 */
export function showFileError(shell: FileActionsHost, message: string | undefined, source?: string): void {
  shell.fileErrorSource = message === undefined ? undefined : source;
  const box = shell.rootNode.querySelector<HTMLElement>("[data-file-error]");
  const text = box?.querySelector<HTMLElement>("[data-file-error-message]");
  if (!box || !text) {
    return;
  }
  box.hidden = message === undefined;
  text.textContent = message ?? "";
  if (message === undefined) {
    text.removeAttribute("title");
  } else {
    text.title = message;
  }
}

export function fileConfirmEl(shell: FileActionsHost): HTMLDialogElement | null {
  return shell.rootNode.querySelector<HTMLDialogElement>("[data-file-confirm]");
}

/**
 * Asks before a file action replaces the form, in a modal dialog in the look of the panels'
 * unsaved-changes prompt; `run` runs on its OK. Focus starts on Cancel: the destructive
 * answer takes a deliberate move. A newer question replaces one still up.
 */
export function askFileConfirm(shell: FileActionsHost, ask: { title: string; message: string; ok: string; opener?: HTMLElement | undefined }, run: () => void): void {
  const dialog = fileConfirmEl(shell);
  if (!dialog) {
    return;
  }
  closeFileConfirm(shell);
  const title = dialog.querySelector<HTMLElement>("[data-file-confirm-title]");
  const message = dialog.querySelector<HTMLElement>("[data-file-confirm-message]");
  const ok = dialog.querySelector<HTMLElement>("[data-file-confirm-ok]");
  if (title) {
    title.textContent = ask.title;
  }
  if (message) {
    message.textContent = ask.message;
  }
  if (ok) {
    ok.textContent = ask.ok;
  }
  shell.fileConfirmRun = run;
  shell.fileConfirmOpener = ask.opener;
  let modal = false;
  if (typeof dialog.showModal === "function") {
    try {
      showBuilderModal(dialog);
      modal = true;
    } catch {
      modal = false;
    }
  }
  if (!modal) {
    // No modal dialogs here (a test DOM): open, and answered the same way.
    dialog.setAttribute("open", "");
  }
  dialog.querySelector<HTMLElement>("[data-file-confirm-cancel]")?.focus();
}

/** The confirmation's answer: it goes away, focus goes back to the button that asked, and OK runs the action. */
export function answerFileConfirm(shell: FileActionsHost, ok: boolean): void {
  const run = shell.fileConfirmRun;
  const opener = shell.fileConfirmOpener;
  closeFileConfirm(shell);
  if (!run) {
    return;
  }
  if (opener?.isConnected && !opener.hidden) {
    opener.focus();
  }
  if (ok) {
    run();
  }
}

export function closeFileConfirm(shell: FileActionsHost): void {
  shell.fileConfirmRun = undefined;
  shell.fileConfirmOpener = undefined;
  const dialog = fileConfirmEl(shell);
  if (!dialog) {
    return;
  }
  if (dialog.hasAttribute("open") && typeof dialog.close === "function") {
    try {
      dialog.close();
    } catch {
      // Closed below regardless.
    }
  }
  dialog.removeAttribute("open");
}
