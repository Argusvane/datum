/**
 * The saved baseline of <datum-form-builder>: the definition as last saved, which `dirty`
 * compares the definition with, set from the definition a page loads and then by the host.
 */
import type { FormDefinition } from "@argusvane/datum-engine";

import type { DatumFormBuilderElement } from "../builder-element.js";
import type { DatumFormBuilderDirtyChangeDetail } from "../builder-element-types.js";
import { emit } from "../support.js";

/** What {@link SavedBaseline} reads of the element it serves. */
export interface SavedBaselineHost {
  /** The element, by its public surface: the definition, the edits held outside it, and the inner builder. */
  element: Pick<DatumFormBuilderElement, "definition" | "hasUnsavedChanges" | "builder"> & HTMLElement;
  /** The definition as loaded, as the saved baseline (see the element's `loadBaselineSignature`). */
  loadedSignature: () => string;
}

/** The saved baseline and the `dirty` flag that follows it. */
export class SavedBaseline {
  /**
   * The definition as last saved, as JSON. Set from the definition a page loads, then by
   * `markSaved()` or `savedDefinition`; `dirty` compares with it.
   */
  private signature: string | undefined;
  /** The saved baseline parsed once per signature, for the getter. */
  private parsed: { signature: string; definition: FormDefinition } | undefined;
  /** Whether the next seeding's `"init"` sets the baseline: the definition a page loads is the saved one until it says otherwise. */
  public pending = true;
  /** Whether the baseline is the definition as loaded (not a host's `markSaved` / `savedDefinition`), and untouched since. */
  private fromLoad = false;
  private editedSince = false;
  public dirty = false;

  private readonly host: SavedBaselineHost;

  constructor(host: SavedBaselineHost) {
    this.host = host;
  }

  /** The definition as it stands is the new baseline, and so are its languages. */
  public markSaved(): void {
    const element = this.host.element;
    element.builder?.markLocalesSaved();
    this.signature = JSON.stringify(element.definition);
    this.pending = false;
    this.fromLoad = false;
    this.update();
  }

  /** The definition as the host last saved it (the one loaded, or the last `markSaved()`). */
  public get definition(): FormDefinition | undefined {
    if (this.signature === undefined) {
      return undefined;
    }
    if (this.parsed?.signature !== this.signature) {
      this.parsed = {
        signature: this.signature,
        definition: JSON.parse(this.signature) as FormDefinition
      };
    }
    return this.parsed.definition;
  }

  public set definition(value: FormDefinition | undefined) {
    this.signature = value === undefined ? undefined : JSON.stringify(value);
    this.pending = value === undefined;
    this.fromLoad = false;
    this.update();
  }

  /**
   * After every change: the first seeding of a loaded definition sets the baseline, and the dirty
   * flag follows. `true` when the change was an edit (not a seeding, a selection or a preview).
   */
  public changed(reason: string): boolean {
    let edited = false;
    if (this.pending && reason === "init") {
      this.signature = this.host.loadedSignature();
      this.pending = false;
      this.fromLoad = true;
      this.editedSince = false;
    } else if (reason !== "init" && reason !== "select" && reason !== "preview") {
      this.editedSince = true;
      edited = true;
    }
    this.update();
    return edited;
  }

  /**
   * A mode attached after the first seeding reads its block in its own words (the PDF side's
   * default layout, say). Until the author edits anything, the definition as loaded is the saved
   * one in those words too, so `dirty` does not count the difference.
   */
  public retake(): void {
    if (this.fromLoad && !this.editedSince) {
      this.signature = this.host.loadedSignature();
      this.update();
    }
  }

  private update(): void {
    const element = this.host.element;
    // A draft held outside the tree counts, as it does for hasUnsavedChanges(): the definition
    // omits it, so a host gating Save on `dirty` would otherwise see a clean form.
    const dirty =
      this.signature !== undefined &&
      (JSON.stringify(element.definition) !== this.signature || element.hasUnsavedChanges());
    // A phone's menu drawer says whether the form is saved.
    const builder = element.builder;
    if (builder) {
      if (this.signature === undefined) {
        builder.saveState = undefined;
      } else {
        builder.saveState = dirty ? "unsaved" : "saved";
      }
    }
    if (dirty === this.dirty) {
      return;
    }
    this.dirty = dirty;
    element.toggleAttribute("dirty", dirty);
    emit<DatumFormBuilderDirtyChangeDetail>(element, "datum-builder-dirty-change", { dirty });
  }
}
