/**
 * What the larger text editor needs on every paint, kept out of its lazy chunk
 * (inspector-dialogs.ts): Open larger shown and hidden with its box's text, and whether the dialog
 * that is up still stands on what it was opened on. The dialog itself is inspector-text-dialog.ts.
 */
import { fieldAt, type InspectorField } from "../../property-editor/inspector-model.js";
import { followTextLength } from "../shared/inspector-fields.js";
import type { InspectorInternals } from "./inspector-shared.js";

/** The inspected component's setting at `path`, as the draft has it; none while the host manages it. */
export function textField(panel: InspectorInternals, path: string): InspectorField | undefined {
  if (panel.managedSettingsValue.includes(path)) {
    return undefined;
  }
  return fieldAt(panel.ctrl?.inspectorModel(panel.subjectId()), path);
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
