// The types of `<datum-form-renderer>` (form-renderer-element.ts): what a host passes it, the
// details of the events it dispatches, and the runtime it draws. form-renderer-element.ts
// re-exports every one of them.
import type { ComponentDefinition } from "../../core/schema/contracts.js";
import type { FieldInputState } from "../../core/schema/answer-kinds.js";
import type { SetValueOptions } from "../../core/events/event-types.js";
import type { JourneyNavigationResult } from "../../core/journey/journey-types.js";
import type { RenderMode } from "../core/render-contracts.js";
import type { JourneyActionOutcome, JourneyActionPage } from "../../core/journey/journey-action.js";
import type { PrintPageSize, PrintRendition } from "../print/model.js";
import type { PreparedPrint } from "../print/document.js";
import type { PdfLayoutDocument } from "../../core/schema/pdf-layout.js";
import type { PdfTimestamper } from "../pdf/pdf-provider.js";
import type { PrintDocumentPrepare } from "./print-frame.js";
import type { PdfSignatureRequestSettings } from "../pdf/pdf-signer.js";
import type { LiveBinding, LiveMode } from "../live/contract.js";
import type { LiveRuntime } from "../live/renderer.js";
import type { EffectiveNodeState } from "../../core/state/effective-state.js";

/** What goes with a `pdfSigner`: settings over the layout's `signature` block, and a timestamper. */
export interface PdfSignatureOptions {
  settings?: PdfSignatureRequestSettings | undefined;
  timestamper?: PdfTimestamper | undefined;
}

/** One of the form's PDF layouts, as a picker lists it: its id and its name for the locale. */
export interface PdfLayoutOption {
  id: string;
  label: string;
  kind: PdfLayoutDocument["kind"];
  /** What a download that names no layout prints when no layout's `when` holds: the declared default, else the first. */
  isDefault: boolean;
  /**
   * The layout has a `when`: a download that names no layout may print it, by the
   * answers. A picker offers an automatic choice once any layout is conditional.
   */
  conditional: boolean;
}

/**
 * Detail of the `datum-form-action` event, dispatched when a `button` component is
 * activated. The renderer reports *intent* and never acts on it: performing a `"submit"`
 * (or a `"download"`, which is a submit whose accepted envelope then goes to
 * `downloadSubmission`) needs a submission-mode id and version context that only the host
 * knows (`FormRuntime.submit(modeId, versionContext)`). `action` is the raw configured
 * string, so a form authored against a newer action vocabulary still reaches the host's
 * dispatcher.
 */
export interface DatumFormActionDetail {
  /**
   * The button's component id. For a journey's own Submit, which is no component of
   * the form, the form root's, with {@link journey} saying which page it was pressed on.
   */
  componentId: string;
  action: string;
  /** The button's `signature` option: the signing provider id its submit should use, `"webauthn"` for a passkey. */
  signature?: string;
  /** Set when a journey's last page submits through its own Submit. */
  journey?: { journeyId: string; pageId: string };
}

/**
 * Detail of the cancelable `datum-print` event, dispatched by {@link DatumFormRendererElement.print}
 * before the dialog opens: the complete HTML the browser is about to print, the print theme it is
 * drawn with, and why the theme asked for was set aside for the basic one, when it was. A host
 * that calls `preventDefault()` takes the document over — to a PDF service, its own window — and
 * nothing prints (no frame is opened for a theme without a self-check; the one opened to check a
 * theme is removed).
 */
export interface DatumPrintDetail {
  html: string;
  /** The id of the print theme the document is drawn with. */
  theme: string;
  /** Why the print theme asked for could not print as it should: its self-check's problems, or a drawer it refused. */
  fellBack?: string[];
}

/** What a {@link DatumFormRendererElement.print} or {@link DatumFormRendererElement.preparePrintDocument} call asks for. */
export interface PrintCallOptions {
  /**
   * `answers`: what the person gave. `blank`: a paper form to fill in by hand. `filled`: the
   * paper form's look with the answers written in. Absent, the form's default rendition
   * (`configuration.print.defaultRendition`, else the first it offers, else `answers`); one the
   * form does not offer is still printed when asked for.
   */
  rendition?: PrintRendition;
  /** The paper: `auto` (the default) leaves the size to the print dialog; the margin is CSS lengths (default `16mm`). */
  page?: { size?: PrintPageSize; margin?: string };
  /** Print in this locale (a BCP 47 tag) rather than the one the form shows; the live form's locale is left as it is. */
  locale?: string;
  /**
   * {@link print} only: run on the document once it is parsed, before any of it is in the print
   * frame (`PrintDocumentPrepare`). The builder's test print holds a form's remote pictures there
   * until its author agrees to load them. `datum-print` still carries the document as built.
   */
  prepare?: PrintDocumentPrepare;
}

/** The renditions a form offers a person ({@link DatumFormRendererElement.printRenditions}), and the one a print without a rendition asks for. */
export interface PrintRenditionsOffered {
  offered: PrintRendition[];
  default: PrintRendition;
}

/**
 * A print document built and not presented ({@link DatumFormRendererElement.preparePrintDocument}):
 * the complete HTML, the print model it is drawn from (`model.rendition`, `model.page` with its
 * running bands), the id of the print theme it is drawn with, and why the theme asked for was set
 * aside for the basic one (`fellBack`), when it was. `selfCheck` and `fallback` are what the print
 * frame runs once the document's sheets are in: a theme whose self-check fails is printed with the
 * basic theme's document instead.
 */
export type { PreparedPrint };

/**
 * Detail of `datum-locale-applied`, dispatched when a locale picked through the chrome's
 * language switcher (see `FormChromeConfiguration`) has been applied to the runtime.
 */
export interface DatumLocaleAppliedDetail {
  locale: string;
}

/**
 * Detail of `datum-locale-rejected`, dispatched when the runtime refused a locale picked
 * through the switcher — one outside the form's `supportedLocales`. The control has already
 * been put back to the locale the form is still in; `message` is the runtime's reason, for a
 * host that wants to show it.
 */
export interface DatumLocaleRejectedDetail {
  locale: string;
  message: string;
}

/**
 * The runtime the element draws: what the live renderer needs of it (`LiveRuntime`: its event bus,
 * its writes, `validatePath` for the leave-field check, `setDateParts` for a date typed part by
 * part, the definition for its `kinds` map) and what the renderer's modules drive (steps,
 * journeys, the language switch, data grid rows). `FormRuntime` satisfies it structurally; so
 * does the builder's preview runtime, which leaves the journey and navigation members out.
 */
export interface RenderHostRuntime extends LiveRuntime {
  /**
   * `path` is a *value path*, which is the component id for every component outside a
   * data-scoping `container` and `<container id>.<component id>` inside one. `FormRuntime`
   * parses it as a component path, so both forms work unchanged.
   */
  setValue(path: string, value: unknown, options?: SetValueOptions): void;
  /**
   * The control editing `path` has been left. Optional: a runtime without it
   * (the builder's preview) simply has no commit signal.
   */
  commitValue?(path: string): void;
  /**
   * What the control at `path` knows that the empty answer it writes cannot say: a
   * date typed in part, a number box the browser could not read; `undefined` forgets it.
   * Optional: a runtime without it (the builder's preview) reads such an answer as empty.
   */
  setInputState?(path: string, state: FieldInputState | undefined): void;
  /** What {@link setInputState} last recorded for `path`, while it still holds. Optional, as that is. */
  inputState?(path: string): FieldInputState | undefined;
  /**
   * The components whose Validate rule (`rules.validWhen`) does not hold, id -> `true`:
   * what builder Try it hands the field-constraints stage. `FormRuntime` and the builder's
   * preview have it; optional so a host's own runtime need not.
   */
  invalidMap?(): Record<string, boolean>;
  /** The row cells whose Validate rule does not hold for their row, by answer key (`items[1].qty`): {@link invalidMap}'s per-row twin. */
  invalidRowMap?(): Record<string, boolean>;
  /** Each row cell's requiredness in its row, by answer key: what builder Try it holds a row's cell to. */
  requiredRowMap?(): Record<string, boolean>;
  /** A node's state in one entry of a section (`FormRuntime.rowState`): what builder Try it hides a row's errors by. */
  rowState?(entry: string, componentId: string): EffectiveNodeState | undefined;
  /** Each node's state as it would be with `values` for the answers, nothing written (`FormRuntime.trialStates`): what an assistant's row is held to before it is written. */
  trialStates?(values: Record<string, unknown>): {
    effectiveState(componentId: string): EffectiveNodeState | undefined;
    rowState(entry: string, componentId: string): EffectiveNodeState | undefined;
    valueAt(path: string): unknown;
    stateReadsItself(componentId: string): boolean;
  };
  /**
   * The component definitions the runtime was built with: a host's or a plugin's own types, each
   * drawn by its `adapter` laid over the binding. `FormRuntime` has it; a runtime
   * without it (the builder's preview, whose canvas lays the controller's) draws none of them.
   */
  componentDefinitions?(): readonly ComponentDefinition[];
  /** With `scope`, only that component's subtree is checked (a multi-step form's Continue). */
  validate(options?: { scope?: string }): Promise<unknown>;
  /**
   * Moves a multi-step form to `stepId`, through the runtime's hooks and gating
   * rules; the `NAVIGATION_COMPLETED` it publishes redraws the form on the new step.
   * Optional: without it (the builder's preview) the steps switch in place.
   */
  navigate?(stepId: string): Promise<{ ok: boolean }>;
  /** Records a step as completed before Continue navigates on. Optional. */
  markStepCompleted?(stepId: string): void;
  /**
   * Switches the form's locale; the chrome's language switcher drives it. Expected to throw
   * for a locale the form does not support (as `FormRuntime.setLocale` does), which the
   * renderer reports as `datum-locale-rejected`.
   */
  setLocale(locale: string): void;
  /**
   * A journey's navigation: Continue checks the page and moves on, Back follows the
   * path, a jump opens a page at or before the furthest reached. The runtime decides and
   * publishes `PAGE_CHANGED`, which redraws the form on the new page; a refusal comes back as
   * `{ ok: false, reason }`. Optional: a runtime that runs no journey (the builder's preview)
   * leaves them out, and its `journeyView` with them.
   */
  nextPage?(): Promise<JourneyNavigationResult>;
  /**
   * What a journey page's action comes to (`FormRuntime.journeyAction`): Continue on a page that
   * is not the last, else the page's own submit button, else the journey's Submit. Optional like
   * the navigation above, which it belongs with.
   */
  journeyAction?(page: JourneyActionPage): Promise<JourneyActionOutcome>;
  previousPage?(): Promise<JourneyNavigationResult>;
  goToPage?(pageId: string, options?: { direction?: "jump" | "error" | "change" }): Promise<JourneyNavigationResult>;
  /**
   * A data grid's row buttons: Add appends an empty row, Remove drops
   * one, Move up / Move down swap it with its neighbour; the runtime publishes
   * `COLLECTION_CHANGED` and the form is drawn again. Optional: under a runtime without them
   * the buttons are drawn and do nothing when pressed.
   */
  addRow?(collectionPath: string, row?: Record<string, unknown>): number;
  removeRow?(collectionPath: string, rowIndex: number): void;
  reorderRow?(collectionPath: string, fromIndex: number, toIndex: number): void;
  /**
   * Each data grid's row-count bounds as of the last recompute, its `rules.minRows` /
   * `rules.maxRows` laid over its fixed ones (`FormRuntime.dataGridRowBounds`): what
   * Add and Remove are disabled at. Optional: without it the configuration's bounds stand.
   */
  dataGridRowBounds?(): Record<string, { minRows: number; maxRows: number | undefined }>;
  /**
   * The most rows a collection may hold, a grid and a repeating section alike
   * (`FormRuntime.rowsCap`, the host's cap): what Add is disabled at. Optional: without it, 500.
   */
  rowsCap?(): number;
}

/** A binding as the element was given it: an object, an id registered with `registerBinding`, or nothing (Datum's). */
export type FormRendererBinding = LiveBinding | string;

/** The element's `mode`: the live renderer's, plus `"pdf"`, which draws as `"readonly"` (a PDF is the PDF pipeline's to make). */
export type FormRendererMode = LiveMode | RenderMode;
