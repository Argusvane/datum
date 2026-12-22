/**
 * The inspector's larger text editor: "Open larger" under a text too long for its box opens a
 * dialog with one large box on the draft's text. Done writes the draft, as typing in the small box
 * does, and applies nothing: the footer's Apply and Discard still govern it. It is drawn in the
 * options editor's frame, whose module (inspector-options-dialog.ts) also moves and maximizes it and
 * asks before a change in it is discarded; the state it keeps is the inspector's. Part of the
 * dialogs' lazy chunk (inspector-dialogs.ts); what a paint needs of it is inspector-open-larger.ts.
 */
import { largerTextKind } from "../../property-editor/long-text-model.js";
import { formLoad, hold } from "../../held.js";
import type { InspectorInternals } from "./inspector-shared.js";
import { textEditorStands, textField } from "./inspector-open-larger.js";

/** Opens the larger editor on the inspected component's drafted text at `path`. */
export function startTextEditor(panel: InspectorInternals, path: string): void {
  const nodeId = panel.subjectId();
  const field = textField(panel, path);
  const kind = field && largerTextKind(path, field.control);
  if (nodeId === undefined || !field || !kind) {
    return;
  }
  const text = field.value === undefined ? "" : String(field.value);
  panel.optionsDiscard = undefined;
  panel.textEditor = {
    nodeId,
    path,
    title: field.label,
    help: field.description ?? "",
    kind,
    text,
    opened: text,
    held: hold(
      formLoad(() => panel.ctrl),
      () => panel.subjectId()
    ),
    maximized: false
  };
  panel.paint();
}

/** Whether the large box holds another text than it opened on (a box reports every line break as `\n`). */
export function textEditorChanged(panel: InspectorInternals): boolean {
  const editor = panel.textEditor;
  return editor !== undefined && editor.text !== editor.opened.replace(/\r\n?/g, "\n") && editor.text !== editor.opened;
}

/** Typing in the large box edits the working text in place: no repaint, so the caret stays. */
export function handleTextEditorInput(panel: InspectorInternals, target: Element): void {
  if (panel.textEditor && target instanceof HTMLTextAreaElement && target.dataset.textEditorBox !== undefined) {
    panel.textEditor.text = target.value;
  }
}

/**
 * Closes the dialog, its text with it, and gives focus back to the button that opened it, or to the
 * setting's box when its text no longer needs the button. The panel keeps its scroll.
 */
export function closeTextEditor(panel: InspectorInternals, path = panel.textEditor?.path): void {
  panel.textEditor = undefined;
  panel.optionsDiscard = undefined;
  panel.paint();
  const at = (name: "openLarger" | "prop"): HTMLElement | undefined =>
    [...panel.root.querySelectorAll<HTMLElement>(name === "prop" ? "[data-prop]" : "[data-open-larger]")].find(
      (element) => element.dataset[name] === path
    );
  const button = at("openLarger");
  (button?.hidden === false ? button : at("prop"))?.focus({ preventScroll: true });
}

/** Done: a changed text goes to the draft, and the dialog closes. Nothing is applied. */
export function finishTextEditor(panel: InspectorInternals): void {
  const editor = panel.textEditor;
  if (!editor) {
    return;
  }
  const write = textEditorChanged(panel) && textEditorStands(panel);
  // Away before the write, whose paint would draw it again.
  panel.textEditor = undefined;
  if (write) {
    panel.ctrl?.setDraftProperty(editor.nodeId, editor.path, editor.text);
  }
  closeTextEditor(panel, editor.path);
}
