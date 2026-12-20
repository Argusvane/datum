/**
 * The inspector's larger text editor: "Open larger" under a text too long for its box opens a
 * dialog with one large box on the draft's text. Done writes the draft, as typing in the small box
 * does, and applies nothing: the footer's Apply and Discard still govern it. It is drawn in the
 * options editor's frame, whose module (inspector-options-dialog.ts) also moves and maximizes it and
 * asks before a change in it is discarded; the state it keeps is the inspector's.
 */
import type { InspectorField } from "../../property-editor/inspector-model.js";
import { largerTextKind } from "../../property-editor/long-text-model.js";
import { formLoad, hold } from "../../held.js";
import { followTextLength } from "../shared/inspector-fields.js";
import type { InspectorInternals } from "./inspector-shared.js";

/** The inspected component's setting at `path`, as the draft has it; none while the host manages it. */
function textField(panel: InspectorInternals, path: string): InspectorField | undefined {
  if (panel.managedSettingsValue.includes(path)) {
    return undefined;
  }
  return panel.ctrl
    ?.inspectorModel(panel.subjectId())
    ?.sections.flatMap((section) => section.fields)
    .find((field) => field.propertyPath === path);
}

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

/**
 * Whether the dialog that is up still stands on what it was opened on: the same form, the same
 * component, and a setting that is still the author's to edit. Once it does not, it goes, its text
 * with it, and its Done writes nothing.
 */
export function textEditorStands(panel: InspectorInternals): boolean {
  const editor = panel.textEditor;
  return editor !== undefined && editor.held() && textField(panel, editor.path) !== undefined;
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

/**
 * Every Open larger button put in step with the text its box holds. A button is shown and hidden in
 * place as the author types, and a repaint whose markup is the markup already on the page writes
 * nothing, so a discard would otherwise leave it as the typing had it.
 */
export function syncOpenLarger(root: ParentNode): void {
  for (const button of root.querySelectorAll<HTMLElement>("[data-open-larger]")) {
    const box = button
      .closest(".property-row")
      ?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input[data-prop], textarea[data-prop]");
    if (box) {
      followTextLength(box);
    }
  }
}
