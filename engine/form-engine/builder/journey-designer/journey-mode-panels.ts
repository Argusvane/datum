/**
 * The panels the Journeys mode feeds while a journey is on the page: the Journey panel's findings
 * card (what the journey needs put right, with the fixes the card offers) and the Form fields
 * strip panel (offered while the Step view is up, listing the form's fields with where the journey
 * asks each; a click or a drag places one on the step shown). Each is told what moved only when
 * what it would draw changed.
 *
 * The mode (`journey-builder-mode.ts`) hands the shell {@link JourneyModePanels.findings} and
 * {@link JourneyModePanels.formFields} and calls {@link JourneyModePanels.sync} on every change;
 * the panels read it through {@link JourneyPanelsHost}.
 */
import type {
  BuilderModeChoice,
  BuilderModeFinding,
  BuilderModeFormFieldRow,
  BuilderModeFormFields
} from "../web-component/shell/builder-modes.js";
import type { JourneyDesigner, JourneyFindingFix, JourneyStepView } from "./journey-designer.js";
import { JOURNEY_FIELD_TYPE } from "./journey-mode-model.js";
import type { JourneyEntry } from "./journey-mode-entry.js";
import { Listeners } from "../listeners.js";

/** What the panels read of the mode. */
export interface JourneyPanelsHost {
  /** The designer, once its chunk is in. */
  designer(): JourneyDesigner | undefined;
  /** The journey on the page, when its designer is built. */
  builtEntry(): JourneyEntry | undefined;
  /** The Step view of the journey on the page, while it is up. */
  stepNow(): JourneyStepView | undefined;
  /** The Journey panel's "The form opens as", drawn on the findings card. */
  rootChoices(): readonly BuilderModeChoice[];
  /** One fix of a finding, as the card's button runs it. */
  runFix(entry: JourneyEntry, fix: JourneyFindingFix): void;
}

/** The findings card and the Form fields panel of the journey on the page. */
export class JourneyModePanels {
  private readonly host: JourneyPanelsHost;
  private readonly findingsListeners = new Listeners();
  private findingsSignature = "";
  private readonly fieldsListeners = new Listeners();
  private fieldsSignature = "";

  constructor(host: JourneyPanelsHost) {
    this.host = host;
  }

  /**
   * What the journey on the page needs put right: its check's findings, errors first, with the
   * fixes the card offers. Empty while there is no built journey (the card is not drawn).
   */
  public findings(): readonly BuilderModeFinding[] {
    const entry = this.host.builtEntry();
    const designer = this.host.designer();
    if (!entry?.design || !designer) {
      return [];
    }
    return designer.findingEntries(entry.design.view()).map((found) => ({
      id: found.id,
      severity: found.severity,
      message: found.message,
      ...(found.nodeId !== undefined
        ? { select: () => void entry.controller.requestSelect(found.nodeId as string) }
        : {}),
      fixes: found.fixes.map((fix) => ({ id: fix.kind, label: fix.label, run: () => this.host.runFix(entry, fix) }))
    }));
  }

  public subscribeFindings(listener: () => void): () => void {
    return this.findingsListeners.add(listener);
  }

  /**
   * The Form fields panel: offered while the Step view is up, listing the form's fields with
   * where the journey asks each; a click or a drag from it places the field on the step shown.
   */
  public readonly formFields: BuilderModeFormFields = {
    offered: () => this.host.stepNow() !== undefined,
    rows: () => this.fieldRows(),
    refusal: () => this.placeRefusal(),
    add: (componentId) => this.placeOnShownStep(componentId),
    // A drop on the canvas makes the placement as the palette's Form field does: the canvas's own drop of that type.
    drag: (componentId) =>
      this.host.stepNow() !== undefined && componentId !== "" && this.placeRefusal() === undefined
        ? { type: JOURNEY_FIELD_TYPE, configuration: { componentId } }
        : undefined,
    subscribe: (listener) => this.fieldsListeners.add(listener)
  };

  private fieldRows(): readonly BuilderModeFormFieldRow[] {
    const entry = this.host.builtEntry();
    const designer = this.host.designer();
    const step = this.host.stepNow();
    if (!entry?.design || !designer || !step) {
      return [];
    }
    return designer.fieldRows(entry.design.view(), step.shown(), entry.id);
  }

  /** Why the step shown takes no form field (a Check answers or an exit step), worded; `undefined` when it takes them. */
  private placeRefusal(): string | undefined {
    const entry = this.host.builtEntry();
    const designer = this.host.designer();
    const shown = this.host.stepNow()?.shown();
    return entry && designer && shown !== undefined
      ? designer.placeRefusal(entry.controller.snapshot(), shown)
      : undefined;
  }

  /** One placement of `componentId` on the step shown, in one undo step, through the unsaved-edits guard. */
  private placeOnShownStep(componentId: string): boolean {
    const entry = this.host.builtEntry();
    const designer = this.host.designer();
    const shown = this.host.stepNow()?.shown();
    if (!entry || !designer || shown === undefined || componentId === "" || this.placeRefusal() !== undefined) {
      return false;
    }
    // On this step already: shown as such in the panel, and never placed twice.
    if (this.fieldRows().some((row) => row.id === componentId && row.where === "here")) {
      return false;
    }
    const controller = entry.controller;
    let placed = false;
    // The step's own Undo: one entry on the journey's controller, which the Step view's history orders with the form's.
    controller.requestInsertComponents(
      () => designer.placeEntries(controller.snapshot(), componentId, shown, entry.pageIds, entry.references),
      {
        select: "none",
        onResult: (result) => {
          placed = result.ok && result.ids.length > 0;
        }
      }
    );
    return placed;
  }

  /** The panels the mode feeds read what moved: told once each, only when what they would draw changed. */
  public sync(): void {
    this.notifyFindings();
    this.notifyFields();
  }

  private notifyFindings(): void {
    if (this.findingsListeners.size === 0) {
      return;
    }
    const signature = JSON.stringify([
      this.findings().map((found) => [
        found.id,
        found.severity,
        found.message,
        found.select !== undefined,
        found.fixes.map((fix) => [fix.id, fix.label])
      ]),
      this.host.rootChoices().map((choice) => [choice.id, choice.label, choice.choices, choice.value()])
    ]);
    if (signature === this.findingsSignature) {
      return;
    }
    this.findingsSignature = signature;
    this.findingsListeners.notify();
  }

  private notifyFields(): void {
    if (this.fieldsListeners.size === 0) {
      return;
    }
    const signature = JSON.stringify([
      this.formFields.offered(),
      this.host.stepNow()?.shown() ?? null,
      this.fieldRows(),
      this.placeRefusal() ?? null
    ]);
    if (signature === this.fieldsSignature) {
      return;
    }
    this.fieldsSignature = signature;
    this.fieldsListeners.notify();
  }
}
