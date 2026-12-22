/**
 * The inspector's edits: what typing, choosing, pasting and leaving a box do. The filter box's
 * text, the options editor's boxes and file, a mode's root choice, and every box, select and tick
 * of the tabs, each routed to the draft it writes; and leaving a box, which sends a live box's
 * plain change and remembers where Keep editing goes back to. The inspector calls `bindEdits`
 * where it binds its other listeners, handing itself over as an {@link InspectorInternals}.
 */
import { parseExpressionJson } from "../../property-editor/rules-model.js";
import { PATTERN_PRESET_PATH } from "../../property-editor/inspector-model.js";
import { loadedDialogs } from "./inspector-dialogs-loader.js";
import { commitFormulaEdit, handleRulesEdit } from "./inspector-rules.js";
import { numberBoxValue, type InspectorInternals } from "./inspector-shared.js";
import { focusOf } from "./inspector-focus.js";
import { applyJsonEdit } from "./inspector-json.js";
import { followGrowingText, pasteOnOneLine } from "../shared/growing-text.js";
import { followChoice, followTextLength } from "../shared/inspector-fields.js";
import { applyFileChoice, applyFileEdit, applyPatternPreset, applyValueMapEdit } from "./inspector-field-edits.js";

/**
 * A `<select>` commits on `change`; text/number/checkbox stream on `input`. Routing each
 * control to only its own event keeps one write per interaction even though browsers fire
 * both for a select.
 *
 * Everything here writes to the controller's *draft*, never the tree — Save is what makes
 * an edit real, and it lands as a single undo entry rather than one per keystroke.
 */
function applyPropertyEdit(panel: InspectorInternals, target: HTMLElement, eventType: "input" | "change"): void {
  const path = target.dataset.prop;
  const nodeId = panel.subjectId();
  if (!nodeId || !path) {
    return;
  }
  if (path === "id") {
    if (eventType === "input") {
      panel.ctrl?.setDraftId(nodeId, (target as HTMLInputElement).value);
    }
    return;
  }
  const control = target.dataset.control ?? "text";
  // A file input fires `change` alone, like a select.
  if (eventType !== (control === "select" || control === "file" ? "change" : "input")) {
    return;
  }
  const input = target as HTMLInputElement;
  // A choice paints nothing: what it says under the box follows it in place.
  if (target instanceof HTMLSelectElement) {
    followChoice(target);
  }
  // The Format box is no property: its choice becomes a pattern and a message in the draft.
  if (path === PATTERN_PRESET_PATH) {
    applyPatternPreset(panel, nodeId, input.value);
    return;
  }
  if (control === "file") {
    void applyFileEdit(panel, nodeId, path, input);
    return;
  }
  if (control === "expression") {
    // Streams like a text box, but only JSON that parses reaches the draft: the text as
    // typed and the parse failure stay in the panel (see ExpressionWorkingState), so a
    // half-written expression neither clobbers the last good one nor vanishes on repaint.
    // Blank parses to `undefined`, which clears the property.
    const working = panel.expressions(nodeId);
    const text = (target as HTMLTextAreaElement).value;
    working.texts.set(path, text);
    const parsed = parseExpressionJson(text);
    if (parsed.ok) {
      working.errors.delete(path);
      panel.ctrl?.setDraftProperty(nodeId, path, parsed.expression);
    } else {
      working.errors.set(path, parsed.error);
      panel.paint();
    }
    return;
  }
  let value: boolean | number | string | undefined;
  if (control === "checkbox") {
    value = input.checked;
  } else if (control === "number") {
    value = numberBoxValue(input.value);
  } else {
    value = input.value;
  }
  if (
    control === "checkbox" ||
    (control === "select" && panel.ctrl?.inspectorModel(nodeId)?.shapeDependsOn?.includes(path))
  ) {
    // A choice that decides which fields are drawn (a source's kind) is a plain write: the panel paints the fields that appear.
    panel.ctrl?.setDraftProperty(nodeId, path, value);
  } else {
    panel.writeBoxLive(nodeId, path, value);
  }
}

function routeEdit(panel: InspectorInternals, event: Event, eventType: "input" | "change"): void {
  const target = event.target as HTMLElement;
  const nodeId = panel.subjectId();
  // A binding's named style option (the Style tab) sets its class in the draft's cssClass in one write; a class of a
  // group takes the group's others with it, and the group's "Default" choice takes them all away. The inputs keep their
  // own checked state (a radio group unchecks its rivals itself) and the write is live, so the tab is not repainted:
  // the radio the author is arrowing through stays the one with focus.
  const styleOption = target.dataset.styleOption;
  const styleGroupClear = target.dataset.styleGroupClear;
  if (styleOption !== undefined || styleGroupClear !== undefined) {
    if (eventType === "change" && nodeId !== undefined && panel.ctrl) {
      const controller = panel.ctrl;
      if (styleOption !== undefined) {
        panel.writeStyleLive(nodeId, (meta) =>
          controller.setStyleClass(nodeId, styleOption, (target as HTMLInputElement).checked, meta)
        );
      } else if (styleGroupClear !== undefined && (target as HTMLInputElement).checked) {
        panel.writeStyleLive(nodeId, (meta) => controller.clearStyleGroup(nodeId, styleGroupClear, meta));
      }
    }
    return;
  }
  // Identity boxes edit FormDefinition.id / version / schemaVersion through the root's
  // draft: streamed per keystroke, committed on Save.
  const identityField = target.dataset.identityField;
  if (identityField !== undefined) {
    if (eventType === "input") {
      panel.setIdentityField(identityField, (target as HTMLInputElement).value);
    }
    return;
  }
  // The Formulas section's policy: a property of the form root, drafted with the others.
  if (target.dataset.formulaErrors !== undefined) {
    if (eventType === "change" && panel.ctrl) {
      panel.setFormulaErrors((target as HTMLSelectElement).value);
    }
    return;
  }
  // The Browser assistants section's select: a property of the form root, drafted with the others.
  if (target.dataset.agentTools !== undefined) {
    if (eventType === "change" && panel.ctrl) {
      panel.setAgentTools((target as HTMLSelectElement).value);
    }
    return;
  }
  // Another mode's row on the form's settings: drafted on the root, like the identity.
  const rootSetting = target.dataset.rootSetting;
  if (rootSetting !== undefined) {
    const row = panel
      .shownModeSettings()
      .flatMap((group) => group.rows)
      .find((entry) => entry.id === rootSetting);
    if (eventType === "change" && row) {
      const value = (target as HTMLSelectElement).value;
      // A choice that settles something at once (which journey is the default)
      // is committed by the mode before the value is drafted.
      row.choose?.(value);
      panel.ctrl?.setDraftRootSetting(row, value);
    }
    return;
  }
  // The JSON view's plain box (before the editor loads, or if it never does) edits as the editor does.
  if (target.dataset.jsonEdit !== undefined) {
    if (eventType === "input" && nodeId !== undefined) {
      applyJsonEdit(panel, nodeId, (target as HTMLTextAreaElement).value);
    }
    return;
  }
  const valueMapRow = target.dataset.valueMapRow;
  if (valueMapRow !== undefined) {
    if (eventType === "change" && nodeId) {
      applyValueMapEdit(
        panel,
        nodeId,
        target.dataset.valueMapProp ?? "values",
        valueMapRow,
        (target as HTMLSelectElement).value
      );
    }
    return;
  }
  const fileChoice = target.dataset.fileChoice;
  if (fileChoice !== undefined) {
    if (eventType === "change" && nodeId) {
      applyFileChoice(panel, nodeId, fileChoice, target as HTMLSelectElement);
    }
    return;
  }
  if (nodeId && target.dataset.rule !== undefined) {
    const isSelect = target instanceof HTMLSelectElement;
    // Same rule as above: a select commits on `change`, everything else streams on `input`.
    if (eventType === (isSelect ? "change" : "input")) {
      handleRulesEdit(panel, target, nodeId);
    }
    return;
  }
  applyPropertyEdit(panel, target, eventType);
}

/**
 * Binds the panel's edits on its shadow root. Listeners of one event run in the order they are
 * added, so the filter's `input` comes before the options editor's, and both before the tabs'
 * boxes; a mode's root choice and the options editor's file take `change` before the tabs do.
 */
export function bindEdits(panel: InspectorInternals): void {
  // The filter draws the body alone, so the box keeps its focus, caret and composition through
  // every keystroke.
  panel.root.addEventListener("input", (event) => {
    const target = event.target as Partial<HTMLElement> | null;
    if (target?.dataset?.propertyFilter === undefined) {
      return;
    }
    panel.setFilterText((target as HTMLInputElement).value);
  });

  // The options editor: typing edits its working copy in place; choosing a file imports one. The
  // larger text editor's box likewise. Only the dialogs' chunk opens one, so with a dialog up it is in.
  panel.root.addEventListener("input", (event) => {
    const dialogs = loadedDialogs();
    if (!dialogs) {
      return;
    }
    const target = event.target as Element;
    dialogs.handleTextEditorInput(panel, target);
    if (panel.optionsEditor && target instanceof HTMLInputElement) {
      dialogs.handleOptionsInput(panel, target);
    }
  });
  // A list pasted into an option's key or label box, or into the add row, is one option per
  // non-empty line; a single line pastes as text does.
  panel.root.addEventListener("paste", (event) => {
    const target = event.target;
    const editor = panel.optionsEditor;
    const dialogs = loadedDialogs();
    if (
      !editor ||
      !dialogs ||
      editor.kind === "messages" ||
      panel.optionsDiscard ||
      !(target instanceof HTMLInputElement)
    ) {
      return;
    }
    const part = target.dataset.optionPart;
    const row = target.dataset.optionRow;
    const inAddRow = target.dataset.optionsNew !== undefined;
    if (!inAddRow && !(row !== undefined && (part === "label" || part === "value"))) {
      return;
    }
    const text = (event as ClipboardEvent).clipboardData?.getData("text/plain") ?? "";
    const lines = text
      .split(/\r\n|\r|\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length < 2) {
      return;
    }
    event.preventDefault();
    dialogs.pasteOptionList(panel, lines, inAddRow ? undefined : Number(row));
  });
  panel.root.addEventListener("change", (event) => {
    const target = event.target as Element;
    // A mode's root choice commits as it is made: the mode reports it, and the panel repaints.
    if (target instanceof HTMLSelectElement && target.dataset.modeChoice !== undefined) {
      panel.modeChoicesValue.find((choice) => choice.id === target.dataset.modeChoice)?.choose(target.value);
      return;
    }
    const dialogs = loadedDialogs();
    if (
      dialogs &&
      panel.optionsEditor &&
      target instanceof HTMLInputElement &&
      target.dataset.optionsFile !== undefined
    ) {
      dialogs.importOptions(panel, target.files);
      // Reset so choosing the same file again still fires a change event.
      target.value = "";
    }
  });

  // A line break pasted into a box that takes none becomes a space; the box then reports the edit as typing does.
  panel.root.addEventListener("paste", (event) => {
    pasteOnOneLine(event);
  });
  // A growing box's hidden copy follows what is typed, so the box is as tall as its text; and
  // Open larger comes and goes under a box as its text crosses its length.
  panel.root.addEventListener("input", (event) => {
    const box = event.target;
    if (box instanceof HTMLTextAreaElement) {
      followGrowingText(box);
    }
    if ((box instanceof HTMLTextAreaElement || box instanceof HTMLInputElement) && box.dataset.prop !== undefined) {
      followTextLength(box);
    }
  });
  panel.root.addEventListener("input", (event) => routeEdit(panel, event, "input"));
  panel.root.addEventListener("change", (event) => routeEdit(panel, event, "change"));
  // Coming into a box that grows, the browser brings only its caret into view, under the box's own
  // padding, and can leave the top of the box under a section's stuck heading: the whole box comes
  // into view instead, clear of the heading (the body's scroll padding).
  panel.root.addEventListener("focusin", (event) => {
    const box = event.target;
    if (box instanceof HTMLTextAreaElement && box.dataset.textKind !== undefined && box.closest(".inspector-body")) {
      (box as Partial<HTMLElement>).scrollIntoView?.({ block: "nearest" });
    }
  });
  // Leaving a rule's plain box (the editor over it reports its own blur through onCommit).
  panel.root.addEventListener("focusout", (event) => {
    const target = event.target as HTMLElement | null;
    const key = target?.dataset.rule;
    const nodeId = panel.subjectId();
    // Where Keep editing goes back to: a box of the body, not a dialog's.
    const left =
      target &&
      nodeId !== undefined &&
      target.matches("input, select, textarea") &&
      target.closest(".inspector-body") &&
      !target.closest("dialog")
        ? focusOf(target)
        : undefined;
    if (left && nodeId !== undefined) {
      panel.leftBox = { nodeId, focus: left };
    }
    // Left by a press: the canvas catches up once the press is over (see pressListeners).
    if (key && target.dataset.ruleFormula !== undefined && nodeId !== undefined) {
      panel.afterPress(() => commitFormulaEdit(panel, nodeId, key));
    }
    if (panel.liveBoxPending && target?.dataset.prop !== undefined) {
      panel.afterPress(() => panel.commitBoxEdit());
    }
  });
}
