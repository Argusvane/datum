/**
 * The inspector's Field tab edits that are more than text typed into a box: a file picked into a
 * `file` control (read, checked against what the field accepts and the definition's budget, and
 * embedded) or chosen from its ready-made values, a value map's rows, Match by order and its
 * stale entries, and a Pattern preset. Each writes the draft; the inspector holds one of these
 * and calls it from its listeners, and what it reads of the inspector is an
 * {@link InspectorFieldEditsHost}.
 */
import { BuilderController } from "../../controller/builder-controller.js";
import type { BuilderTextOptions } from "../../logic/builder-texts.js";
import { base64ToBytes, matchesAccept, readAcceptTokens, type Base64FileAttachment } from "../../../core/schema/file-upload.js";
import { readIccColorSpace } from "../../../core/schema/pdf-layout.js";
import { embeddedBytesProblem } from "../../definition-budget.js";
import { encodeBase64 } from "../../../render/core/file-storage.js";
import {
  patternPresetWrites,
  valueMapWith,
  valueMapWithout
} from "../../property-editor/inspector-model.js";
import { FILE_CHOICE_NONE, FILE_CHOICE_UPLOAD } from "../builder-shared.js";
import type { DatumBuilderPropertiesElement } from "./inspector-element.js";

/** What the Field tab's edits read of the inspector; see {@link InspectorFieldEdits}. */
export interface InspectorFieldEditsHost {
  /** The inspector itself: its `embedBudget`, which the shell sets. */
  readonly inspector: DatumBuilderPropertiesElement;
  readonly ctrl: BuilderController | undefined;
  wordsFor(fallbackLocale: string | undefined): BuilderTextOptions;
  followController(): void;
  paint(): void;
}

/** The Field tab's edits in one inspector; see the module's comment. */
export class InspectorFieldEdits {
  public constructor(private readonly host: InspectorFieldEditsHost) {}

  /** Why a `file` control refused the last pick, by property path, for the node it belongs to. */
  public fileState: { nodeId: string; errors: Map<string, string> } = { nodeId: "", errors: new Map() };

  public fileErrors(nodeId: string): Map<string, string> {
    this.host.followController();
    if (this.fileState.nodeId !== nodeId) {
      this.fileState = { nodeId, errors: new Map() };
    }
    return this.fileState.errors;
  }

  /**
   * A `file` control's pick: the file becomes the attachment envelope embedded files use
   * (`{ storage: "base64", name, type, size, data }`) and lands on the draft, unless it is not
   * what the field accepts — then the row says so and the draft is left alone. An ICC profile
   * field checks the bytes themselves (the `acsp` signature), since a `.icc` extension proves
   * nothing. The input is reset so the same file can be picked again after a fix.
   */
  public async applyFileEdit(nodeId: string, path: string, input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = "";
    if (!file) {
      return;
    }
    const errors = this.fileErrors(nodeId);
    const accept = readAcceptTokens(input.getAttribute("accept"));
    const refuse = (message: string): void => {
      errors.set(path, message);
      this.host.paint();
    };
    if (accept.length > 0 && !matchesAccept(file, accept)) {
      refuse(`"${file.name}" is not a file this property takes (${accept.join(", ")}).`);
      return;
    }
    let data: string;
    try {
      data = await encodeBase64(file);
    } catch (error) {
      refuse(`"${file.name}" could not be read: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (accept.some((token) => /icc/i.test(token)) && readIccColorSpace(base64ToBytes(data)) === undefined) {
      refuse(`"${file.name}" is not an ICC profile (no profile signature, or a colour space other than Gray, RGB or CMYK).`);
      return;
    }
    const envelope: Base64FileAttachment = { storage: "base64", name: file.name, type: file.type, size: file.size, data };
    // The file is embedded in the definition as base64: the one it replaces is counted out, and a
    // form that would pass the load limit with this one in is left as it is (it would never reopen).
    const bytesOf = (value: unknown): number => (value === undefined ? 0 : new TextEncoder().encode(JSON.stringify(value)).length);
    const replaced = this.host.ctrl?.draftProperty(nodeId, path) as { storage?: unknown } | undefined;
    const heavy = embeddedBytesProblem(
      "file.embed.heavy",
      file.name,
      file.size,
      this.host.inspector.embedBudget?.(bytesOf(envelope) - (replaced?.storage === "base64" ? bytesOf(replaced) : 0)),
      this.host.wordsFor(undefined)
    );
    if (heavy !== undefined) {
      refuse(heavy);
      return;
    }
    errors.delete(path);
    this.host.ctrl?.setDraftProperty(nodeId, path, envelope);
  }

  /**
   * A `file` control's select: a ready-made value is written as its envelope, "None" clears
   * the property, and "Upload a file…" opens the row's picker (the select goes back to what is
   * set; the pick, if one comes, lands through `applyFileEdit`).
   */
  /**
   * A row of a value map changed: the object at `path` gets the row's entry set, or
   * removed on "Same value", and goes to the draft whole — and is removed when it becomes empty,
   * so a layout never carries `values: {}`. Save lands it as one undo step with the rest of the draft.
   */
  public applyValueMapEdit(nodeId: string, path: string, key: string, target: string): void {
    this.host.ctrl?.setDraftProperty(nodeId, path, valueMapWith(this.host.ctrl.draftProperty(nodeId, path), key, target));
  }

  /** "Match by order": the map the field offers (answer i to target i) replaces the draft's, in the one edit. */
  public applyValueMapOrder(nodeId: string, path: string): void {
    const field = this.host.ctrl
      ?.inspectorModel(nodeId)
      ?.sections.flatMap((section) => section.fields)
      .find((entry) => entry.propertyPath === path && entry.control === "value-map");
    const byOrder = field?.valueMap?.byOrder;
    if (byOrder) {
      this.host.ctrl?.setDraftProperty(nodeId, path, Object.keys(byOrder).length > 0 ? { ...byOrder } : undefined);
    }
  }

  /**
   * A choice in the Format box, or a click on its suggestion: the preset's pattern, and
   * a default message where the component has none, go to the draft; "Any text" takes them away.
   * Save lands the pair as one undo step with the rest of the draft, and nothing is written until
   * the author chooses: the Email keyboard alone only makes the suggestion appear.
   */
  public applyPatternPreset(nodeId: string, choice: string): void {
    const node = this.host.ctrl?.editedNode(nodeId);
    if (!this.host.ctrl || !node) {
      return;
    }
    for (const write of patternPresetWrites(node, choice)) {
      this.host.ctrl.setDraftProperty(nodeId, write.path, write.value);
    }
  }

  /**
   * "Remove stale entries": the entries the field names as matching nothing now leave the draft's
   * map in the one edit (the others stay; the map goes when none is left). Nothing else prunes
   * them, and nothing here is deleted without the author pressing it.
   */
  public applyValueMapStale(nodeId: string, path: string): void {
    const field = this.host.ctrl
      ?.inspectorModel(nodeId)
      ?.sections.flatMap((section) => section.fields)
      .find((entry) => entry.propertyPath === path && entry.control === "value-map");
    const stale = field?.valueMap?.stale;
    if (stale && stale.length > 0) {
      this.host.ctrl?.setDraftProperty(nodeId, path, valueMapWithout(this.host.ctrl.draftProperty(nodeId, path), stale));
    }
  }

  public applyFileChoice(nodeId: string, path: string, select: HTMLSelectElement): void {
    const value = select.value;
    if (value === FILE_CHOICE_UPLOAD) {
      // No repaint here: the picker's `change` must reach the input that opened the dialog,
      // which a repaint would replace. The select goes back to what is set by itself.
      select.value = [...select.options].find((option) => option.defaultSelected)?.value ?? FILE_CHOICE_NONE;
      select.closest("[data-file-row]")?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
      return;
    }
    this.fileErrors(nodeId).delete(path);
    if (value === FILE_CHOICE_NONE) {
      this.host.ctrl?.setDraftProperty(nodeId, path, undefined);
      return;
    }
    const field = this.host.ctrl
      ?.inspectorModel(nodeId)
      ?.sections.flatMap((section) => section.fields)
      .find((entry) => entry.propertyPath === path);
    const choice = field?.assetChoices?.find((entry) => entry.id === value);
    if (choice) {
      this.host.ctrl?.setDraftProperty(nodeId, path, { ...choice.source });
    }
  }

}
