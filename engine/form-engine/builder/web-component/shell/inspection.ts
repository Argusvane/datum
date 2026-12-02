/**
 * Which controller the panels and the inspector follow: the mode's own, or another one a mode
 * inspects a component on (a journey's step showing a form field), with the hold the inspector
 * puts on a switch while that component has unsaved edits. Functions over the builder element,
 * which keeps what is inspected.
 */
import type { BuilderController, LeaveGuard } from "../../controller/builder-controller.js";
import { PRIMARY_BUILDER_MODE, type BuilderMode, type BuilderModeInspection } from "../builder-modes.js";
import type {
  DatumBuilderCanvasElement,
  DatumBuilderFormPanelElement,
  FormPanelModeSettings,
  DatumBuilderPropertiesElement,
  DatumBuilderToolbarElement
} from "../builder-panels.js";
import type { DatumBuilderOutlineElement } from "../builder-outline.js";
import type { DatumBuilderFormFieldsElement } from "../builder-form-fields-panel.js";
import type { DatumBuilderChromePanelElement } from "../builder-chrome-panel.js";
import type { DatumBuilderVariablesPanelElement } from "../builder-variables-panel.js";
import type { DatumBuilderTestsPanelElement } from "../builder-tests-panel.js";
import type { BuilderFeature } from "../builder-features.js";
import type { DatumBuilderDataElement } from "../../data/data-surface.js";
import type { DatumBuilderLanguagesElement } from "../../languages/languages-surface.js";
import type { DatumBuilderPrintElement } from "../../print/print-surface.js";
import type { DatumBuilderLogicElement } from "../../logic/logic-surface.js";
import type { DatumBuilderPanel } from "./element-types.js";
import { type BuilderWorkspace, DESIGNER_WORKSPACES } from "./workspace-ids.js";

/**
 * The leave guard's id for a component the inspector edits on another controller than the mode's
 *: its hold is answered through the inspector's own prompt, never drawn by a surface.
 */
export const INSPECTED_LEAVE_GUARD = "inspected-elsewhere";

/** What pointing the panels at a controller reads and drives on the builder element. */
export interface InspectionHost {
  readonly rootNode: ShadowRoot;
  toolbarEl: DatumBuilderToolbarElement;
  outlineEl: DatumBuilderOutlineElement;
  fieldsEl: DatumBuilderFormFieldsElement;
  canvasEl: DatumBuilderCanvasElement;
  propertiesEl: DatumBuilderPropertiesElement;
  formSettingsEl: DatumBuilderFormPanelElement;
  chromePanelEl: DatumBuilderChromePanelElement | undefined;
  variablesPanelEl: DatumBuilderVariablesPanelElement | undefined;
  testsPanelEl: DatumBuilderTestsPanelElement | undefined;
  readonly modeMap: Map<string, BuilderMode>;
  activeMode: BuilderMode;
  pointedController: BuilderController | undefined;
  activePanel: DatumBuilderPanel | undefined;
  logicEl: DatumBuilderLogicElement | undefined;
  dataEl: DatumBuilderDataElement | undefined;
  languagesEl: DatumBuilderLanguagesElement | undefined;
  printEl: DatumBuilderPrintElement | undefined;
  modeSettingsGroups(): FormPanelModeSettings[];
  workspaceLabel(id: BuilderWorkspace): string;
  modeLabel(mode: BuilderMode): string;
  featureEnabled(feature: BuilderFeature): boolean;
  panelOff(id: string | undefined): boolean;
  watchFindings(): void;
  watchFormFields(): void;
  renderAddRail(): void;
  applyPanelIcons(): void;
  bindBar(controller: BuilderController): void;
  listenModeHistory(): void;
  syncBar(): void;
  setPanel(requested: DatumBuilderPanel | undefined): void;
  syncInspector(): void;
  inspected: (BuilderModeInspection & { via: string | undefined }) | undefined;
  inspectHold: { held: BuilderModeInspection; next: () => void; stay: () => void } | undefined;
  inspectPinned: boolean;
  inspectSubscription: { mode: BuilderMode; off: () => void } | undefined;
  inspectListened: { controller: BuilderController; off: () => void } | undefined;
  inspectGuard: { controller: BuilderController; off: () => void } | undefined;
  syncInspection(): void;
  holdInspected(run: () => void, stay?: () => void): boolean;
}

/** Points the panels and the bar at the mode on the page (its selected document's controller). */
export function applyPanelControllers(shell: InspectionHost): void {
  const controller = shell.activeMode.controller;
  /*
   * Each of the assignments below is a paint on its own — a panel repaints for its
   * controller, its icon set, its primary flag and its label in turn, and a mount would
   * cost nineteen paints across five panels where five do. Holding them here
   * makes each panel draw once, for the whole of what this says rather than each part of
   * it. Synchronous: every panel is painted by the time this returns.
   */
  // The lazy panels only once their chunk has loaded; until then there is nothing to paint.
  const panels = [shell.toolbarEl, shell.outlineEl, shell.fieldsEl, shell.canvasEl, shell.propertiesEl, shell.formSettingsEl, ...(shell.chromePanelEl ? [shell.chromePanelEl] : []), ...(shell.variablesPanelEl ? [shell.variablesPanelEl] : [])];
  for (const panel of panels) {
    panel.suspendPaints();
  }
  try {
    applyPanelControllersInner(shell, controller);
    // Where the inspector edits, in the same paint: the mode's say, once it is on the page.
    listenModeInspect(shell);
    shell.syncInspection();
    // What Undo and Redo go through: the bar follows the mode's history too.
    shell.listenModeHistory();
  } finally {
    for (const panel of panels) {
      panel.resumePaints();
    }
  }
  shell.syncBar();
  // A move between documents brings another selection with it.
  shell.syncInspector();
}

/** Hears the mode on the page say its inspection moved; the previous mode is no longer heard. */
export function listenModeInspect(shell: InspectionHost): void {
  const mode = shell.activeMode;
  if (shell.inspectSubscription?.mode === mode) {
    return;
  }
  shell.inspectSubscription?.off();
  shell.inspectSubscription = undefined;
  const off = mode.subscribeInspection?.(() => {
    if (shell.activeMode === mode) {
      shell.syncInspection();
    }
  });
  if (off) {
    shell.inspectSubscription = { mode, off };
  }
}

/**
 * Points the inspector where the mode on the page says, in one paint: on another
 * controller, with the component selected there and the form's tabs; else back on the mode's
 * own. The mode's buttons go to the inspector's about card, and the one standing in for
 * Delete to the canvas's selection bar, each behind {@link holdInspected}. A move away from a
 * component holding unsaved edits that did not ask first (the outline, a host, an agent) is
 * held here: the inspector stays on it with the prompt up. A shell whose modes say nothing of
 * this (the form, the PDF designer) is left exactly as it was.
 */
export function syncInspection(shell: InspectionHost): void {
  if (!shell.propertiesEl || !shell.canvasEl) {
    return;
  }
  const mode = shell.activeMode;
  const props = shell.propertiesEl;
  const canvas = shell.canvasEl as DatumBuilderCanvasElement;
  if (!mode.inspection && !mode.inspectorActions && !shell.inspected && props.modeActions.length === 0 && !canvas.deleteAction && !canvas.selectionGuard) {
    return;
  }
  // While a move waits on the prompt, it takes the latest say once the prompt is answered.
  if (shell.inspectHold) {
    return;
  }
  const own = mode.controller;
  const said = mode.inspection?.();
  const routed = said && said.controller !== own ? said : undefined;
  const current = shell.inspected;
  const moved = !current || !routed || current.controller !== routed.controller || current.componentId !== routed.componentId;
  if (current && current.controller.hasPendingChanges(current.componentId) && (moved || shell.inspectPinned)) {
    if (shell.inspectPinned) {
      return;
    }
    // Moved by a path that did not ask: asked now, the inspector still on the draft.
    shell.holdInspected(
      () => shell.syncInspection(),
      () => {
        const back = current.via;
        if (own.selectedComponentId() === back) {
          // The selection is where it was, yet the mode no longer routes the inspector to the
          // draft (a journey's Step view put away): kept in view until settled, never asked again in a loop.
          const still = mode.inspection?.();
          if (still?.controller !== current.controller || still.componentId !== current.componentId) {
            shell.inspectPinned = true;
          }
          return;
        }
        if (back !== undefined && own.editedNode(back) !== undefined) {
          own.select(back);
        } else {
          shell.inspectPinned = true;
        }
      }
    );
    return;
  }
  shell.inspectPinned = false;
  const wasRouted = current !== undefined;
  props.suspendPaints();
  try {
    if (routed) {
      // Selected where it is edited, directly: the guard has had its say before this.
      if (routed.controller.selectedComponentId() !== routed.componentId) {
        routed.controller.select(routed.componentId);
      }
      if (props.controller !== routed.controller) {
        props.controller = routed.controller;
      }
      // Every time: the panels' re-pointing sets the mode's own (each setter paints only on a change).
      applyInspectorSettings(shell, modeOwning(shell, routed.controller));
      shell.inspected = { controller: routed.controller, componentId: routed.componentId, via: own.selectedComponentId() };
    } else {
      if (wasRouted) {
        if (props.controller !== own) {
          props.controller = own;
        }
        applyInspectorSettings(shell, mode);
      }
      shell.inspected = undefined;
    }
    const actions = (mode.inspectorActions?.() ?? []).map((action) => ({
      ...action,
      run: () => {
        shell.holdInspected(() => action.run());
      }
    }));
    props.modeActions = actions;
    const standIn = actions.find((action) => action.deleteLabel !== undefined);
    const selected = own.selectedComponentId();
    canvas.deleteAction = standIn && selected !== undefined ? { componentId: selected, label: standIn.deleteLabel!, run: standIn.run } : undefined;
  } finally {
    props.resumePaints();
  }
  canvas.selectionGuard = mode.inspection ? (run) => shell.holdInspected(run) : undefined;
  listenInspected(shell, shell.inspected?.controller);
  syncInspectGuard(shell, shell.inspected ? own : undefined);
}

/** The mode whose controller `controller` is (the form's for the builder's own), for the inspector's settings. */
export function modeOwning(shell: InspectionHost, controller: BuilderController): BuilderMode {
  return [...shell.modeMap.values()].find((mode) => mode.controller === controller) ?? shell.modeMap.get(PRIMARY_BUILDER_MODE)!;
}

/** The inspector's settings for a tree of `mode`'s, as {@link applyPanelControllersInner} sets them for the mode on the page. */
export function applyInspectorSettings(shell: InspectionHost, mode: BuilderMode): void {
  shell.propertiesEl.primary = mode.id === PRIMARY_BUILDER_MODE;
  const rules = mode.inspector?.rules;
  shell.propertiesEl.showRulesTab = rules !== false && shell.featureEnabled("logic");
  shell.propertiesEl.ruleSource = typeof rules === "object" ? rules : undefined;
}

/**
 * Runs `run` once the component the inspector edits on another controller holds no unsaved
 * edits: at once when it holds none (or the inspector is on the mode's own). Else the
 * inspector puts up its unsaved-edits prompt for it (asked on that controller as a move away
 * from it, so the panel showing it draws it); Apply or Discard runs `run`, Keep editing runs
 * `stay`. A newer move replaces one still waiting: the latest is the one that counts. Answers
 * whether `run` ran now.
 */
export function holdInspected(shell: InspectionHost, run: () => void, stay: () => void = () => undefined): boolean {
  const held = shell.inspected;
  if (!held || !held.controller.hasPendingChanges(held.componentId)) {
    run();
    return true;
  }
  if (held.controller.selectedComponentId() !== held.componentId) {
    held.controller.select(held.componentId);
  }
  shell.inspectHold = { held: { controller: held.controller, componentId: held.componentId }, next: run, stay };
  // The controller's own prompt: a move away from its selection, which holds for its draft.
  held.controller.requestSelect(undefined);
  return false;
}

/** Hears the controller the inspected component is on: the prompt's answer goes on, or stays. */
export function listenInspected(shell: InspectionHost, controller: BuilderController | undefined): void {
  if (shell.inspectListened?.controller === controller) {
    return;
  }
  shell.inspectListened?.off();
  shell.inspectListened = undefined;
  if (!controller) {
    return;
  }
  const offSelection = controller.on("selection", () => {
    const hold = shell.inspectHold;
    // Apply or Discard settled the draft and let the move away from it through: the move now.
    if (hold && hold.held.controller === controller && controller.selectedComponentId() !== hold.held.componentId) {
      shell.inspectHold = undefined;
      hold.next();
      shell.syncInspection();
    }
  });
  const offChange = controller.on("change", (event) => {
    const hold = shell.inspectHold;
    if (hold && hold.held.controller === controller) {
      // Keep editing, or an Apply refused: no prompt, the draft still there, the selection kept.
      if (!controller.unsavedChangesPrompt() && controller.selectedComponentId() === hold.held.componentId && controller.hasPendingChanges(hold.held.componentId)) {
        shell.inspectHold = undefined;
        hold.stay();
      }
      return;
    }
    // A draft kept in view after its selection went (Keep editing) follows the mode once settled.
    if (shell.inspectPinned && !event.live && shell.inspected && !controller.hasPendingChanges(shell.inspected.componentId)) {
      shell.syncInspection();
    }
  });
  shell.inspectListened = {
    controller,
    off: () => {
      offSelection();
      offChange();
    }
  };
}

/**
 * While the inspector edits on another controller, the mode's controller holds a leave guard
 * for that component's unsaved edits: every departure the shell makes through
 * `requestLeave` — leaving the workspace or the document, Try it, New and Open, a click on
 * empty canvas — and a mode's own, wait for them. The prompt is the inspector's: the guard's
 * hold is answered through {@link holdInspected}.
 */
export function syncInspectGuard(shell: InspectionHost, controller: BuilderController | undefined): void {
  if (shell.inspectGuard?.controller === controller) {
    return;
  }
  shell.inspectGuard?.off();
  shell.inspectGuard = undefined;
  if (!controller) {
    return;
  }
  const pendingNow = (): BuilderModeInspection | undefined => {
    const inspected = shell.inspected;
    return inspected && inspected.controller.hasPendingChanges(inspected.componentId) ? inspected : undefined;
  };
  const guard: LeaveGuard = {
    pending: () => pendingNow() !== undefined,
    subject: () => ({ id: INSPECTED_LEAVE_GUARD, label: shell.inspected?.componentId ?? "", blocked: false }),
    save: () => {
      const inspected = pendingNow();
      return !inspected || inspected.controller.commitDraft(inspected.componentId);
    },
    discard: () => {
      const inspected = pendingNow();
      inspected?.controller.discardDraft(inspected.componentId);
    }
  };
  const offGuard = controller.pushLeaveGuard(guard);
  const offChange = controller.on("change", () => {
    // The guard's hold, asked as the inspector's own prompt; its answer answers the hold.
    if (controller.unsavedChangesPrompt()?.external?.id === INSPECTED_LEAVE_GUARD && shell.inspectHold === undefined) {
      shell.holdInspected(
        () => controller.answerUnsavedChangesPrompt("save"),
        () => controller.answerUnsavedChangesPrompt("stay")
      );
    }
  });
  shell.inspectGuard = {
    controller,
    off: () => {
      offGuard();
      offChange();
    }
  };
}

export function applyPanelControllersInner(shell: InspectionHost, controller: BuilderController): void {
  // Whether the form-level controls (the Localization section, the locale switcher) apply
  // is settled before the panels paint for the controller.
  const primary = shell.activeMode.id === PRIMARY_BUILDER_MODE;
  shell.canvasEl.primary = primary;
  shell.propertiesEl.primary = primary;
  shell.formSettingsEl.primary = primary;
  if (shell.chromePanelEl) {
    shell.chromePanelEl.primary = primary;
  }
  // The Form fields panel is the mode's (a journey's Step view): pointed at it, or at nothing on a mode with none.
  shell.watchFormFields();
  // The Journey panel's findings card is the mode's too.
  shell.watchFindings();
  // The Variables panel lists the Rules tab's paths on the form, and the placeholders a PDF text reads on any other mode.
  if (shell.variablesPanelEl) {
    shell.variablesPanelEl.primary = primary;
  }
  if (shell.testsPanelEl) {
    shell.testsPanelEl.primary = primary;
  }
  // The header and footer are the form's: another mode's document has none, so
  // its tab has no Header & footer item, and a shell left on that panel moves to Form.
  const chromeItem = shell.rootNode.querySelector<HTMLElement>("[data-chrome-panel-item]");
  if (chromeItem) {
    // Also away when the `features` list or `hidden-panels` leave the panel off.
    chromeItem.hidden = !primary || shell.panelOff("chrome");
  }
  if (!primary && shell.activePanel === "chrome") {
    shell.setPanel("form");
  }
  // Whether the Rules tab is offered is the mode's to say: a PDF layout's nodes carry none the
  // PDF reads; a journey's offer their own, stored in their configuration.
  const rules = shell.activeMode.inspector?.rules;
  const ruleSource = typeof rules === "object" ? rules : undefined;
  // Rules are Logic's: without the `logic` feature there is no Rules tab on any mode.
  shell.propertiesEl.showRulesTab = rules !== false && shell.featureEnabled("logic");
  shell.formSettingsEl.showRulesTab = rules !== false && shell.featureEnabled("logic");
  shell.propertiesEl.ruleSource = ruleSource;
  shell.formSettingsEl.ruleSource = ruleSource;
  if (shell.variablesPanelEl) {
    // What the Variables panel lists is the mode's to say too; unset, it follows `primary`.
    shell.variablesPanelEl.modeSyntax = shell.activeMode.variables;
    // In the Journeys workspace the journey's own tree (pages, its own nodes) feeds the condition paths.
    shell.variablesPanelEl.journeyController = shell.activeMode.id === DESIGNER_WORKSPACES.journeys ? controller : undefined;
  }
  // Other modes' rows on the form's settings, drawn on the form's own tab.
  shell.formSettingsEl.modeSettings = shell.modeSettingsGroups();
  // What the Form panel calls what it edits: the form, or the mode's own word for a document.
  shell.formSettingsEl.settingsLabel =
    shell.activeMode.inspector?.settingsLabel ?? (primary ? shell.workspaceLabel("form") : shell.modeLabel(shell.activeMode));
  shell.applyPanelIcons();
  if (shell.pointedController !== controller) {
    shell.pointedController = controller;
    shell.bindBar(controller);
    shell.toolbarEl.controller = controller;
    // The canvas before the outline: the outline reads which components the canvas is
    // hiding, so it must paint after the canvas has.
    shell.canvasEl.controller = controller;
    shell.outlineEl.controller = controller;
    shell.fieldsEl.controller = controller;
    shell.propertiesEl.controller = controller;
    shell.formSettingsEl.controller = controller;
    if (shell.chromePanelEl) {
      shell.chromePanelEl.controller = controller;
    }
    shell.renderAddRail();
    if (shell.logicEl) {
      shell.logicEl.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
    }
    if (shell.dataEl) {
      shell.dataEl.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
    }
    if (shell.languagesEl) {
      shell.languagesEl.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
    }
    if (shell.printEl) {
      shell.printEl.controller = shell.modeMap.get(PRIMARY_BUILDER_MODE)!.controller;
    }
  }
}
