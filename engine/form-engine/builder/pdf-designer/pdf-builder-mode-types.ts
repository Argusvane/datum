/**
 * The PDF mode's contract with its host: the mode itself (`PdfBuilderMode`), the options it is
 * made with, the executor it renders and reads PDFs with, and what its events and agent seams carry.
 */
import type { DataSourceSet, TranslationCatalog } from "../../core/schema/contracts.js";
import type { FormTranslations } from "../../core/localization/translations.js";
import type { OutsideDocument } from "../../core/localization/locale-documents.js";
import type { ValuePathMove } from "../formula/rename.js";
import type { BuilderTextCatalog, BuilderTextOptions } from "../logic/builder-texts.js";
import type {
  PdfConfiguration,
  PdfLayoutDocument,
  PdfTemplateLayout,
  PdfTemplateSource
} from "../../core/schema/pdf-layout.js";
import type { ComponentNode, LocalizationConfiguration } from "../../core/schema/types.js";
import type { DataSourceResolver } from "../../render/core/component-options.js";
import type { RenderableRuntime } from "../../render/core/runtime-render-bridge.js";
import type { PdfTemplateInfo } from "../../render/pdf/pdf-abi.js";
import type { PdfThemeOption } from "../../render/pdf/pdf-components.js";
import type { PdfPageRasterizer } from "../../render/pdf/pdf-pages.js";
import type { PdfBindingSuggestion, PdfThemeDefinition, PdfThemeSource } from "../../render/pdf/pdf-theme.js";
import type {
  PdfFontProvider,
  PdfImageResolver,
  PdfRenderProvider,
  PdfTemplateResolver
} from "../../render/pdf/pdf-provider.js";
import type { RenderFormPdfResult } from "../../render/pdf/pdf-service.js";
import type { BuilderController, BuilderChangeReason, TranslatableText } from "../controller/builder-controller.js";
import type { BuilderMode, BuilderModeAddOptions } from "../web-component/shell/builder-modes.js";
import type { DuplicatePdfLayoutOptions } from "./layout-catalog.js";
import type { PdfDesigner } from "./pdf-designer.js";
import type { DefinitionBudget } from "./pdf-template-source.js";
import type { PdfModeSeed } from "./pdf-mode-model.js";
import type { PdfTemplateDesigner } from "./pdf-template-designer.js";

/** The PDF executor: what renders bytes, fills templates and inspects PDFs. */
export interface PdfBuilderModeSupport {
  provider: PdfRenderProvider;
  fonts?: PdfFontProvider | undefined;
  images?: PdfImageResolver | undefined;
  /** The host's default PDF theme, for a layout that names none. */
  theme?: PdfThemeDefinition | undefined;
  /**
   * The binding the form is drawn by and the PDF theme it suggests. A layout that names no theme,
   * under a host that names none either, previews under the suggestion.
   */
  binding?: PdfBindingSuggestion | undefined;
  /** Where a layout's `theme` id is looked up: the host's theme registry, or a lookup. */
  themes?: PdfThemeSource | undefined;
  /** Draws a template's pages for the area editor. Absent: blank sheets of the right size. */
  pages?: PdfPageRasterizer | undefined;
}

export type PdfBuilderModeSupportSource = PdfBuilderModeSupport | (() => Promise<PdfBuilderModeSupport>);

/** A change to the definition's PDF layouts. */
export interface PdfBuilderModeChangeDetail {
  /** The layout the change concerns: the one designed, or the one added, renamed, copied, removed or given a mapping. */
  layout: PdfLayoutDocument;
  /** The definition's `pdf` block as it stands. */
  pdf: PdfConfiguration;
  /**
   * A builder reason for an edit on the canvas or in the inspector; `"layouts"` for the list —
   * and for a form rename followed into a layout's condition, one change per layout
   * rewritten; `"template"` for a template edit landed.
   */
  reason: BuilderChangeReason | "layouts" | "template";
  /** The layout the page moved to with this change, when it moved. */
  select?: string | undefined;
}

/** The page moved to another of the form's layouts. Nothing in the definition changed. */
export interface PdfBuilderModeSelectDetail {
  layoutId: string;
  layout: PdfLayoutDocument;
}

/** A layout is up: its designer built over it, its pages on the canvas for a populated form. */
export interface PdfBuilderModeReadyDetail {
  layout: PdfLayoutDocument;
}

export interface PdfBuilderModeOptions {
  /** The executor, or a loader for it (the kernel module, fetched on first use). Absent: `support` may be assigned later. */
  support?: PdfBuilderModeSupportSource | undefined;
  /** The form the layouts print — read whenever the mode activates, so the designer follows the form's edits. */
  formRoot(): ComponentNode;
  /**
   * The form's own controller, for a populated form's "Create form fields": the
   * fields the template needs go into the form there, as one undoable insert on the Form tab.
   * Absent, the button is not offered. Its load token (`remoteLoadToken`) also says whether the
   * author agreed to load the form's remote pictures, which the PDF previews wait for.
   */
  form?(): BuilderController | undefined;
  /**
   * The host's registered PDF themes, for the document's "PDF theme" select — read when a
   * layout's designer is built (a list that changes afterwards shows on the next `reseed`).
   * Kept apart from `support`, so listing themes never loads the executor. Absent: a free id.
   */
  pdfThemes?(): readonly PdfThemeOption[] | undefined;
  /** Sample answers the previews show; absent, fields preview empty. */
  values?(): Record<string, unknown>;
  /** The language the form's content reads in: its labels, the layouts' names and texts, the previews. Absent: English. */
  locale?(): string | undefined;
  /** The host's translation catalog (host data; an entry there wins over the definition's own). */
  translations?(): TranslationCatalog | undefined;
  /**
   * The definition's own translations (`FormDefinition.translations`), read live. The
   * layouts' texts are strings in the form's default language; their translations are this map's
   * `pdf` kind, which the Languages workspace edits through the form's controller. The mode reads
   * it to word the canvas and the layout names, and rewrites it only to prune or move what a
   * deleted or renamed layout, node or mapping leaves behind (through `form()`'s
   * `rewriteTranslations`). Absent: read from `form()`, else none.
   */
  formTranslations?(): FormTranslations | undefined;
  /**
   * The host's builder texts per locale (`BuilderTextCatalog`), read live: the bar's words, the
   * panels', the findings' and the layouts' rows in Languages come from it in the builder's own
   * language (`BuilderMode.textWords`), never in `locale`. Absent: the shell hands its own over
   * when the mode is added (`BuilderMode.textCatalog`).
   */
  textCatalog?(): BuilderTextCatalog | undefined;
  /**
   * The builder's words from the start, read live (`BuilderMode.textWords`): its own language and
   * catalog. The layouts an unusable seed leaves out are reported in them as the mode is made.
   * Absent: the shell lends them when the mode is added.
   */
  textWords?: (() => BuilderTextOptions) | undefined;
  /**
   * The form's `FormDefinition.localization` — its supported locales. A layout's own text (its
   * name, the document title, headings, static text) is a string in the default language, and
   * the Languages workspace holds its translations; the mode declares the locales on
   * its controllers all the same, for the inspector's coverage line. The list itself is edited on
   * the Form side only. Read whenever the mode activates, so a locale the form gains is offered
   * on the next visit. Absent: single-language.
   */
  localization?(): LocalizationConfiguration | undefined;
  dataSources?(): DataSourceSet | undefined;
  dataSourceResolver?: DataSourceResolver | undefined;
  /** A runtime over the form and the sample answers, for previews and test fills: the host's live one, or one it builds. */
  runtime(): RenderableRuntime;
  /**
   * A runtime over the form and the answers tried in Try it laid over the sample ones,
   * for the bar's Preview PDF. Absent or returning undefined: `runtime` is used. The shell's
   * wrapper returns one only when Try it holds an answer, so a host's own runtime keeps its
   * precedence otherwise.
   */
  triedRuntime?(): RenderableRuntime | undefined;
  /**
   * How many answers `triedRuntime` carries that were typed in Try it: its runtime also holds
   * the host's sample values, which are not the author's. Absent: the runtime's dirty keys.
   */
  triedCount?(): number;
  /**
   * Empties the answers tried in Try it, for the preview dialog's Clear answers. Absent: the
   * dialog offers no such button.
   */
  clearTried?(): void;
  /** The host's template resolver: a populated form's PDF from the source it names, the PDFs the host offers authors, and the ICC profiles it offers as output conditions. */
  templates?(): PdfTemplateResolver | undefined;
  /**
   * What the whole definition would weigh with `pdf` as its block, and the most a load accepts:
   * UTF-8 bytes of its JSON, as the load path (`src`, Open) counts them. An uploaded template is
   * stored inside the definition as base64, so the mode asks before it embeds one and refuses
   * the layout that would make the form unloadable. Absent: nothing is refused, as for a host
   * that does not load definitions back through a limit. A template from the host's own store
   * keeps its bytes out of the definition and is never asked about.
   */
  definitionBytes?(pdf: PdfConfiguration): DefinitionBudget | undefined;
  /** The form's title, for a derived layout's heading. Absent: the root's `configuration.title`. */
  title?(): string | undefined;
  /** The definition's `pdf` block to start from; none gets the layout derived from the form. */
  pdf?: PdfConfiguration | undefined;
  /**
   * Whether `pdf` came on its own (a host's `pdfConfiguration`) rather than with the form's load:
   * then an agreement the author gave the form's remote pictures before the mode was made does not
   * cover the layouts' pictures, as it does not when they are assigned to a mode already made.
   */
  pdfAssigned?: boolean | undefined;
  /** Which layout to put on the page first; absent, the default. */
  layoutId?: string | undefined;
  onChange?(detail: PdfBuilderModeChangeDetail): void;
  onSelect?(detail: PdfBuilderModeSelectDetail): void;
  onReady?(detail: PdfBuilderModeReadyDetail): void;
  /** A declared layout was unusable and left out, the executor could not load, an edit could not be kept. */
  onError?(message: string, cause?: unknown): void;
}

export interface NewPdfLayoutOptions {
  name: string;
  /** The layout the engine derives from the form, a blank page, or a copy of the layout on the page. */
  from: "form" | "blank" | "copy";
  /** Put the new layout on the page. Default `true`. */
  select?: boolean | undefined;
}

export interface PdfBuilderMode extends BuilderMode {
  /**
   * The layouts' block as a document the form's history rewrites when a language is made the
   * default (the layouts' default strings change with the map, in one undo step) and when the
   * Languages workspace applies (`BuilderController.setOutsideDocuments`). It lists every text
   * with its default and writes defaults; the translations are the definition's map, never the
   * layouts'.
   */
  localeDocument(): OutsideDocument;
  /**
   * Every layout's words for the Languages workspace: names, document titles, headings and
   * static text, attachment descriptions, signature reasons, template fill texts — each the
   * default string and the `pdf › <layoutId> › …` address its translations live at.
   */
  languageTexts(words?: BuilderTextOptions): TranslatableText[];
  /** The executor. Assigning one (or a loader) enables the controls that need it. */
  support: PdfBuilderModeSupportSource | undefined;
  /** The definition's `pdf` block as edited. Assigning replaces the layouts. */
  pdfConfiguration: PdfConfiguration;
  /** Every layout's path sources follow the form's moves of data (`BuilderChangeEvent.dataMoved`), in the edit's step of the history. */
  formDataMoved(moves: readonly ValuePathMove[]): void;
  /** Starts over on another form's layouts (the form itself changed underneath the mode). */
  reseed(seed: PdfModeSeed): void;
  readonly layouts: PdfLayoutDocument[];
  /** The layout on the page; assigning puts another one there. */
  layoutId: string | undefined;
  /** The layout on the page as it stands — as designed so far, unsaved inspector drafts aside. */
  readonly pdfLayout: PdfLayoutDocument | undefined;
  /**
   * The declared layouts the last seed — the first one included — left out as unusable, each as
   * "id: problems". The mode reports them through `onError` when it seeds; a definition read
   * back from here no longer has them, so a host's saved baseline should still count them.
   */
  readonly unusableLayouts: readonly string[];
  /** Whether the layout on the page is up: its designer built over it. */
  readonly ready: boolean;
  /** The designer over a custom layout on the page; `undefined` over a populated form. */
  readonly designer: PdfDesigner | undefined;
  /** The designer over a populated form on the page; `undefined` over a custom layout. */
  readonly templateDesigner: PdfTemplateDesigner | undefined;
  /** The kernel's reading of the populated form on the page, once it has one. */
  readonly templateInspection: PdfTemplateInfo | undefined;
  /** Puts the layout on the page; resolves once its designer is up. */
  selectLayout(id: string): Promise<void>;
  /**
   * Maps every unmapped field of the populated form on the page whose name matches a form
   * component's id or label; returns how many it mapped. The bar's button passes no options:
   * one undo step per field. `batch` (the browser-assistant tools) lands every
   * mapping as one step; `around` runs each write.
   */
  suggestMappings(options?: SuggestMappingsOptions): number;
  newLayout(options: NewPdfLayoutOptions): PdfLayoutDocument;
  addLayout(layout: PdfLayoutDocument, options?: { select?: boolean | undefined }): void;
  /** A populated form over `source`: the layout is added under a name (the file's, say) and put on the page. */
  addTemplateLayout(source: PdfTemplateSource, name: string): PdfTemplateLayout;
  replaceLayout(id: string, layout: PdfLayoutDocument): void;
  renameLayout(id: string, name: string): void;
  duplicateLayout(
    id: string,
    options?: DuplicatePdfLayoutOptions & { select?: boolean | undefined }
  ): PdfLayoutDocument;
  removeLayout(id: string): void;
  setDefaultLayout(id: string): void;
  /**
   * Moves the layout to `toIndex` among the others (clamped to the list): where its condition is
   * tried. The default is written down first when none is declared, so a move never
   * changes what prints when no condition holds; the page and its undo history stay.
   */
  moveLayout(id: string, toIndex: number): void;
  /** Opens the Add popover (what an overview's New does), under `anchor` when given; `options` as the shell's add passes them. */
  openAdd(anchor?: HTMLElement, options?: BuilderModeAddOptions): void;
  previewPdf(): Promise<void>;
  /**
   * `runtime` replaces the host's (Try it's); `byAnswers` renders no layout by name, so
   * the answers choose it or the declared default does.
   */
  renderPdf(options?: {
    layoutId?: string | undefined;
    runtime?: RenderableRuntime | undefined;
    byAnswers?: boolean | undefined;
  }): Promise<RenderFormPdfResult>;
  /** The answers the previews show changed (Back to editing after Try it): the layout on the page repaints with them. */
  valuesChanged(): void;
  /**
   * On a populated form: a form field for every template field nothing fills, each filled from
   * it — or from the form's own field of that name. Needs the `form` option. `around`
   * (the browser-assistant tools) runs the form's insert and the layout's write.
   */
  createFormFields(options?: CreateFormFieldsOptions): Promise<CreateFormFieldsResult>;
  /**
   * Renders the PDF and shows it in the preview dialog, as Preview PDF does, and says what it
   * rendered: the facts, never the file or a kernel message. `{ error, busy: true }` while
   * another preview renders. A preview the browser-assistant tools ask for
   * takes no focus while the person's focus is elsewhere.
   *
   * @internal
   */
  previewReport(options?: PdfPreviewReportOptions): Promise<PdfPreviewReport | { error: string; busy?: true }>;
  /**
   * Puts `next` in the catalog's place as the mode's own catalog actions do (a move, a default,
   * a layout added): designers follow it and keep their undo histories, the person's included,
   * where the `pdfConfiguration` setter would start every designer over. The exact inverse of
   * an assistant's catalog action; `subjectId` names the layout it concerns. No step
   * of the form's history, unless translations move with it (a layout taken away or brought
   * back): then one step holds the change and its wording.
   *
   * @internal
   */
  applyCatalogForAgent(next: PdfConfiguration, subjectId: string): void;
  /**
   * The layout on the page: its id, whether its designer is up, and for a populated form whose
   * PDF has been read, how many fields it has. No id when the form has no layout.
   *
   * @internal
   */
  openState(): PdfOpenState;
  /**
   * Waits up to `timeoutMs` for the layout on the page to be up, and for a populated form's PDF
   * to be read: `"ready"`, `"failed"` (the designer's chunk, the build or the read failed, or a
   * populated form's PDF has no executor to read it) or `"loading"` when the time ran out first,
   * or when the person put another layout on the page meanwhile (the caller asks again). Opens
   * it as the person's click on its tab does (a read that failed is tried again) unless a build
   * is already under way.
   *
   * @internal
   */
  whenOpenReady(timeoutMs: number): Promise<"ready" | "loading" | "failed">;
}

/** How {@link PdfBuilderMode.suggestMappings} writes. */
export interface SuggestMappingsOptions {
  /** Every mapping as one step on the layout's undo history; absent, one step per field. */
  batch?: boolean | undefined;
  /** Runs each write: the browser-assistant tools mark their own steps by it. Absent, the write runs as it is. */
  around?: ((step: () => void) => void) | undefined;
}

/** How {@link PdfBuilderMode.createFormFields} writes. */
export interface CreateFormFieldsOptions {
  /** Runs the form's insert and the layout's write, never anything across a wait. Absent, each runs as it is. */
  around?: ((step: () => void) => void) | undefined;
}

/** What "Create form fields" did. */
export interface CreateFormFieldsResult {
  /** The components inserted into the form, by id. */
  added: string[];
  /** The template fields it filled: from the new components and from the ones the form had. */
  mapped: number;
  /** How many of those it filled from a component the form already had. */
  matched: number;
  /** The template fields nothing was built for, and why. */
  skipped: Array<{ pdfField: string; reason: string }>;
  /** Why it did nothing, when it did nothing. */
  error?: string;
  /**
   * Which refusal `error` words, for a caller that must not read the words:
   * no populated form on the page or no form to add to (`no-form`), the form's or the layout's
   * unsaved edits (`form-unsaved`, `layout-unsaved`), a prompt the form held the insert for
   * (`holding`), or the insert refused (`refused`).
   */
  errorCode?: "no-form" | "form-unsaved" | "layout-unsaved" | "holding" | "refused";
}

/** Where {@link PdfBuilderMode.previewReport} renders from, and where its dialog goes. */
export interface PdfPreviewReportOptions {
  /** The layout to print; absent, the answers choose, as a download that names none. */
  layoutId?: string | undefined;
  /** The answers to print with (Try it's, or the host's sample ones); absent, the mode's own runtime. */
  runtime?: RenderableRuntime | undefined;
  /** Where the dialog goes while the mode is not on the page: the shell's shadow root. Absent, the root the mode was last given. */
  root?: ShadowRoot | undefined;
}

/** What a preview rendered: what the dialog says about it, without the file or any kernel text. */
export interface PdfPreviewReport {
  layoutId: string;
  /** How the layout was chosen. */
  layoutChoice: RenderFormPdfResult["layoutChoice"];
  layoutKind: RenderFormPdfResult["layoutKind"];
  pageCount: number;
  /** The render's warnings by code (and component), never their message. */
  warnings: Array<{ code: string; componentId?: string }>;
  /** A populated form's fields: how many the answers filled, how many stayed empty. */
  fields?: { filled: number; empty: number };
}

/** The layout on the page, as {@link PdfBuilderMode.openState} reports it. */
export interface PdfOpenState {
  id?: string;
  /** Its designer is up. */
  ready: boolean;
  /** A populated form whose PDF has been read: how many fields the PDF has. */
  template?: { fields: number };
}
