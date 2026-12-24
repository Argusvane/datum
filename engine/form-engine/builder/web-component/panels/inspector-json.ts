/**
 * The inspector's JSON view: the component's JSON in a box, CodeMirror's viewer over it once its
 * chunk is in (kept across repaints while the same component stays in view), and an edit there
 * written to the draft key by key, with why text that does not apply is refused. The inspector
 * draws and binds these, handing itself over as an {@link InspectorInternals}; the state they
 * keep is the inspector's.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import type { JsonEditView } from "../shared/properties-panel.js";
import type { JsonViewer, JsonViewerOptions } from "../shared/json-viewer.js";
import { mountJsonViewerAfter } from "../shared/json-viewer-loader.js";
import {
  type ComponentJsonProblem,
  componentJsonChanges,
  componentJsonText,
  hasComponentJsonChanges,
  readComponentJson
} from "../../property-editor/component-json.js";
import { emptyExpressionState, emptyRulesState } from "./inspector-shared.js";
import type { InspectorInternals } from "./inspector-shared.js";

/**
 * Panel-local working state for the JSON view, kept for one component. The draft
 * holds the last text that applied; `text` is what the box holds — the same JSON as the author
 * wrote it, or text that does not apply yet, with `problem` saying why. `drafted` is the JSON
 * the draft gave the last time the box and the draft agreed: a draft that no longer gives it
 * was changed somewhere else (the canvas, Undo, another tab, Discard), and the box shows it.
 */
export interface JsonWorkingState {
  nodeId: string;
  text: string;
  drafted: string;
  problem: ComponentJsonProblem | undefined;
}

/** The JSON view's editor lifted out of the markup a paint is about to replace (see `liftJsonViewer`). */
interface LiftedJsonViewer {
  viewer: JsonViewer;
  nodeId: string | undefined;
  host: HTMLElement;
  scrollTop: number;
  hadFocus: boolean;
}

/** Takes down the JSON view's editor: the panel draws no body, or has left the page. */
export function unmountJsonViewer(panel: InspectorInternals): void {
  const current = panel.jsonViewer;
  panel.jsonViewer = undefined;
  current?.viewer.destroy();
}

/**
 * Lifts the JSON view's editor out ahead of a repaint, without taking it down, with where it
 * was scrolled to, whether it had focus and the node it showed — so the paint can put the
 * same editor back (see {@link mountJsonViewer}). While the editor's chunk loads, or if it
 * never does, the box is the plain textarea: its scroll offset is handed back the same way.
 */
export function liftJsonViewer(
  panel: InspectorInternals
): LiftedJsonViewer | { nodeId: string | undefined; scrollTop: number } | undefined {
  const current = panel.jsonViewer;
  if (!current) {
    const box = panel.root.querySelector<HTMLTextAreaElement>("textarea[data-json-edit]:not([hidden])");
    return box ? { nodeId: panel.jsonState?.nodeId, scrollTop: box.scrollTop } : undefined;
  }
  panel.jsonViewer = undefined;
  const active = panel.root.activeElement;
  return {
    viewer: current.viewer,
    nodeId: current.nodeId,
    host: current.host,
    scrollTop: current.viewer.scrollTop,
    hadFocus: current.viewer.hasFocus || (active !== null && current.host.contains(active))
  };
}

/**
 * Puts the JSON view's editor over the `<pre>` (read-only) or `<textarea>` (editable) the markup carries, when the paint produced one. The source stays in the DOM,
 * hidden, so the JSON is still there for anything that reads it from the markup; the
 * editor takes its place on screen. `previous` is the editor the paint lifted out: on the
 * same node it goes back in — its text set to what the box should hold, which is a no-op
 * when the author's typing is what repainted the panel — with its scroll offset and focus.
 * Otherwise it is taken down, and a fresh editor mounts once the chunk is loaded.
 */
export function mountJsonViewer(
  panel: InspectorInternals,
  nodeId: string | undefined,
  previous: LiftedJsonViewer | { nodeId: string | undefined; scrollTop: number } | undefined
): void {
  const source = panel.root.querySelector<HTMLElement>("[data-json-view]");
  const editable = source?.dataset.jsonEdit !== undefined;
  const lifted = previous && "viewer" in previous ? previous : undefined;
  if (lifted && source && lifted.nodeId === nodeId && lifted.viewer.editable === editable) {
    source.insertAdjacentElement("afterend", lifted.host);
    source.hidden = true;
    lifted.viewer.setText(editable ? (source as HTMLTextAreaElement).value : source.textContent);
    lifted.viewer.scrollTop = lifted.scrollTop;
    describeJsonViewer(source, lifted.viewer);
    panel.jsonViewer = { viewer: lifted.viewer, nodeId, host: lifted.host };
    if (lifted.hadFocus) {
      lifted.viewer.focus();
    }
    return;
  }
  lifted?.viewer.destroy();
  if (!source) {
    return;
  }
  if (editable && previous && !lifted && previous.nodeId === nodeId) {
    source.scrollTop = previous.scrollTop;
  }
  const options: JsonViewerOptions = editable
    ? {
        label: source.getAttribute("aria-label") ?? panel.words.text("inspector.jsonOf"),
        editable: true,
        onChange: (text) => {
          if (nodeId !== undefined) {
            applyJsonEdit(panel, nodeId, text);
          }
        }
      }
    : { label: panel.words.text("inspector.jsonReadOnly") };
  const mounted = (viewer: JsonViewer): void => {
    if (previous && previous.nodeId === nodeId) {
      viewer.scrollTop = previous.scrollTop;
    }
    const host = viewer.dom.parentElement ?? viewer.dom;
    panel.jsonViewer = { viewer, nodeId, host };
    describeJsonViewer(source, viewer);
  };
  mountJsonViewerAfter(source, options, mounted, panel.words);
}

/** The editor says what its textarea says: whether the text applies, and the message that says why not. */
function describeJsonViewer(source: HTMLElement, viewer: JsonViewer): void {
  for (const name of ["aria-invalid", "aria-describedby"]) {
    const value = source.getAttribute(name);
    if (value === null) {
      viewer.contentDom.removeAttribute(name);
    } else {
      viewer.contentDom.setAttribute(name, value);
    }
  }
}

/**
 * The JSON view's working state for `nodeId`, whose drafted node is `node`: kept while the
 * draft still gives what the box last agreed with, else started again from the draft — the
 * first look, another component, or a draft changed somewhere else.
 */
function jsonWorking(panel: InspectorInternals, nodeId: string, node: ComponentNode): JsonWorkingState {
  panel.followController();
  const shown = componentJsonText(node);
  const state = panel.jsonState;
  if (state && state.nodeId === nodeId && state.drafted === shown) {
    return state;
  }
  panel.jsonState = { nodeId, text: shown, drafted: shown, problem: undefined };
  return panel.jsonState;
}

/** Why the JSON view's text does not apply to `nodeId`, if the box holds text for it that does not. */
export function jsonProblem(panel: InspectorInternals, nodeId: string): ComponentJsonProblem | undefined {
  const state = panel.jsonState;
  const node =
    state && state.nodeId === nodeId && panel.workingController === panel.ctrl
      ? panel.ctrl?.editedNode(nodeId)
      : undefined;
  return state && node && state.drafted === componentJsonText(node) ? state.problem : undefined;
}

/** Whether the JSON view may change `nodeId`'s id: as the Field tab's ID row may. */
function jsonIdEditable(controller: BuilderController, nodeId: string): boolean {
  return nodeId !== controller.rootId() && (controller.idRow(nodeId)?.mode ?? "edit") === "edit";
}

/**
 * An edit in the JSON view: the text is kept as typed, and what it changes goes to
 * the draft — configuration keys set and removed one by one, then the rules, then the id —
 * so Apply, Discard and "Unsaved" cover it like any other edit. Text that does not parse, or
 * is not this component's JSON, writes nothing: the draft keeps the last text that applied,
 * and the problem is said under the box. The other tabs' working copies for the component
 * were made against the old values, so they go.
 */
export function applyJsonEdit(panel: InspectorInternals, nodeId: string, text: string): void {
  const controller = panel.ctrl;
  const node = controller && panel.subjectId() === nodeId ? controller.editedNode(nodeId) : undefined;
  if (!controller || !node) {
    return;
  }
  const state = jsonWorking(panel, nodeId, node);
  state.text = text;
  const read = readComponentJson(text, node, {
    idEditable: jsonIdEditable(controller, nodeId),
    // A setting the site manages is a note in the inspector, never a box: nor is it the text's to change.
    managed: panel.managedSettingsValue
  });
  if (!read.ok) {
    state.problem = read.problem;
    panel.paint();
    return;
  }
  state.problem = undefined;
  const changes = componentJsonChanges(node, read.value);
  if (!hasComponentJsonChanges(changes)) {
    panel.paint();
    return;
  }
  // One paint for the lot, once the box's state says the draft is its own.
  panel.suspendPaints();
  try {
    for (const { key, value } of changes.set) {
      controller.setDraftProperty(nodeId, key, value);
    }
    for (const key of changes.remove) {
      controller.setDraftProperty(nodeId, key, undefined);
    }
    if (changes.rules) {
      controller.setDraftRules(nodeId, changes.rules.value);
    }
    if (changes.id !== undefined) {
      controller.setDraftId(nodeId, changes.id);
    }
    // The other tabs' working copies of what changed were made against the old values.
    if (changes.rules) {
      panel.rulesState = emptyRulesState("");
    }
    if (changes.set.length > 0 || changes.remove.length > 0) {
      panel.expressionState = emptyExpressionState("");
    }
    const drafted = controller.editedNode(nodeId);
    state.drafted = drafted ? componentJsonText(drafted) : state.drafted;
  } finally {
    panel.resumePaints();
  }
}

/** What the JSON view draws for `nodeId`: the box's text, its name, and why the text does not apply. */
export function jsonEditView(
  panel: InspectorInternals,
  nodeId: string,
  node: ComponentNode,
  isRoot: boolean
): JsonEditView {
  const state = jsonWorking(panel, nodeId, node);
  return {
    text: state.text,
    label: isRoot
      ? panel.words.text("inspector.jsonOfRoot", { name: panel.settingsLabel.toLowerCase() })
      : panel.words.text("inspector.jsonOf"),
    problem: state.problem,
    hasChildren: Object.values(node.children ?? {}).some((slot) => slot.length > 0)
  };
}
