/**
 * The Journeys mode's public contract (`journey-builder-mode.ts` re-exports it): its options, the
 * details of the changes it reports, the runtime a host hands Try it, and the mode's own interface
 * beyond `BuilderMode`. Types only, so the mode's collaborators read them without the mode.
 */
import type { JourneyNavigationResult, JourneyTrace, JourneyView } from "../../core/journey/journey-types.js";
import type { ComponentDefinition, TranslationCatalog } from "../../core/schema/contracts.js";
import type { FormTranslations } from "../../core/localization/translations.js";
import type { Journey, JourneyConfiguration } from "../../core/schema/journey.js";
import type { ComponentNode, LocalizationConfiguration } from "../../core/schema/types.js";
import type { RenderHostRuntime } from "../../render/web-component/form-renderer-element.js";
import type { OutsideDocument } from "../../core/localization/locale-documents.js";
import type { BuilderController, BuilderChangeReason, TranslatableText } from "../controller/builder-controller.js";
import type { BuilderMode, BuilderModeAddOptions, BuilderModeTryIt } from "../web-component/shell/builder-modes.js";
import type { BuilderTextCatalog, BuilderTextOptions } from "../logic/builder-texts.js";
import type { DuplicateJourneyOptions, JourneyOpensAs } from "./journey-catalog.js";
import type { JourneyMapLayout } from "../journey-map/journey-map-preferences.js";
import type { JourneyAddChoice } from "./journey-designer.js";

/** A change to the definition's journeys. */
export interface JourneyBuilderModeChangeDetail {
  /** The journey the change concerns — edited, added, renamed, copied, removed, made the default — when there is one. */
  journey?: Journey | undefined;
  /** The definition's `journey` block as it stands: `undefined` once edited down to saying nothing. */
  configuration: JourneyConfiguration | undefined;
  /**
   * A builder reason for an edit on the canvas or in the inspector; `"journeys"` for the catalog; `"form-rename"` for a rename followed;
   * `"page-rename"` after the edit that gave a page of the journey another id (the Tests follow it), `renamed` saying which.
   */
  reason: BuilderChangeReason | "journeys" | "form-rename" | "page-rename" | "journey-rename";
  /** The journey the page moved to with this change, when it moved. */
  select?: string | undefined;
  /** With `"page-rename"` (or `"journey-rename"`): the journey and the page id (or journey id) it had and has now. */
  renamed?: { journeyId: string; from: string; to: string } | undefined;
}

/** The page moved to another of the form's journeys. Nothing in the definition changed. */
export interface JourneyBuilderModeSelectDetail {
  journeyId: string;
  journey: Journey;
}

/**
 * What the canvas shows of the journey on the page: its flow map (the
 * default) or one step edited as the person sees it. The preview left the bar for Try it;
 * "preview" or "pages" from an old caller or stored value reads as "map".
 */
export type JourneyModeView = "map" | "step";

/** What a host is asked for when the Journeys mode runs a journey in Try it (`previewRuntime`). */
export interface JourneyPreviewRuntimeRequest {
  /**
   * The journeys the preview runs, for the runtime's `journeyConfiguration` as it is (a
   * function, read on every recompute): the journey on the page as it stands, drafts included,
   * alone and its own default. Its pages go by the designer's node ids, so a page keeps its
   * place while its id is typed; the definition's own block is not what a preview runs.
   */
  journeyConfiguration: () => JourneyConfiguration | undefined;
  /** The journey the runtime opens as (its `journey`). */
  journeyId: string;
  /** The language the form is previewed in; the mode switches the runtime to it when the runtime opens in another. */
  locale: string;
  /** The form as committed, for a host that builds the runtime's definition from it. */
  root: ComponentNode;
  /**
   * The host's row cap as the builder was given it (`BuilderController.rowsCap()`), for the
   * runtime's `rowsCap`: the journey is tried under the cap the form runs under. Absent: 500.
   */
  rowsCap?: number | undefined;
  /** The form's locales as committed. */
  localization: LocalizationConfiguration | undefined;
  /**
   * The form's translations as committed, for a host that builds the runtime's
   * definition from `root`: a journey's name and its pages' titles are worded there, and the
   * pages are keyed by the preview's node ids (the entries of a page written under another id
   * are moved to its node id).
   */
  translations?: FormTranslations | undefined;
}

/**
 * The runtime a preview runs on: what the renderer needs, and the journey calls the preview
 * makes. A `FormRuntime` built with the request's `journeyConfiguration` and `journey` is one;
 * that option is what makes it a preview, which is never checked against a server.
 */
export interface JourneyPreviewRuntime extends RenderHostRuntime {
  /** Re-reads `journeyConfiguration` and works the path out again. */
  refreshJourney(): void;
  journeyView(): JourneyView | undefined;
  /**
   * The path and the decisions it was worked out by (`FormRuntime.journeyTrace`), which Try it's
   * map marks the way taken from. Optional: a runtime that cannot say it has only its step marked.
   */
  journeyTrace?(): JourneyTrace | undefined;
  startJourney(journeyId?: string, options?: { pageId?: string }): JourneyNavigationResult;
}

export interface JourneyBuilderModeOptions {
  /** The shell's form controller (`<datum-builder>.controller`): the form the journeys are built over, read live. */
  form: BuilderController;
  /** The definition's `journey` block to start from; anything but an object reads as none. */
  journey?: unknown;
  /** Which journey to put on the page first; absent, the default. */
  journeyId?: string | undefined;
  /** The host's catalog, for journey names and labels keyed there. */
  translations?(): TranslationCatalog | undefined;
  /**
   * The builder's own words per locale (`<datum-builder>.textCatalog`), read live: the designer,
   * its map, try session and checks, and the rows listed for the Languages workspace use it.
   * Absent: the shell hands its own over when the mode is added (`BuilderMode.textCatalog`). The
   * language is the builder's own (`BuilderMode.textWords`).
   */
  textCatalog?: (() => BuilderTextCatalog | undefined) | undefined;
  /**
   * The builder's words from the start, read live (`BuilderMode.textWords`): its own language and
   * catalog. Absent: the shell lends them when the mode is added.
   */
  textWords?: (() => BuilderTextOptions) | undefined;
  /** Which leaves carry no answer (a host's own static components). Absent: the engine's. */
  isValueless?: ((node: ComponentNode) => boolean) | undefined;
  /**
   * The form's component definitions, as the host registers them for the form's builder: what
   * a presentation's page-only fields are made from, read when a journey's designer
   * is built. Absent: the designer offers no page-only field, and draws those a journey holds.
   */
  formDefinitions?: (() => readonly ComponentDefinition[] | undefined) | undefined;
  /**
   * The runtime Try it runs the journey on, built by the host as it builds its own
   * forms' — with its validators and data sources, and without drafts, a sandbox or anything
   * that delivers, since nothing is submitted from Try it. Called again for Restart and when
   * the form's tree or locales change (the answers are replayed into the new one). Absent: the
   * engine's own, over the form's field constraints alone, which the Journey card says.
   */
  previewRuntime?: ((request: JourneyPreviewRuntimeRequest) => JourneyPreviewRuntime) | undefined;
  onChange?(detail: JourneyBuilderModeChangeDetail): void;
  onSelect?(detail: JourneyBuilderModeSelectDetail): void;
  /** The designer could not load, an edit could not be kept, a catalog action was refused. */
  onError?(message: string, cause?: unknown): void;
}

export interface NewJourneyOptions {
  /** Blank or absent: "Journey", "Journey 2", …, or the copy's own name. */
  name?: string | undefined;
  /**
   * `"blank"`: one empty questions step (what the add popover makes). A copy of the journey on
   * the page. Or the form in one of its shapes, for a caller that names one (an agent): a one-page
   * shape starts titled as the form with its page heading hidden: it looks
   * like the form until the author changes it.
   */
  from: JourneyAddChoice;
  /** Put the new journey on the page. Default `true`. */
  select?: boolean | undefined;
  /**
   * Runs the catalog write that adds the journey (its one synchronous step, after the designer
   * has loaded), so an agent's writing flag is up exactly while the mode writes and down across
   * the await. Must run `step` at once, once. Absent: the write runs as is.
   *
   * @internal
   */
  around?: ((step: () => void) => void) | undefined;
}

export interface JourneyBuilderMode extends BuilderMode {
  /**
   * The definition's `journey` block as edited: the value given, as given, object or not
   * (`null` from a store, say), until the first edit; after it, `undefined` once it says
   * nothing. Assigning starts over on another block.
   */
  journeyConfiguration: JourneyConfiguration | undefined;
  /** Starts over on another definition's block (Open form file, New form): every designer is dropped. */
  reseed(configuration: unknown): void;
  /** The journeys listed: usable ones, the first with each id. */
  readonly journeys: Journey[];
  /** The journey on the page; assigning puts another there. */
  journeyId: string | undefined;
  /** The journey on the page as it stands (committed edits; drafts wait for Save). */
  readonly journey: Journey | undefined;
  /** Whether the journey on the page has its designer built. */
  readonly ready: boolean;
  /**
   * What the canvas shows of the journey on the page (the bar's Map | Step); `"map"` while there
   * is none, and by default. Anything else assigned (`"pages"` once was a view) reads as `"map"`;
   * a journey with no step shows its map.
   */
  view: JourneyModeView;
  /**
   * How the Map view draws the journey: `direction` down or right. Remembered per
   * viewer, never in the definition, where the host remembers panels (`persist-panels`).
   * Assigning anything else keeps the direction; a map on the page is drawn again, fitted.
   */
  mapLayout: JourneyMapLayout;
  /** The runtime the journey runs on while Try it runs it; `undefined` otherwise, and while its chunk loads. */
  readonly previewRuntime: JourneyPreviewRuntime | undefined;
  /** Try it in the Journeys workspace: the journey's session, the Journey card and its actions. */
  readonly tryIt: BuilderModeTryIt;
  /** What the form opens as where the host names nothing: `opensAs`, else a journey whenever there is one. */
  readonly opensAs: JourneyOpensAs;
  selectJourney(id: string): Promise<void>;
  /** A new journey, made from the form (the designer is loaded for it), added and by default put on the page. */
  newJourney(options: NewJourneyOptions): Promise<Journey>;
  addJourney(journey: Journey, options?: { select?: boolean | undefined }): void;
  replaceJourney(id: string, journey: Journey): void;
  /**
   * The journey under another name; the id stays. An empty name is no name. `name` is the
   * default-language string; the name's translations stay as they are.
   */
  renameJourney(id: string, name: string): void;
  duplicateJourney(id: string, options?: DuplicateJourneyOptions & { select?: boolean | undefined }): Journey;
  /** Removes the journey; the form may be left with none. */
  removeJourney(id: string): void;
  setDefaultJourney(id: string): void;
  /** Writes `opensAs` (a catalog action, reported as `"journeys"`); `"journey"` removes the key unless the block given wrote it. */
  setOpensAs(value: JourneyOpensAs): void;
  /**
   * Makes the form open as the journey `id`, or as the whole form for `"form"`: the
   * default journey and `opensAs` together, one catalog change reported as `"journeys"`. What the
   * documents menu's "Set as default" does.
   */
  chooseOpensAs(id: string): void;
  /**
   * Writes `next` as the catalog, the way every catalog action commits (one change reported as
   * `"journeys"`, about the journey `subjectId` when it is listed): an agent's undo of its own
   * catalog action, computed from the catalog as it stands. Designers follow
   * the change as for any catalog action and keep their histories, the person's included; never
   * the reseeding {@link journeyConfiguration} setter, which starts every designer over. The page
   * keeps the journey it shows unless `next` no longer lists it. `next` is copied, never kept.
   * No step of the form's history, unless translations move with it (a journey taken away or
   * brought back): then one step holds the change and its wording.
   *
   * @internal
   */
  applyCatalogForAgent(next: JourneyConfiguration | undefined, subjectId: string | undefined): void;
  /**
   * Opens the add popover (what an overview's New and "New journey…" do), under `anchor` when
   * given; `options` as the shell's add passes them.
   */
  openAdd(anchor?: HTMLElement, options?: BuilderModeAddOptions): Promise<void>;
  /**
   * "Ask it here": puts the form component the journey on the page asks nowhere
   * onto its last page that every path takes (a one-page journey's only page, when no condition
   * holds it back), else onto one new page where every path reaches it — so its Required is
   * never relaxed by the path — as one undo entry, through the
   * unsaved-edits prompt. Whether it was placed now.
   */
  askUnassigned(componentId: string): Promise<boolean>;
  /**
   * "Make it optional on the form": selects the form component on the Form tab, so
   * the author changes its Required there; nothing is edited for them.
   */
  openFormComponent(componentId: string): void;
  /**
   * "Ask differently here…": the form field the journey on the page reuses at
   * `nodeId` (a question, at the top of a page or inside a layout of its own) is replaced in its
   * place by a page-only field of the same type that fills it, its label, help and options
   * copied, under a fresh id — one undo entry, through the unsaved-edits prompt — and that field
   * is selected, to be worded differently. Whether it was replaced now.
   */
  askDifferently(nodeId: string): Promise<boolean>;
  /**
   * Not on the bar (the Form fields panel places a field on the step shown, and a required
   * field's finding offers "Ask it here"); kept as the mode's API.
   * Puts what the journey on the page asks on no page onto the selected page (or the page
   * holding the selection) unless it is an exit page, else onto one new page at the end — one
   * undo entry. A one-page journey's go onto its one page whatever is selected, before its
   * closing buttons: it stays one page unless the author adds a page. Whether
   * anything was placed now (`false` too when the unsaved-edits prompt holds it).
   */
  addUnassigned(): Promise<boolean>;
  /**
   * Not on the bar (each such question's finding offers "Remove"); kept as the mode's API. Takes the questions whose form component the form no longer has off the journey on the
   * page — one undo entry, through the unsaved-edits prompt. Whether anything was removed now
   * (`false` too when the prompt holds it).
   */
  removeMissing(): Promise<boolean>;
  /**
   * Every journey's texts for the Languages workspace (`BuilderMode.translatableTexts`): names,
   * wording and page titles, then each page's own nodes' texts, written or not, each with its
   * default-language string and the address its translations live at in the definition's map
   * (`journeys › <journeyId> › …`; a page-only node's under its own id). Grouped
   * `journey.<journeyId>[.<pageId>]`. `words` are the builder's own words for the rows' labels
   * (English when absent).
   */
  translatableTexts(words?: BuilderTextOptions): TranslatableText[];
  /**
   * The journeys' block as a document the form's history can read and rewrite: the
   * texts it holds with their defaults, and a writer for new defaults (Make default changes them
   * together with the map, in one undo step). The block holds no translations, so a language
   * removed or renamed never touches it (`BuilderController.setOutsideDocuments`).
   */
  localeDocument(): OutsideDocument;
}
