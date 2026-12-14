/**
 * What more than one builder panel reads: the panels' tag names, the delete and unsaved-changes
 * descriptions the canvas and the inspector both put up, the detail of a panel asking for
 * another, and the shape of a host's formula functions. A module of its own so each panel's file
 * imports these without importing another panel.
 */
import {
  BuilderController,
  dependentLines,
  dependentsHeading,
  type UnsavedChangesPrompt
} from "../../controller/builder-controller.js";
import type { BuilderTextOptions } from "../../logic/builder-texts.js";
import type { NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import type { FormulaFunctionSignature } from "../../../core/expressions/formula-types.js";
import type { FormulaFunctionTableRow } from "../../../registry/formula-functions/formula-function-registry.js";
import type { DeleteConfirmation, UnsavedChangesPromptView } from "../builder-shared.js";

/** The tree view's node for `componentId`, wherever it sits. */
export function findTreeNode(node: NestedTreeNodeView, componentId: string): NestedTreeNodeView | undefined {
  if (node.id === componentId) {
    return node;
  }
  for (const slot of node.slots) {
    for (const child of slot.children) {
      const hit = findTreeNode(child, componentId);
      if (hit) {
        return hit;
      }
    }
  }
  return undefined;
}

/**
 * Describes a pending delete for the confirmation overlay. Both panels resolve it the same
 * way, from whatever the controller currently holds.
 */
export function describeDelete(
  controller: BuilderController | undefined,
  componentId: string,
  words?: BuilderTextOptions
): DeleteConfirmation | undefined {
  if (!controller) {
    return undefined;
  }
  const view = findTreeNode(controller.treeView(), componentId);
  if (!view) {
    return undefined;
  }
  const count = (node: NestedTreeNodeView): number =>
    node.slots.reduce((total, slot) => total + slot.children.reduce((sum, child) => sum + 1 + count(child), 0), 0);
  // Named as the inspector names it: by the id its ID row shows, or by its label alone where
  // that row shows none (a mode's own node ids).
  const row = controller.idRow(componentId);
  let idShown: string | false | undefined;
  if (row?.mode === "hidden") {
    idShown = false;
  } else if (row?.mode === "static" && row.text !== undefined) {
    idShown = row.text;
  }
  // What else names it: listed, with the box that clears them in the same undo step (never a test).
  const dependents = controller.dependentsOf(componentId);
  return {
    componentId,
    label: view.label,
    descendantCount: count(view),
    ...(idShown !== undefined ? { idShown } : {}),
    ...(dependents.length > 0
      ? {
          dependents: {
            heading: dependentsHeading(dependents.length, words),
            lines: dependentLines(dependents, words),
            // A test is listed, never cleared: the box is offered for what else names it.
            clears: dependents.some((dependent) => dependent.kind !== "test"),
            tests: dependents.some((dependent) => dependent.kind === "test")
          }
        }
      : {})
  };
}

/**
 * Whether a delete confirmation's "Also remove references" box is ticked: the component and
 * everything that names it then go as one undo step (`BuilderController.remove` with
 * `removeReferences`). Unticked, or a dialog with no such box: the plain removal.
 */
export function removesReferences(dialog: Element | null | undefined): boolean {
  return dialog?.querySelector<HTMLInputElement>("input[data-confirm-also-remove]")?.checked === true;
}

/**
 * The unsaved-changes prompt as the properties panel shows it: what the controller is
 * holding, named by the tree view's label so the author can tell which edits these are.
 */
export function describeUnsavedChanges(
  controller: BuilderController,
  prompt: UnsavedChangesPrompt,
  /** What the panel itself could not read for that component (an expression that does not parse). */
  panelProblems: readonly string[] = []
): UnsavedChangesPromptView {
  // The held component's own problems — never another component's, whichever is selected.
  const problems = [...controller.problemsOf(prompt.componentId).map((problem) => problem.message), ...panelProblems];
  return {
    componentId: prompt.componentId,
    label: findTreeNode(controller.treeView(), prompt.componentId)?.label ?? prompt.componentId,
    action: prompt.action,
    ...(prompt.componentId === controller.rootId() ? { isRoot: true } : {}),
    blocked: problems.length > 0,
    ...(problems.length > 0 ? { problems } : {})
  };
}

/**
 * Detail of `builder-open-panel`: a panel asking the shell to open another one — the Form
 * panel's Header or Footer row opening the Header & footer panel on that region.
 * Composed, so a host that mounts a panel on its own hears it too.
 */
export interface BuilderOpenPanelDetail {
  panel: "chrome" | "form";
  /** For the Header & footer panel: the region to put focus in. */
  region?: "header" | "footer";
  /**
   * For the Form panel: go to this problem of the form root's draft (see
   * `BuilderController.problemsOf`), or the first one when it names none — the Header &
   * footer panel's Save shares the root's draft, but the boxes it cannot save past are the
   * Form panel's.
   */
  problem?: string;
}

export const DATUM_BUILDER_TOOLBAR_TAG = "datum-builder-toolbar";
export const DATUM_BUILDER_CANVAS_TAG = "datum-builder-canvas";
export const DATUM_BUILDER_PROPERTIES_TAG = "datum-builder-properties";
export const DATUM_BUILDER_FORM_PANEL_TAG = "datum-builder-form-panel";

/** Where the plugin functions a host wired come from: its `FormulaFunctionRegistry`, or anything shaped like one. */
export interface FormulaFunctionsSource {
  table(): readonly FormulaFunctionTableRow[];
  signatures(): FormulaFunctionSignature[];
  /**
   * The functions' evaluators by name (a `FormulaFunctionRegistry` has them): what the canvas
   * preview and Logic's Try it evaluate a call to a plugin function with. A source without them
   * lists and parses the names only, and a call to one works out to nothing while authoring.
   */
  functions?(): Record<string, (args: unknown[]) => unknown>;
}
