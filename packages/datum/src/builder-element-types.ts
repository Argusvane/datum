/**
 * The public types of <datum-form-builder>: the detail of each event it fires (a change, the
 * binding, dirty, the workspace and the mode, the PDF designer's and the journeys' events, a file
 * action, a save). builder-element.ts re-exports them.
 */
import type {
  renamePdfLayoutConditions,
  BuilderChangeReason,
  BuilderFileActionDetail,
  BuilderFileActions,
  LocaleChanges,
  BuilderModeChangeDetail,
  BuilderWorkspaceChangeDetail,
  DatumBuilderChangeDetail,
  FormDefinition,
  Journey,
  JourneyConfiguration,
  PdfConfiguration,
  PdfLayoutDocument
} from "@argusvane/datum-engine";

/** Where a renamed component's value moved in the data, when the rename carries it (the PDF layouts follow it). */
export type RenamedDataPath = Parameters<typeof renamePdfLayoutConditions>[3];

/** A rename as the page is told it: its own copy, with the rules and notes the builder added and the path it moved. */

/** One moved value path, before and after, as the builder's change announces it. */
export type MovedValuePath = NonNullable<DatumBuilderChangeDetail["dataMoved"]>[number];

/**
 * Detail of `datum-builder-change`: the form as authored so far, and why it changed. `mode`
 * says which side changed — `"form"` for the tree, `"pdf"` for the PDF layouts (reasons
 * `"layouts"` and `"template"` are the latter's own), `"journeys"` for the journeys (reason `"journeys"` for the catalog — a journey added, renamed, copied, removed, made the default,
 * the form's "Opens as" — and `"form-rename"` for a form component's new id followed into them;
 * `"page-rename"` and `"journey-rename"` follow an edit that gave a journey page, or a journey, a
 * new id, so the form's tests are carried along).
 */
export interface DatumFormBuilderChangeDetail {
  definition: FormDefinition;
  reason: BuilderChangeReason | "layouts" | "template" | "journeys" | "form-rename" | "page-rename" | "journey-rename";
  mode: string;
  selectedComponentId: string | undefined;
  /**
   * Only on the form's change that gave a component a new id. The form's own
   * references are not rewritten; the journeys follow it themselves, in a `"form-rename"`
   * change of their own right after this one.
   */
  renamed?: { from: string; to: string; dataPath?: RenamedDataPath };
  /**
   * Only on the change an Undo or a Redo of a rename made: the component answers to `to` again,
   * as the builder's own change says it. A page that followed {@link renamed} in references of
   * its own follows this too.
   */
  renameStepped?: { from: string; to: string; by: "undo" | "redo" };
  /**
   * Only on the change of an edit that moved where answers are stored (a data key, a container's
   * key or `scopeData`): each moved value path before and after, to be followed as one map by a
   * page reading answers by path. The change an Undo made announces the moves reversed (the
   * answers go back) and the change a Redo made the same moves again, with {@link historyStep}.
   * The array is the page's own copy.
   */
  dataMoved?: readonly { from: string; to: string }[];
  /**
   * On every change an Undo or a Redo made, so a page can tell a redone {@link dataMoved} from a
   * new one: apply each change's map as it is told, once. A follower whose rewrite joined the
   * step's own entry (a registered mode) skips these changes: the entry already puts it back.
   */
  historyStep?: "undo" | "redo";
}

/** Detail of `datum-builder-binding-change`: the canvas's picker chose a binding (`"datum"` for Datum's own). */
export interface DatumFormBuilderBindingChangeDetail {
  bindingId: string;
}

/** Detail of `datum-builder-dirty-change`: whether the definition now differs from the saved one. */
export interface DatumFormBuilderDirtyChangeDetail {
  dirty: boolean;
}

/** Detail of `datum-builder-workspace-change`: the author moved between Form, Logic, Data, Languages, Journeys and PDF. */
export type DatumFormBuilderWorkspaceChangeDetail = BuilderWorkspaceChangeDetail;

/** Detail of `datum-builder-mode-change`: the author moved between the form and its PDF layouts. */
export type DatumFormBuilderModeChangeDetail = BuilderModeChangeDetail;

/** Detail of `datum-pdf-layout-change`: a change to the definition's PDF layouts, with the definition ready to save. */
export interface DatumPdfLayoutChangeDetail {
  layout: PdfLayoutDocument;
  pdf: PdfConfiguration;
  definition: FormDefinition;
  reason: BuilderChangeReason | "layouts" | "template";
}

/** Detail of `datum-pdf-layout-select`: the PDF mode moved to another of the form's layouts. */
export interface DatumPdfLayoutSelectDetail {
  layoutId: string;
  layout: PdfLayoutDocument;
}

/** Detail of `datum-pdf-designer-ready`: a layout is up on the PDF side. */
export interface DatumPdfDesignerReadyDetail {
  layout: PdfLayoutDocument;
}

/** Detail of `datum-journey-change`: a change to the definition's journeys, with the definition ready to save. */
export interface DatumJourneyChangeDetail {
  /** The journey the change concerns — edited, added, renamed, copied, removed, made the default — when there is one. */
  journey?: Journey;
  /** The definition's `journey` block as it stands; `undefined` once edited down to saying nothing. */
  configuration: JourneyConfiguration | undefined;
  definition: FormDefinition;
  /**
   * A builder reason for an edit on the canvas or in the inspector; `"journeys"` for the catalog;
   * `"form-rename"` for a form component's new id followed; `"page-rename"` and `"journey-rename"`
   * right after the edit that gave a page, or a journey, another id (see `renamed`).
   */
  reason: BuilderChangeReason | "journeys" | "form-rename" | "page-rename" | "journey-rename";
  /** Only on `"page-rename"` and `"journey-rename"`: the journey concerned and the id before and after. */
  renamed?: { journeyId: string; from: string; to: string };
}

/** Detail of `datum-journey-select`: the Journeys side moved to another of the form's journeys. Nothing in the definition changed. */
export interface DatumJourneySelectDetail {
  journeyId: string;
  journey: Journey;
}

/**
 * What `fileActions` takes on `<datum-form-builder>`: the host's own New, Open or Download in
 * place of the element's, and its Save (which wins over the one the `save` attribute turns on),
 * a key set to `null` putting that button away, a key left out (or
 * `undefined`) keeping the element's own.
 */
export type DatumFormBuilderFileActions = {
  [K in keyof BuilderFileActions]?: NonNullable<BuilderFileActions[K]> | null | undefined;
};

/**
 * Detail of `datum-builder-file-action`: which of the bar's file actions completed (New, Open,
 * Download), the file's name when there is one, and the definition as it stands after it —
 * the new form after New or Open, ready to save. A Save a browser assistant asked for carries
 * `trigger: "agent"`, passed on from the builder's own event as it came; the
 * person's own Save carries none.
 */
export type DatumFormBuilderFileActionDetail = BuilderFileActionDetail & {
  definition: FormDefinition;
  /**
   * Only on a Download that left something worth saying: what the saved form lacks (it has no
   * submit button, so nobody can send it). The notice on the builder says the same; the
   * download itself goes ahead.
   */
  warnings?: DatumFormBuilderFileWarning[];
};

/** One thing a Download warned about (see {@link DatumFormBuilderFileActionDetail.warnings}). */
export interface DatumFormBuilderFileWarning {
  code: "no-submit-button";
  message: string;
}

/**
 * Detail of `datum-builder-save`: the element's own Save (the `save` attribute) was chosen,
 * past the unsaved-edits guard. A page that stores the form itself (a bare `save`) does it here
 * and hands the work to `waitUntil`; one that only adds to the element's own request
 * (`save="/url"`) listens for what it needs and lets the request go ahead, or calls
 * `preventDefault()` to do the storing in its place.
 */
export interface DatumFormBuilderSaveDetail {
  /** The form as authored: what this save stores, and the saved baseline once it succeeds. */
  definition: FormDefinition;
  /** The net change to the form's languages since it was loaded or last saved, for a page keeping a translation catalog. */
  localeChanges: LocaleChanges;
  /** `"agent"` when a browser assistant asked for the save; absent when the person did. */
  trigger?: "agent";
  /**
   * Has the save wait for `work`: the menu's item reads "Saving…" until it settles, and a
   * rejection is the save failing, its message shown beside the menu. Called while the event is
   * being dispatched; any number of listeners may each hand in their own.
   */
  waitUntil(work: Promise<unknown>): void;
}
