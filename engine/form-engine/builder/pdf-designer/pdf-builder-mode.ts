/**
 * The PDF designer as a mode of `<datum-builder>`: the form's PDF
 * layouts, one tab each on the builder's bar, edited with the builder's own palette, canvas
 * and inspector — each layout over a controller of its own, so undo, drafts and selection
 * survive a move between tabs. A custom layout is designed on the page sheet; a populated-form
 * layout (an existing PDF filled from the answers) shows the PDF's pages on the canvas, its
 * fields and the areas drawn on them as the layout's tree: a box selected on a page is edited
 * in the inspector, landed by Save, undone like any other edit, and the layout in the catalog
 * follows every commit. The bar's `+` adds a layout (a custom one, or a populated form over a
 * PDF loaded or picked); the active tab's menu renames, copies, moves, defaults and removes.
 *
 * A form may have no layout at all: nothing is derived into the definition for the
 * author, the last layout can be removed, and the canvas shows an empty state in the sheet's
 * place. A host asked for such a form's PDF prints the layout the engine derives from the form,
 * which is what Preview shows here too.
 *
 * A layout may carry a condition: a download that names no layout prints the first,
 * in list order, whose `when` holds on the answers, else the default. It is edited on the
 * layout root's Rules tab ("Print this layout when", `layout-conditions.ts`), whose opening
 * line says where the layout stands in the order; Move up / Move down set the order; the
 * dropdown marks a conditional layout with a Conditional badge; the Form panel on the form's
 * own tab says the order in words (read-only: the default is set from the documents menu);
 * a form component renamed on the Form tab is followed into every layout's condition, an
 * unsaved one on the Rules tab included. Findings are advisory notes and never hold a Save.
 *
 * The mode holds the catalog (`PdfModeModel`) and reports every change through its options'
 * callbacks; an element wraps it in DOM events. The PDF executor — the kernel that renders
 * previews and inspects PDFs — is `support`, given up front or as a loader run on first use;
 * until it is there, a populated form waits for its fields.
 *
 * This file is the thin shell on the page: the catalog, the bar, the conditions and the words.
 * The designers over a layout, the page viewer, the Preview dialog and the Add popover are a
 * chunk of their own (`pdf-designer-chunk.ts`, loaded by `pdf-designer-loader.ts`) that the first
 * layout to open, Preview PDF or Add asks for, as the Journeys designer's is. Whatever must answer
 * at once — history, a language removed, Save, the catalog's own edits — stays here and never waits for it.
 *
 * Beside it, in this chunk: the contract (`pdf-builder-mode-types.ts`), the executor and its
 * readings of PDFs (`pdf-mode-executor.ts`), the Preview dialog (`pdf-mode-preview.ts`), a form
 * rename followed into the layouts (`pdf-rename-follow.ts`), one layout's editing state and a
 * populated form's canvas surface (`pdf-layout-entry.ts`), and Suggest mappings and Create form
 * fields (`pdf-template-fill.ts`).
 */
import { asRecord } from "../../core/util/values.js";
import {
  addressKey,
  copyTranslations,
  listTranslations,
  moveTranslations,
  pruneTranslations,
  readTranslation,
  writeTranslationEntry,
  type FormTranslations,
  type TextSources,
  type TranslationPrefix
} from "../../core/localization/translations.js";
import {
  carryChange,
  carryMembership,
  sameData,
  type OutsideDocument
} from "../../core/localization/locale-documents.js";
import type { BuilderCommand } from "../history/command-history.js";
import type { ValuePathMove } from "../formula/rename.js";
import type { BuilderTextKey, BuilderTextOptions } from "../logic/builder-texts.js";
import { builderPlural, builderText } from "./pdf-mode-texts-en.js";
import { layoutTextChanges, pdfLayoutTexts, pdfOutsideTexts, setPdfLayoutDefaults } from "./pdf-layout-texts.js";
import {
  readPdfLayoutCondition,
  type PdfConfiguration,
  type PdfLayoutDocument,
  type PdfTemplateLayout,
  type PdfTemplateSource
} from "../../core/schema/pdf-layout.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { RenderableRuntime } from "../../render/core/runtime-render-bridge.js";
import { escapeHtml } from "../../render/core/escape-html.js";
import type { PdfTemplateInfo } from "../../render/pdf/pdf-abi.js";
import type { PdfProfileOption, PdfTemplateOption } from "../../render/pdf/pdf-provider.js";
import { renderFormPdf, type RenderFormPdfResult } from "../../render/pdf/pdf-service.js";
import {
  BuilderController,
  type BuilderChangeReason,
  type BuilderNote,
  type TranslatableText
} from "../controller/builder-controller.js";
import { collectIds } from "../controller/controller-tree-shape.js";
import type {
  BuilderDocument,
  BuilderDocuments,
  BuilderFormSettingReadOnlyRow,
  BuilderFormSettings,
  BuilderModeAddOptions,
  BuilderModeContext,
  BuilderModeHistory,
  BuilderModeRules
} from "../web-component/shell/builder-modes.js";
import { appliedStep, formStepsOnPage } from "../history/form-steps-on-page.js";
import {
  addPdfLayout,
  duplicatePdfLayout,
  movePdfLayout,
  newGeneratedPdfLayout,
  pdfLayoutIdFromName,
  pdfLayoutLabel,
  pdfLayoutsOf,
  removePdfLayout,
  replacePdfLayout,
  setDefaultPdfLayout,
  uniquePdfLayoutId,
  type DuplicatePdfLayoutOptions
} from "./layout-catalog.js";
import {
  pdfConditionFieldOptions,
  pdfConditionFormulaFields,
  pdfLayoutConditionFindings,
  pdfLayoutOrderInWords,
  pdfLayoutRuleDescriptors,
  pdfLayoutRulesNote,
  withPdfLayoutCondition,
  type PdfLayoutConditionContext
} from "./layout-conditions.js";
import type { FormulaFunctionsSource } from "../web-component/builder-panels.js";
import type { PdfDesigner } from "./pdf-designer.js";
import { loadPdfDesigner, type PdfDesignerModule } from "./pdf-designer-loader.js";
import type { AddPopover } from "./pdf-designer-panels.js";
import { holdRemotePdfImages } from "../web-component/shared/remote-images.js";
import { isRemoteContentConfirmed } from "../remote-content.js";
import { embeddedTemplateProblem, sameTemplate, templateProvenance } from "./pdf-template-source.js";
import { PdfModeModel, type PdfModeSeed } from "./pdf-mode-model.js";
import type { PdfTemplateDesigner } from "./pdf-template-designer.js";
import { hold, whileHeld } from "../held.js";
import { Listeners } from "../listeners.js";
import { PRUNED_KEPT, PrunedTranslations, underPrefix } from "../pruned-translations.js";
import { PdfModeExecutor } from "./pdf-mode-executor.js";
import { PDF_BUILDER_MODE_STYLES, PdfModePreview, paperName, runtimeWithLayouts } from "./pdf-mode-preview.js";
import { LayoutRenameFollow } from "./pdf-rename-follow.js";
import {
  ensureTemplateSurface,
  inspectionSummary,
  refreshReported,
  setStatus,
  syncTemplateViewer,
  type LayoutEntry
} from "./pdf-layout-entry.js";
import { createFormFields, suggestMappings, type TemplateFillHost } from "./pdf-template-fill.js";
import type {
  PdfBuilderModeSupportSource,
  PdfBuilderModeChangeDetail,
  PdfBuilderModeOptions,
  NewPdfLayoutOptions,
  PdfBuilderMode,
  SuggestMappingsOptions,
  CreateFormFieldsOptions,
  CreateFormFieldsResult,
  PdfPreviewReportOptions,
  PdfPreviewReport,
  PdfOpenState
} from "./pdf-builder-mode-types.js";

export type {
  PdfBuilderModeSupport,
  PdfBuilderModeSupportSource,
  PdfBuilderModeChangeDetail,
  PdfBuilderModeSelectDetail,
  PdfBuilderModeReadyDetail,
  PdfBuilderModeOptions,
  NewPdfLayoutOptions,
  PdfBuilderMode,
  SuggestMappingsOptions,
  CreateFormFieldsOptions,
  CreateFormFieldsResult,
  PdfPreviewReportOptions,
  PdfPreviewReport,
  PdfOpenState
} from "./pdf-builder-mode-types.js";

export { PDF_BUILDER_MODE_STYLES } from "./pdf-mode-preview.js";

export const PDF_BUILDER_MODE = "pdf";

function readTitle(root: ComponentNode): string | undefined {
  const title = (root.configuration as { title?: unknown } | undefined)?.title;
  return typeof title === "string" ? title : undefined;
}

function nameText(name: string | undefined): string {
  return name ?? "";
}

const esc = escapeHtml;

class PdfBuilderModeImpl implements PdfBuilderMode {
  public readonly id = PDF_BUILDER_MODE;
  public readonly label = "PDF";
  public readonly barActions: HTMLElement[];
  public readonly overlays: HTMLElement[];
  public readonly styles = PDF_BUILDER_MODE_STYLES;
  /**
   * A Rules tab on the layout's root only: its condition, stored as the root's `when`.
   * No other node has one: nothing reads a layout node's `rules`; a section, box or
   * table follows its hidden fields through `skipWhenEmpty`. A layout's root is a document, not
   * a form, so the strip's settings panel says so. Kept as one object: the inspector
   * drops its rule edits in progress when it changes.
   */
  public readonly inspector: { rules: BuilderModeRules; settingsLabel: string };
  public readonly documents: BuilderDocuments;
  /** The Form panel's PDF group on the form's own tab: the order in words, read-only. */
  public readonly formSettings: BuilderFormSettings;

  public textWords: (() => BuilderTextOptions) | undefined;

  private readonly options: PdfBuilderModeOptions;
  private readonly model: PdfModeModel;
  private context: BuilderModeContext | undefined;
  /** Whether the mode is the page's: the sheet's field previews only refresh then. */
  private active = false;
  /** Set once the mode is disposed (the host removed it): work that was waiting lands nothing. */
  private disposed = false;
  private readonly entries = new Map<string, LayoutEntry>();
  /** The PDF executor and what it has read of the populated forms' PDFs. */
  private readonly executor = new PdfModeExecutor({
    syncControls: () => this.syncControls(),
    onError: (message, cause) => this.options.onError?.(message, cause),
    templates: () => this.options.templates?.()
  });
  /** The Preview dialog the bar, Try it and the browser-assistant tools share. */
  private readonly preview: PdfModePreview;
  /** The form's renames and moves of data, followed into the layouts. */
  private readonly renames: LayoutRenameFollow;
  /**
   * Translations pruned with a layout, node, mapping or area, by the prefix they lived under,
   * kept until the edit is taken back: the designer's Undo and an agent's catalog
   * undo bring the thing back, and its wording with it, because the map is the form's and its
   * history is not the layout's. Another definition empties it.
   */
  private readonly pruned = new PrunedTranslations(PRUNED_KEPT);
  /** What the panels point at while the form has no layout: an empty tree, no palette. */
  private readonly idleController = new BuilderController({ componentTypes: [] });
  private readonly historyListeners = new Listeners();
  /**
   * The form's mutations, heard from the first activation until the mode is disposed: a held
   * step undone or redone while the PDF workspace is not up (the Form workspace's Undo) is held
   * again with the marks as they stand then, so Redo reaches it back on the page. Only a step
   * made while a layout is on the page is held as new (`formSteps.heard`).
   */
  private formMutationOff: (() => void) | undefined;
  /** The form controller {@link formMutationOff} hears. */
  private heardForm: BuilderController | undefined;
  /** The form's steps made while a layout is on the page, reached from there ({@link formStepsOnPage}). */
  private readonly formSteps = formStepsOnPage(
    () => this.options.form?.(),
    this.entries,
    this.historyListeners,
    () => this.model.configuration,
    (before, after) => this.blockCommand(before, after),
    () => this.active
  );
  /** The canvas's surface while the form has no layout, built on first need. */
  private emptyEl: HTMLElement | undefined;
  /** What the empty state was last drawn as, so a repaint with the same words leaves it be. */
  private emptyHtml = "";
  /** Set when the designer's chunk failed to load and the layout on the page needs it; cleared by the next try (Retry). */
  private chunkFailure: unknown;
  private failedEl: HTMLElement | undefined;
  private readonly listeners = new Listeners();
  private readonly settingsListeners = new Listeners();
  /** What the conditions, the order and the default were when the Form panel's group was last told (see {@link conditionsSignature}). */
  private settingsSignature = "";
  private formulaFunctionsValue: FormulaFunctionsSource | undefined;
  /**
   * The form's load whose agreement to load remote pictures covers the layouts too (the form
   * controller's `remoteLoadToken`), and whether the author had agreed to it already when the
   * layouts came. Layouts seeded with a load are part of it, so its agreement covers them
   * whenever it is given; layouts assigned on their own (`pdfConfiguration`) only by one given
   * after they came, as the author agreed to what was there then. Unset until the mode meets a
   * form controller.
   */
  private layoutsLoad: { token: string; agreedBefore: boolean } | undefined;
  /**
   * Set while the mode pushes an edit into an open tree itself — a layout's new name, a form
   * rename followed into its condition — so the controller's own change is not reported twice.
   */
  private syncingName = false;

  private readonly suggestButtonEl: HTMLButtonElement;
  private readonly createFieldsButtonEl: HTMLButtonElement;
  private readonly previewButtonEl: HTMLButtonElement;
  private readonly addEl: HTMLElement;
  private addPopover: AddPopover | undefined;
  /** The designer's chunk once it is in: whatever holds a designer or an open layout's viewer was made by it. */
  private chunk: PdfDesignerModule | undefined;
  /** How the add flow on the page was started, until it ends. */
  private addOptions: BuilderModeAddOptions | undefined;

  constructor(options: PdfBuilderModeOptions) {
    if (typeof document === "undefined") {
      throw new Error("createPdfBuilderMode needs a DOM");
    }
    this.options = options;
    this.textWords = options.textWords;
    this.model = new PdfModeModel(this.seed(), options.layoutId);
    this.pairLayouts(options.pdfAssigned === true);
    // The first seed is told like every later one: a definition saved from here drops them.
    this.reportUnusable();
    this.renames = new LayoutRenameFollow({
      model: this.model,
      entries: this.entries,
      options,
      chunk: () => this.chunk,
      formIds: () => this.formIds(),
      syncControls: () => this.syncControls(),
      blockCommand: (before, after) => this.blockCommand(before, after),
      words: () => this.words(),
      quietly: (run) => this.quietly(run)
    });

    const suggest = document.createElement("button");
    suggest.type = "button";
    suggest.setAttribute("data-suggest-mappings", "");
    suggest.hidden = true;
    suggest.addEventListener("click", () => this.suggestMappings());
    const create = document.createElement("button");
    create.type = "button";
    create.setAttribute("data-create-form-fields", "");
    create.hidden = true;
    create.addEventListener("click", () => void this.createFormFields());
    const preview = document.createElement("button");
    preview.type = "button";
    // The primary action: the canvas toolbar draws it as an accent pill beside Try it.
    preview.setAttribute("data-builder-primary", "");
    preview.setAttribute("data-preview-pdf", "");
    preview.addEventListener("click", () => void this.previewPdf());
    this.suggestButtonEl = suggest;
    this.createFieldsButtonEl = create;
    this.previewButtonEl = preview;
    this.barActions = [suggest, create, preview];

    this.preview = new PdfModePreview({
      modeId: this.id,
      model: this.model,
      syncControls: () => this.syncControls(),
      ensureChunk: () => this.ensureChunk(),
      renderPdf: (request) => this.renderPdf(request),
      currentLayout: () => this.currentLayout(),
      layoutName: (layout) => this.layoutName(layout),
      words: () => this.words(),
      root: () => this.context?.root,
      chunkFailed: (error, message) => {
        this.chunkFailure = error ?? new Error(message);
        this.options.onError?.(this.text("shell.load.failed.layouts"), error);
        if (this.active) {
          this.applyView();
        }
      },
      previewButton: preview
    });
    const addEl = document.createElement("div");
    addEl.setAttribute("data-add-popover", "");
    // Hidden until the popover is drawn into it (the chunk's): an empty element takes no room meanwhile.
    addEl.hidden = true;
    this.addEl = addEl;
    this.overlays = [this.preview.element, addEl];

    this.documents = {
      // The shell's words for a document here: "Add a layout", "Layout options".
      noun: "layout",
      list: () => this.documentList(),
      selectedId: () => this.model.selected()?.id,
      select: (id) => this.selectLayout(id),
      subscribe: (listener) => this.listeners.add(listener),
      add: (anchor, _kind, options) => this.openAdd(anchor, options),
      rename: (id, name) => this.guard("The layout could not be renamed", () => this.renameLayout(id, name)),
      duplicate: (id) =>
        this.guard("The layout could not be copied", () => void this.duplicateLayout(id, { select: true })),
      // The last one too: a form need not have a layout.
      remove: (id) => this.guard("The layout could not be removed", () => this.removeLayout(id)),
      setDefault: (id) => this.guard("The layout could not be made the default", () => this.setDefaultLayout(id)),
      // One place up or down: where the layout's condition is tried.
      move: (id, offset) => {
        const at = this.model.layouts.findIndex((layout) => layout.id === id);
        if (at < 0) {
          return;
        }
        this.guard("The layout could not be moved", () => this.moveLayout(id, at + offset));
      }
    };

    const settingsLabel = (): string => this.text("pdf.settings.label");
    this.inspector = {
      rules: {
        descriptors: (nodeType) => pdfLayoutRuleDescriptors(nodeType, this.words()),
        fieldOptions: () => pdfConditionFieldOptions(this.conditionContext()),
        formulaFields: () => pdfConditionFormulaFields(this.conditionContext()),
        // Asked on every paint: where the layout on the page stands follows a move, a new default
        // and the other layouts' conditions, which reach its controller as a repaint only.
        note: () => pdfLayoutRulesNote(this.conditionContext(), this.liveConfiguration(), this.model.selected()?.id)
      },
      // Read on every paint: the strip's settings panel follows the builder's language.
      get settingsLabel(): string {
        return settingsLabel();
      }
    };

    this.formSettings = {
      title: "PDF",
      // Nothing is chosen here: the default is set from the documents menu, and a
      // drafted row would let a pending Form-panel draft override it.
      rows: () => [],
      readOnlyRows: () => this.orderRows(),
      subscribe: (listener) => this.settingsListeners.add(listener)
    };

    // Last, once the controls exist to reflect it.
    this.support = options.support;
  }

  // --- the mode contract --------------------------------------------------

  public get controller(): BuilderController {
    const selected = this.model.selected();
    return selected ? this.entryFor(selected.id).controller : this.idleController;
  }

  /** The form's steps made while a layout is on the page, while one is live ({@link formSteps}); else none, and the layout's own Undo. */
  public history(): BuilderModeHistory | undefined {
    return this.formSteps.after(undefined);
  }

  public subscribeHistory(listener: () => void): () => void {
    return this.historyListeners.add(listener);
  }

  public async activate(context: BuilderModeContext): Promise<void> {
    this.context = context;
    this.active = true;
    // A form step made from a panel over the page (a test removed); the mode's follow-ups go with its edits, and a catalog action marks itself (`formSteps.stepped`).
    const form = this.options.form?.();
    if (form !== this.heardForm) {
      this.formMutationOff?.();
      this.heardForm = form;
      // A host's stand-in for the form may hear nothing.
      this.formMutationOff = (form as Partial<BuilderController> | undefined)?.on?.("mutation", (event) =>
        this.formSteps.heard(event)
      );
    }
    await this.ensureFresh();
    // As the Journeys mode: a designer that cannot load refuses the activation, the shell says so and stays where it was.
    if (this.chunkFailure !== undefined && this.model.selected() && !this.chunk) {
      throw this.chunkFailure;
    }
    this.applyView();
  }

  public deactivate(): void {
    this.active = false;
    // The form is still heard (`formMutationOff`): a held step it undoes or redoes meanwhile stays held.
    // The designers, their history and drafts stay for the round trip back.
    this.addPopover?.close();
  }

  public dispose(): void {
    this.disposed = true;
    this.formMutationOff?.();
    this.formMutationOff = undefined;
    this.heardForm = undefined;
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry);
    }
    this.entries.clear();
    this.preview.close();
    this.addPopover?.close();
    // An add flow still waiting for the chunk ends with nothing made: the shell takes its overlays down.
    this.endAdd(undefined);
    this.context = undefined;
    this.active = false;
    // Mounted into the shell's root by a Preview PDF from another workspace: taken away with the mode.
    this.preview.detach();
  }

  // --- executor -------------------------------------------------------------

  public get support(): PdfBuilderModeSupportSource | undefined {
    return this.executor.source;
  }

  public set support(value: PdfBuilderModeSupportSource | undefined) {
    this.executor.assign(value);
    this.syncControls();
    // A populated form waiting for its fields reads them now that there is something to read them with.
    if (this.context && this.executor.canExecute() && this.model.selected()?.kind === "template") {
      void this.ensureFresh().then(() => this.applyView());
    }
  }

  // --- the catalog ------------------------------------------------------------

  public get pdfConfiguration(): PdfConfiguration {
    return this.model.configuration;
  }

  public set pdfConfiguration(value: PdfConfiguration) {
    this.reseed({ ...this.seed(), pdf: value });
    this.pairLayouts(true);
  }

  /** The mode's part of Try it: the PDF card's label, and Preview PDF with the tried runtime in the mode's own dialog from any workspace. */
  public readonly tryIt = {
    pdf: {
      label: (): string => {
        const layout = this.currentLayout();
        if (!layout) {
          return this.text("pdf.tryIt.derived");
        }
        const paper = layout.kind === "generated" ? paperName(layout, this.words()) : undefined;
        return paper ? `${this.layoutName(layout)} · ${paper}` : this.layoutName(layout);
      },
      // In the PDF workspace the open layout is previewed; from another, the answers choose.
      preview: async (
        runtime: RenderableRuntime,
        context?: { workspace: string; root?: ShadowRoot }
      ): Promise<void> => {
        await this.preview.open("try", {
          runtime,
          byAnswers: context !== undefined && context.workspace !== "pdf",
          root: context?.root
        });
      }
    }
  };

  /** The answers the sheet's field previews show changed: refresh them. */
  public valuesChanged(): void {
    if (this.context && this.active) {
      void this.ensureFresh().then(() => this.applyView());
    }
  }

  /** The plugin formula functions the host wired: the layouts' field previews work them out. */
  public get formulaFunctions(): FormulaFunctionsSource | undefined {
    return this.formulaFunctionsValue;
  }

  public set formulaFunctions(value: FormulaFunctionsSource | undefined) {
    if (value === this.formulaFunctionsValue) {
      return;
    }
    this.formulaFunctionsValue = value;
    for (const entry of this.entries.values()) {
      const designer = entry.designer;
      if (designer) {
        void designer.setFormulaFunctions(value).then(() => {
          if (entry.designer === designer) {
            entry.controller.repaintPreview();
          }
        });
      }
    }
  }

  public reseed(seed: PdfModeSeed): void {
    this.model.reseed(seed);
    this.pairLayouts(false);
    this.pruned.clear();
    this.reportUnusable();
    // Another form's layouts: every designer starts over.
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry);
    }
    this.entries.clear();
    this.syncControls();
    if (this.context) {
      void this.ensureFresh().then(() => this.applyView());
    }
  }

  public get layouts(): PdfLayoutDocument[] {
    return this.model.layouts;
  }

  public get unusableLayouts(): readonly string[] {
    return this.model.unusable;
  }

  /** Tells the host which declared layouts the last seed left out, and why. */
  private reportUnusable(): void {
    const unusable = this.model.unusable;
    if (unusable.length > 0) {
      this.options.onError?.(
        builderPlural("pdf.unusable", unusable.length, { list: unusable.join(" | ") }, this.words())
      );
    }
  }

  public get layoutId(): string | undefined {
    return this.model.selected()?.id;
  }

  /**
   * The host's pick of the layout on the page; `undefined` takes the default. Nobody waits on a
   * setter, so a layout whose designer cannot be built is reported through `onError` here, where
   * the shell's own opening reports it as a `builder-mode-error`.
   */
  public set layoutId(value: string | undefined) {
    let opened: Promise<void>;
    if (value === undefined) {
      this.model.layoutId = undefined;
      this.syncControls();
      opened = this.ensureFresh().then(() => this.applyView());
    } else {
      opened = this.selectLayout(value);
    }
    opened.catch((error: unknown) => {
      this.options.onError?.("The layout could not be opened", error);
    });
  }

  public get pdfLayout(): PdfLayoutDocument | undefined {
    return this.currentLayout();
  }

  public get ready(): boolean {
    const selected = this.model.selected();
    const entry = selected ? this.entries.get(selected.id) : undefined;
    if (!selected || !entry?.built || entry.kind !== selected.kind) {
      return false;
    }
    return selected.kind === "template" ? entry.template !== undefined : entry.designer?.layout.id === selected.id;
  }

  public get designer(): PdfDesigner | undefined {
    const selected = this.model.selected();
    return selected ? this.entries.get(selected.id)?.designer : undefined;
  }

  public get templateDesigner(): PdfTemplateDesigner | undefined {
    const selected = this.model.selected();
    return selected ? this.entries.get(selected.id)?.template : undefined;
  }

  public get templateInspection(): PdfTemplateInfo | undefined {
    return this.templateDesigner?.inspection;
  }

  /** Puts the layout on the page; resolves once its designer is up (or was already). */
  public selectLayout(id: string): Promise<void> {
    const layout = this.model.require(id);
    if (this.model.selected()?.id === id) {
      return this.ensureFresh().then(() => this.applyView());
    }
    this.model.layoutId = id;
    this.syncControls();
    this.options.onSelect?.({ layoutId: id, layout });
    return this.ensureFresh().then(() => this.applyView());
  }

  /** Runs a catalog action the shell asked for; a refusal is reported, not thrown into the shell. */
  private guard(message: string, run: () => void): void {
    try {
      run();
    } catch (error) {
      this.options.onError?.(message, error);
    }
  }

  /** One step of the form's history, as every catalog action is. */
  public addLayout(layout: PdfLayoutDocument, options: { select?: boolean | undefined } = {}): void {
    const next = addPdfLayout(this.model.configuration, layout);
    this.refuseHeavyTemplate(next, layout);
    this.forgetHeld(layout.id);
    this.formSteps.stepped(() =>
      this.applyConfiguration(next, layout, "layouts", options.select ? layout.id : undefined)
    );
  }

  public newLayout(options: NewPdfLayoutOptions): PdfLayoutDocument {
    const name = options.name.trim();
    if (name === "") {
      throw new Error("A layout needs a name");
    }
    const id = uniquePdfLayoutId(
      pdfLayoutIdFromName(name),
      this.model.layouts.map((layout) => layout.id)
    );
    const select = options.select !== false;
    if (options.from === "copy") {
      const from = this.model.selected();
      if (!from) {
        throw new Error("There is no layout to copy");
      }
      return this.duplicateLayout(from.id, { id, name, select });
    }
    const layout = newGeneratedPdfLayout({
      id,
      name,
      formRoot: this.options.formRoot(),
      from: options.from,
      title: this.title()
    });
    this.addLayout(layout, { select });
    return layout;
  }

  public addTemplateLayout(source: PdfTemplateSource, name: string): PdfTemplateLayout {
    const layout = this.templateLayoutFor(source, name);
    const next = addPdfLayout(this.model.configuration, layout);
    this.refuseHeavyTemplate(next, layout);
    this.forgetHeld(layout.id);
    // The layout carries its template (the bytes, or the host's reference), so the step's Redo
    // brings back a layout whose designer reads the same PDF again.
    this.formSteps.stepped(() => this.applyConfiguration(next, layout, "template", layout.id));
    return layout;
  }

  /** The layout a populated form over `source` would be, under the name typed (a blank one takes "Paper form"). */
  private templateLayoutFor(source: PdfTemplateSource, name: string): PdfTemplateLayout {
    const typed = name.trim() || this.text("pdf.newName.paper");
    const id = uniquePdfLayoutId(
      pdfLayoutIdFromName(typed),
      this.model.layouts.map((layout) => layout.id)
    );
    return { id, kind: "template", name: typed, template: source, fields: [] };
  }

  /**
   * Why an uploaded template would make the form unloadable, in the builder's words: the
   * definition carries its bytes as base64, and a form past the load limit saves and never
   * opens again. `replacing` names the layout the new one takes the place of, whose own
   * template is not counted again. `undefined` when it fits, or when the template is the host's
   * (its bytes stay out of the definition).
   */
  private heavyTemplateProblem(
    next: PdfConfiguration,
    layout: PdfLayoutDocument,
    replacing?: string
  ): string | undefined {
    if (layout.kind !== "template" || layout.template.storage !== "base64") {
      return undefined;
    }
    const before =
      replacing === undefined ? undefined : this.model.layouts.find((candidate) => candidate.id === replacing);
    if (before?.kind === "template" && sameTemplate(before.template, layout.template)) {
      return undefined;
    }
    return embeddedTemplateProblem(
      layout.template,
      layout.template.name,
      this.options.definitionBytes?.(next),
      this.words()
    );
  }

  /** Throws the reason (see {@link heavyTemplateProblem}) before anything about the form changes. */
  private refuseHeavyTemplate(next: PdfConfiguration, layout: PdfLayoutDocument, replacing?: string): void {
    const problem = this.heavyTemplateProblem(next, layout, replacing);
    if (problem !== undefined) {
      throw new Error(problem);
    }
  }

  public replaceLayout(id: string, layout: PdfLayoutDocument): void {
    this.model.require(id);
    const onPage = this.model.selected()?.id === id;
    const next = replacePdfLayout(this.model.configuration, id, layout);
    this.refuseHeavyTemplate(next, layout, id);
    const apply = (): void =>
      this.applyConfiguration(next, layout, "layouts", onPage && layout.id !== id ? layout.id : undefined);
    // Under the same id it is no step: a new name alone is `renameLayout`'s, any other change
    // starts its designer over. Under another id it is one step of the form's history, and the
    // layout's translations go with it.
    if (layout.id === id) {
      apply();
      return;
    }
    this.forgetHeld(layout.id);
    this.formSteps.stepped(() => {
      apply();
      this.options
        .form?.()
        ?.rewriteTranslations(
          (map) => moveTranslations(map, { kind: "pdf", owner: id }, { kind: "pdf", owner: layout.id }),
          undefined,
          [{ kind: "pdf", from: id, to: layout.id }]
        );
    });
  }

  /** The layout under another name: an empty name is no name, and an unchanged one keeps its translations. */
  public renameLayout(id: string, name: string): void {
    const layout = this.model.require(id);
    const typed = name.trim();
    const next: PdfLayoutDocument = { ...layout };
    if (typed === "") {
      delete (next as { name?: string }).name;
    } else if (typed !== nameText(layout.name)) {
      next.name = typed;
    } else {
      return;
    }
    // One step of the form's history, built designer or not (rule 13): its tree takes the name unrecorded (`pushName`).
    this.formSteps.stepped(() => this.replaceLayout(id, next));
  }

  /**
   * The layouts' default texts as a document the form's history can rewrite: Make
   * default promotes a translation to be the default and the layouts must hold the new string in
   * the same undo step as the map; the Languages workspace's Apply of a default does the same.
   * The translations themselves are the definition's map and never read from the layouts.
   */
  public localeDocument(): OutsideDocument {
    return {
      id: "pdf",
      read: () => this.model.configuration,
      write: (value) => this.rewriteDefaults(value as PdfConfiguration),
      texts: () => pdfOutsideTexts(this.model.configuration),
      setDefaults: (value, edits) => setPdfLayoutDefaults(value as PdfConfiguration, edits)
    };
  }

  public languageTexts(words?: BuilderTextOptions): TranslatableText[] {
    return pdfLayoutTexts(this.model.configuration, this.locale(), this.textSources(), words ?? this.words());
  }

  /** The catalog replaced by `next` with only its default texts changed; the layout that changed is the change's subject. */
  private rewriteDefaults(next: PdfConfiguration): void {
    const after = pdfLayoutsOf(next);
    const changed = pdfLayoutsOf(this.model.configuration).findIndex(
      (layout, index) => JSON.stringify(layout) !== JSON.stringify(after[index])
    );
    const layout = after[Math.max(0, changed)];
    if (!layout) {
      return;
    }
    this.applyConfiguration(next, layout, "layouts");
  }

  public removeLayout(id: string): void {
    const removed = this.model.require(id);
    const next = removePdfLayout(this.model.configuration, id);
    // One step of the form's history whether or not a translation moved: Undo brings the layout
    // back on a form without translations too. Its addresses are pruned from every language
    // in that step: one Undo brings the layout and its wording back.
    this.formSteps.stepped(() => {
      const entry = this.entries.get(id);
      if (entry) {
        this.disposeEntry(entry);
        this.entries.delete(id);
      }
      this.applyConfiguration(
        next,
        removed,
        "layouts",
        this.model.selected()?.id === id ? pdfLayoutsOf(next)[0]?.id : undefined
      );
      this.options.form?.()?.rewriteTranslations((map) => this.pruneHeld(map, { kind: "pdf", owner: id }));
    });
  }

  public duplicateLayout(
    id: string,
    options: DuplicatePdfLayoutOptions & { select?: boolean | undefined } = {}
  ): PdfLayoutDocument {
    const { select, ...rest } = options;
    // The copy is of the layout as it stands on the page, unsaved drafts aside.
    const configuration =
      this.model.selected()?.id === id && this.currentLayout()
        ? replacePdfLayout(this.model.configuration, id, this.currentLayout()!)
        : this.model.configuration;
    const copied = duplicatePdfLayout(configuration, id, { text: this.words(), ...rest });
    // A copy of an uploaded template embeds its bytes a second time.
    this.refuseHeavyTemplate(copied.configuration, copied.layout);
    this.forgetHeld(copied.layout.id);
    // The copy carries the original's translations under its own id; a copy that
    // an agent's undo took away and now returns has its own held ones instead (`applyCatalogForAgent`).
    // The copy and its wording are one step of the form's history.
    this.formSteps.stepped(() => {
      this.applyConfiguration(copied.configuration, copied.layout, "layouts", select ? copied.layout.id : undefined);
      this.options.form?.()?.rewriteTranslations((map) => copyTranslations(map, "pdf", id, copied.layout.id));
    });
    return copied.layout;
  }

  /** One step of the form's history; Undo puts back the default as it was declared, none included. */
  public setDefaultLayout(id: string): void {
    this.formSteps.stepped(() =>
      this.applyConfiguration(setDefaultPdfLayout(this.model.configuration, id), this.model.require(id), "layouts")
    );
  }

  public moveLayout(id: string, toIndex: number): void {
    const layout = this.model.require(id);
    if (!Number.isFinite(toIndex)) {
      throw new Error("A PDF layout's new place must be a number");
    }
    const layouts = this.model.layouts;
    const place = Math.max(0, Math.min(layouts.length - 1, Math.trunc(toIndex)));
    if (layouts[place]?.id === id) {
      // Already there: nothing moves, and nothing is written down for it.
      return;
    }
    // The same layouts under the same page: no designer is rebuilt, so the one on the page
    // keeps its history, drafts and selection. One step of the form's history.
    this.formSteps.stepped(() =>
      this.applyConfiguration(movePdfLayout(this.model.configuration, id, place), layout, "layouts")
    );
  }

  public applyCatalogForAgent(next: PdfConfiguration, subjectId: string): void {
    // The layout the change concerns: as `next` holds it, or as it stood when `next` takes it away.
    const layout =
      pdfLayoutsOf(next).find((candidate) => candidate.id === subjectId) ??
      this.model.layouts.find((candidate) => candidate.id === subjectId);
    if (!layout) {
      throw new Error(`There is no PDF layout "${subjectId}"`);
    }
    // The catalog's own path (followCatalog and all): the page stays where it is, and no designer
    // over a layout the change leaves alone is rebuilt, so the undo histories stay.
    const blockBefore = this.model.configuration;
    const before = this.model.layouts.map((candidate) => candidate.id);
    // Whatever step this writes (only when wording moves) is one entry, held by the designer on
    // the page as a catalog step is: the bar's Undo there takes the restore back first.
    this.formSteps.joined(() => {
      this.applyConfiguration(next, layout, "layouts");
      const kept = new Set(pdfLayoutsOf(next).map((candidate) => candidate.id));
      const gone = before.filter((layoutId) => !kept.has(layoutId));
      const came = [...kept].filter((layoutId) => !before.includes(layoutId));
      if (gone.length > 0 || came.length > 0) {
        // A layout the change took away has its wording pruned (and held); one it brings back, as
        // an agent's undo of a removal does, has what was held written again. When the wording
        // moves that is a step of the form's history, and it holds the catalog's change too, so its
        // Undo takes back the whole change (a restore), never the wording alone.
        const defaults = this.defaultsOf(pdfLayoutsOf(next).filter((candidate) => came.includes(candidate.id)));
        this.options.form?.()?.rewriteTranslations(
          (map) =>
            this.restoreHeld(
              gone.reduce((pruned, layoutId) => this.pruneHeld(pruned, { kind: "pdf", owner: layoutId }), map),
              defaults
            ),
          this.blockCommand(blockBefore, this.model.configuration)
        );
      }
    });
  }

  public openState(): PdfOpenState {
    const selected = this.model.selected();
    if (!selected) {
      return { ready: false };
    }
    const inspection = selected.kind === "template" && this.ready ? this.templateInspection : undefined;
    return {
      id: selected.id,
      ready: this.ready,
      ...(inspection ? { template: { fields: inspection.fields.length } } : {})
    };
  }

  public async whenOpenReady(timeoutMs: number): Promise<"ready" | "loading" | "failed"> {
    const id = this.model.selected()?.id;
    if (id === undefined || this.openReadiness() === "ready") {
      return "ready";
    }
    const deadline = Date.now() + Math.max(0, timeoutMs);
    const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
    // Opened as the person's click on its tab opens it — which reads a PDF whose read failed
    // again — unless a build is already under way, which would only be started over.
    let opened = (this.entries.get(id)?.builds ?? 0) > 0 ? undefined : false;
    // Set in the rejection handler below, which the narrowing from this assignment cannot see.
    let threw = false as boolean;
    if (opened === false) {
      const opening = this.selectLayout(id).then(
        () => {
          opened = true;
        },
        () => {
          threw = true;
        }
      );
      // The deadline's timer goes once the layout has opened: an open designer answers in
      // milliseconds, and the tool's 10 s would otherwise stay armed after every call.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
      });
      try {
        await Promise.race([opening, late]);
      } finally {
        clearTimeout(timer);
      }
    }
    for (;;) {
      if (threw) {
        return "failed";
      }
      // The person opened another layout meanwhile: what is on the page now is not what the
      // caller checked, so it asks again (its preconditions then speak about that layout).
      if (this.model.selected()?.id !== id) {
        return "loading";
      }
      const state = this.openReadiness();
      // A failure counts once the build this call waits for has finished, not an earlier one's.
      const settled = opened !== false && (this.entries.get(id)?.builds ?? 0) === 0;
      if (state === "ready" || (state === "failed" && settled)) {
        return state;
      }
      if (Date.now() >= deadline) {
        return "loading";
      }
      await wait(Math.min(25, deadline - Date.now()));
    }
  }

  /** Where the layout on the page stands: up (and read, for a populated form), failing, or on its way. */
  private openReadiness(): "ready" | "loading" | "failed" {
    const selected = this.model.selected();
    if (!selected) {
      return "ready";
    }
    if (!this.chunk && this.chunkFailure !== undefined) {
      return "failed";
    }
    // A populated form's PDF is read by the PDF executor: with none assigned and no earlier
    // reading to build from, its designer only says it is waiting, so waiting is no use. A
    // host that assigns one later gets the read then (the `support` setter), and a call again.
    if (
      selected.kind === "template" &&
      !this.executor.canExecute() &&
      !this.executor.inspectionFor(selected.template)
    ) {
      return "failed";
    }
    const entry = this.entries.get(selected.id);
    if (!this.ready) {
      return entry?.failed ? "failed" : "loading";
    }
    if (selected.kind !== "template" || this.templateInspection !== undefined) {
      return "ready";
    }
    return entry?.failed ? "failed" : "loading";
  }

  /**
   * A form component was given a new id on the Form tab: every layout's condition
   * follows it (`renameConditionPaths`). A built designer is rewritten in place — its root's
   * committed `when`, and an unsaved one on the Rules tab too, renamed rather than overwritten —
   * with no entry of its own, so its history survives and holds nothing of the rename's. The
   * block's change and the trees' are one command of the form's history, which joins the
   * rename's own entry: one Undo of the rename points the conditions and
   * sources at the old id again, in the catalog and in every built tree, and Redo renames them
   * all again (`pdf-rename-follow.ts`). Each layout rewritten is reported as a `"layouts"`
   * change. PDF bindings follow too: a component binding by id, a collection or path source by
   * the move of the data when the rename carries one (`dataPath`: `applicant.email` to
   * `applicant.mail`), else by its leading name.
   */
  public formRenamed(rename: { from: string; to: string; dataPath?: ValuePathMove }): void {
    this.renames.follow(rename.from, rename.to, rename.dataPath);
  }

  /**
   * The form's edit moved where answers are stored (a data key, a container's key or
   * `scopeData`; `BuilderChangeEvent.dataMoved`): every layout's path sources and
   * collection paths follow the moves, as they follow a rename's, and the block's change is a
   * step of the form's history that joins the edit's own. The moves of one edit are applied as
   * one map, so two keys swapped stay swapped. Conditions address components by id, so they
   * stay; a field's binding stays on an id and follows as a value path (`renameBinding`).
   */
  public formDataMoved(moves: readonly ValuePathMove[]): void {
    const real = moves.filter((move) => move.from !== "" && move.from !== move.to);
    if (real.length > 0) {
      this.renames.follow("", "", real);
    }
  }

  /** The form's ids, which tell a field bound by a bare data key from one bound by an id (`renameBinding`). */
  private formIds(): Set<string> {
    return new Set(collectIds(this.options.formRoot()));
  }

  public openAdd(anchor?: HTMLElement, options: BuilderModeAddOptions = {}): void {
    // A second Add while the first waits for the chunk replaces it: the first flow ends here, its onEnd heard.
    const superseded = this.addPopover ? undefined : this.addOptions;
    this.addOptions = options;
    superseded?.onEnd?.(undefined);
    const open = (): void => this.addPopover?.open(anchor, { onDismiss: () => this.endAdd(undefined) });
    if (this.addPopover) {
      open();
      return;
    }
    // The popover is the chunk's: opened as soon as it is in, unless a newer Add or the mode's
    // disposal ended this flow meanwhile; a chunk that cannot load ends the add flow.
    void this.ensureChunk().then(
      whileHeld(
        hold(() => this.addOptions),
        open
      ),
      () => this.endAdd(undefined)
    );
  }

  /** The add flow ended: with the layout made, or none. */
  private endAdd(made: string | undefined): void {
    const ended = this.addOptions?.onEnd;
    this.addOptions = undefined;
    ended?.(made);
  }

  /**
   * Maps every unmapped field of the populated form on the page whose name matches a form
   * component's id or label (a checkbox takes its first export value as the checked value).
   * Each mapping lands as its own edit, so a wrong guess undoes on its own. With `batch` (the
   * browser-assistant tools) they land as one edit, the way Create form fields
   * fills, so the assistant's suggestion is one step the person or Undo all takes back whole.
   */
  public suggestMappings(options: SuggestMappingsOptions = {}): number {
    return suggestMappings(this.fillHost(), options);
  }

  /**
   * Builds a form field for every template field nothing fills and fills the field from it,
   * or from the form's own field of that name (`planTemplateFormFields` decides
   * what). The fields go into the form as one undoable insert on the Form tab; the mappings
   * land on this layout as one undoable edit. The form's unsaved edits hold it back: they are
   * on another tab, so the author is told rather than prompted.
   *
   * `around` (the browser-assistant tools) runs the two writes — the form's
   * insert and the layout's mappings — and nothing across the waits between them, so the
   * assistant's steps are told from an edit the person makes meanwhile. A refusal carries an
   * `errorCode` beside its words.
   */
  /** What Suggest mappings and Create form fields read of the mode: the layout on the page, as it is now. */
  private fillHost(): TemplateFillHost {
    const selected = this.model.selected();
    return {
      entry: selected ? this.entries.get(selected.id) : undefined,
      kit: this.chunk,
      form: () => this.options.form?.(),
      formRoot: () => this.options.formRoot(),
      locale: () => this.locale(),
      textSources: () => this.textSources(),
      words: () => this.words(),
      refreshTemplateComponents: (entry, root) => this.refreshTemplateComponents(entry, root)
    };
  }

  public async createFormFields(options: CreateFormFieldsOptions = {}): Promise<CreateFormFieldsResult> {
    return createFormFields(this.fillHost(), options);
  }

  public async previewPdf(): Promise<void> {
    // The answers tried in Try it fill the preview; the host's own runtime when none are.
    const tried = this.options.triedRuntime?.();
    await this.preview.open("bar", {
      runtime: tried,
      byAnswers: false,
      typed: tried ? this.options.triedCount?.() : 0
    });
  }

  public async previewReport(
    options: PdfPreviewReportOptions = {}
  ): Promise<PdfPreviewReport | { error: string; busy?: true }> {
    return this.preview.report(options);
  }

  /**
   * The PDF of the layout asked for, else of the layout on the page; with no layout at all,
   * of the one a host would print: the layout the engine derives from the form.
   */
  public async renderPdf(
    options: {
      layoutId?: string | undefined;
      runtime?: RenderableRuntime | undefined;
      byAnswers?: boolean | undefined;
    } = {}
  ): Promise<RenderFormPdfResult> {
    // By the answers (Try it from another workspace) names no layout, so renderFormPdf
    // chooses: the first whose condition holds, else the declared default.
    let layout: PdfLayoutDocument | undefined;
    if (options.layoutId !== undefined) {
      layout = this.model.require(options.layoutId);
    } else if (!options.byAnswers) {
      layout = this.currentLayout();
    }
    if (!layout && !options.byAnswers && this.model.layouts.length > 0) {
      throw new Error("The designer has no layout yet");
    }
    const support = await this.executor.ensure();
    return renderFormPdf(
      options.runtime
        ? runtimeWithLayouts(options.runtime, this.model.configuration, () => this.options.runtime())
        : this.options.runtime(),
      {
        provider: support.provider,
        fonts: support.fonts,
        // A remote picture of the form or the layout waits for the author's agreement, as on the canvas.
        images: holdRemotePdfImages(support.images, () => this.remoteContentConfirmed()),
        theme: support.theme,
        binding: support.binding,
        themes: support.themes,
        templates: this.executor.templateResolver()
      },
      // A designer preview prints whatever the author has typed so far.
      { layout, formulaErrors: "warn" }
    );
  }

  // --- internals ---------------------------------------------------------------

  /**
   * Whether the author agreed to load this form's remote pictures: on the Form side (the form's
   * controller names the load, and Print reads the same token) or on a layout's canvas, whose guard
   * asks under the designer's own controller. Each belongs to this load of the definition: another
   * definition reseeds the mode, and its designers start over. The Form side's agreement counts
   * only for the load the layouts belong to ({@link layoutsLoad}). With no form controller, only a
   * layout's canvas can agree.
   */
  private remoteContentConfirmed(): boolean {
    const form = this.options.form?.();
    if (form) {
      const token = form.remoteLoadToken();
      this.layoutsLoad ??= { token, agreedBefore: false };
      if (token === this.layoutsLoad.token && !this.layoutsLoad.agreedBefore && isRemoteContentConfirmed(token)) {
        return true;
      }
    }
    return [...this.entries.values()].some((entry) => isRemoteContentConfirmed(entry.controller.remoteLoadToken()));
  }

  /** Ties the layouts to the form's current load (see {@link layoutsLoad}); `assigned` when they came on their own. */
  private pairLayouts(assigned: boolean): void {
    const token = this.options.form?.()?.remoteLoadToken();
    this.layoutsLoad =
      token === undefined ? undefined : { token, agreedBefore: assigned && isRemoteContentConfirmed(token) };
  }

  private seed(): PdfModeSeed {
    return { pdf: this.options.pdf, root: this.options.formRoot(), title: this.title() };
  }

  private title(): string | undefined {
    return this.options.title?.() ?? readTitle(this.options.formRoot());
  }

  /** The language the form's content reads in (its labels, the layouts' names), never the mode's words ({@link words}). */
  private locale(): string {
    return this.options.locale?.() ?? "en";
  }

  /** The definition's translations as the form holds them now: the option, else the form's controller. */
  private formMap(): FormTranslations | undefined {
    return this.options.formTranslations?.() ?? this.options.form?.()?.translations();
  }

  /** What a layout's name and a component's label are worded from: the definition's map and the host's catalog. */
  private textSources(): TextSources {
    return { translations: this.formMap(), catalog: this.options.translations?.() };
  }

  /** `map` without what lives under `prefix`, the entries held against the edit being taken back. */
  private pruneHeld(map: FormTranslations, prefix: TranslationPrefix): FormTranslations {
    const held = listTranslations(map).filter((item) => underPrefix(item.address, prefix));
    if (held.length > 0) {
      this.pruned.hold(prefix, held);
    }
    return pruneTranslations(map, prefix);
  }

  /**
   * Lets go of what {@link pruned} holds under layout `id`. A layout made afresh (a new one, a copy)
   * can take the id of one removed earlier, as ids are only unique among the layouts listed; it is
   * not that layout back, so none of its wording may come back with it.
   */
  private forgetHeld(id: string): void {
    const whole: TranslationPrefix = { kind: "pdf", owner: id };
    this.pruned.forget((item) => underPrefix(item.address, whole));
  }

  /**
   * The texts of `layouts` (key of the address to its default) that are not in `skip`: the ones
   * a layout has now and lacked before, which is how an address "returns".
   */
  private defaultsOf(layouts: readonly PdfLayoutDocument[], skip?: ReadonlyMap<string, string>): Map<string, string> {
    const out = new Map<string, string>();
    for (const text of pdfOutsideTexts({ layouts: [...layouts] } as PdfConfiguration)) {
      const key = addressKey(text.address);
      if (!skip?.has(key)) {
        out.set(key, text.default);
      }
    }
    return out;
  }

  /**
   * Writes again what was held for an address in `returning`, exactly as it went (its `source`
   * too: a source-changed entry comes back source-changed). An address that has an entry already
   * is left as it is.
   */
  private restoreHeld(map: FormTranslations, returning: ReadonlyMap<string, string>): FormTranslations {
    if (this.pruned.size === 0 || returning.size === 0) {
      return map;
    }
    let next = map;
    for (const item of this.pruned.takeWhere((held) => returning.has(addressKey(held.address)))) {
      if (readTranslation(next, item.locale, item.address) === undefined) {
        next = writeTranslationEntry(next, item.locale, item.address, item.entry);
      }
    }
    return next;
  }

  /**
   * The layouts' block as a step of the form's history, composed with the
   * map's command by `BuilderController.rewriteTranslations` (or alone, `formSteps`): a catalog
   * action, or a node, mapping or area deleted, is one Undo with its wording. The change is
   * already applied when this is made, so the first run does nothing; Undo and Redo put the
   * block back as the step left it, carrying just the step's change onto the block as it stands
   * then. The designer's own Undo still restores a node and `restoreHeld` writes the wording
   * again only where the map lacks it, so the two never double-restore.
   */
  private blockCommand(before: PdfConfiguration, after: PdfConfiguration): BuilderCommand {
    return appliedStep(
      "PDF_LAYOUTS",
      before,
      after,
      () => this.model.configuration,
      carryPdfBlock,
      (next) => {
        const held = new Map(
          pdfLayoutsOf(this.model.configuration).map((layout) => [layout.id, JSON.stringify(layout)])
        );
        const subject =
          pdfLayoutsOf(next).find((layout) => held.get(layout.id) !== JSON.stringify(layout)) ??
          this.model.layouts.find((layout) => !pdfLayoutsOf(next).some((kept) => kept.id === layout.id)) ??
          pdfLayoutsOf(next)[0];
        // A layout on the page that the step takes away leaves the page where a removal leaves it: on the first left.
        const shown = this.model.selected()?.id;
        const select = pdfLayoutsOf(next).some((layout) => layout.id === shown) ? undefined : pdfLayoutsOf(next)[0]?.id;
        if (subject) {
          this.applyConfiguration(structuredClone(next), subject, "layouts", select);
        }
      }
    );
  }

  /** What the mode, its designers and its controllers word themselves with: the builder's words as the shell lends them; English without a shell. */
  private words(): BuilderTextOptions {
    return this.textWords?.() ?? {};
  }

  public wordsChanged(): void {
    for (const entry of this.entries.values()) {
      // Given afresh even when both read as before: a host may have added keys to its catalog. One off the page, on its next visit.
      entry.words = undefined;
    }
    this.syncControls();
    // The Form panel's PDF rows say the order in words.
    this.settingsListeners.notify();
    if (this.active) {
      void this.ensureFresh().then(() => this.applyView());
    }
  }

  /** The builder's words onto a layout's controller for its own messages; whether they moved since it was last given them. */
  private giveWords(entry: LayoutEntry): boolean {
    const words = this.words();
    const seen = entry.words;
    if (seen && seen.locale === words.locale && seen.catalog === words.catalog) {
      return false;
    }
    entry.words = words;
    entry.controller.setTextWords(words);
    return true;
  }

  private text(key: BuilderTextKey, params?: Record<string, string | number>): string {
    return builderText(key, params, this.words());
  }

  /** The designer's chunk, loaded on first need and shared; a failed load is reported once and tried again next time. */
  private async ensureChunk(): Promise<PdfDesignerModule> {
    if (this.chunk) {
      return this.chunk;
    }
    let module: PdfDesignerModule;
    try {
      module = await loadPdfDesigner();
    } catch (error) {
      this.options.onError?.("The PDF designer could not load", error);
      throw error;
    }
    this.chunk = module;
    this.chunkFailure = undefined;
    this.mountPanels(module);
    return module;
  }

  /** The Preview dialog and the Add popover over the elements the shell mounted, made once the chunk that draws them is in. */
  private mountPanels(module: PdfDesignerModule): void {
    if (this.preview.dialog) {
      return;
    }
    const options = this.options;
    this.preview.dialog = module.createPreviewDialog(this.preview.element, {
      text: () => this.words(),
      onClose: () => this.preview.restoreFocus(),
      ...(options.clearTried ? { clearAnswers: () => options.clearTried!() } : {})
    });
    this.addPopover = module.createAddPopover(this.addEl, {
      locale: () => this.locale(),
      text: () => this.words(),
      templates: () => this.hostTemplates(),
      canPopulate: () => this.executor.canExecute(),
      // An upload that would make the form unloadable is refused before it is named.
      templateProblem: (source) => {
        const layout = this.templateLayoutFor(source, "");
        return this.heavyTemplateProblem(addPdfLayout(this.model.configuration, layout), layout);
      },
      // From an overview no layout is on the page, so there is none to copy.
      canCopy: () => !this.addOptions?.fromOverview && this.model.selected() !== undefined,
      // What a copy would be called, offered in the name box.
      copyName: () => {
        const current = this.model.selected();
        return current ? this.text("pdf.copyName", { name: nameText(current.name) || current.id }) : undefined;
      },
      // The name is the author's (the add popover asked for it).
      onCustom: (from, name) => {
        let made: string | undefined;
        try {
          if (from === "copy") {
            const current = this.model.selected();
            if (current) {
              made = this.duplicateLayout(current.id, { select: true, name }).id;
            }
          } else {
            made = this.newLayout({ name, from }).id;
          }
        } catch (error) {
          this.options.onError?.("The layout could not be added", error);
        }
        this.endAdd(made);
      },
      onTemplate: (source, name) => {
        let made: string | undefined;
        try {
          made = this.addTemplateLayout(source, name).id;
        } catch (error) {
          this.options.onError?.("The layout could not be added", error);
        }
        this.endAdd(made);
      }
    });
  }

  private hostTemplates(): Promise<readonly PdfTemplateOption[]> {
    const resolver = this.options.templates?.();
    const list = resolver?.list;
    return list ? list.call(resolver).catch(() => []) : Promise.resolve([]);
  }

  /** The ICC profiles the host offers as output conditions; a list that fails to load is an empty one. */
  private hostProfiles(): Promise<readonly PdfProfileOption[]> {
    const resolver = this.options.templates?.();
    const list = resolver?.listProfiles;
    return list ? list.call(resolver).catch(() => []) : Promise.resolve([]);
  }

  private documentList(): BuilderDocument[] {
    const locale = this.locale();
    const sources = this.textSources();
    const defaultId = this.model.defaultId;
    return this.model.layouts.map((layout) => ({
      id: layout.id,
      label: pdfLayoutLabel(layout, locale, sources),
      isDefault: layout.id === defaultId,
      // Tried by the answers, in the list's order; drawn beside the name, not in it.
      ...(readPdfLayoutCondition(layout) !== undefined ? { badge: this.text("pdf.badge.conditional") } : {})
    }));
  }

  private notifyDocuments(): void {
    this.listeners.notify();
  }

  /** The form a layout's condition reads, as the builder names its components. */
  private conditionContext(): PdfLayoutConditionContext {
    const form = this.options.form?.();
    return {
      formRoot: this.options.formRoot(),
      locale: this.locale(),
      translations: this.formMap(),
      catalog: this.options.translations?.(),
      text: this.words(),
      kinds: form?.definitionKinds(form.openedKinds?.())
    };
  }

  /**
   * The catalog as the author sees it: the layout on the page with its condition as the Rules
   * tab has it, an unsaved one included, so the words and findings follow the typing.
   */
  private liveConfiguration(): PdfConfiguration {
    const selected = this.model.selected();
    const entry = selected ? this.entries.get(selected.id) : undefined;
    if (!selected || !entry?.built || !(entry.designer ?? entry.template)) {
      return this.model.configuration;
    }
    const root = entry.controller.editedNode(entry.controller.rootId());
    return root
      ? withPdfLayoutCondition(this.model.configuration, selected.id, asRecord(root.configuration).when)
      : this.model.configuration;
  }

  /**
   * The advisory notes on a layout's root: its condition's findings, with its draft
   * laid over the catalog, and the form-wide one (no default declared), under the Rules tab's
   * condition — and so above the Properties tab's sections too. They never hold a Save.
   */
  private rootNotes(entry: LayoutEntry, edited: ComponentNode): BuilderNote[] {
    const live = withPdfLayoutCondition(this.model.configuration, entry.id, asRecord(edited.configuration).when);
    return pdfLayoutConditionFindings(this.conditionContext(), live)
      .filter((finding) => finding.layoutId === undefined || finding.layoutId === entry.id)
      .map((finding) => ({ target: "rules:when", message: finding.message, severity: "warning" as const }));
  }

  /** The Form panel's PDF group: with several layouts, which one a download prints, in words. */
  private orderRows(): BuilderFormSettingReadOnlyRow[] {
    if (this.model.layouts.length < 2) {
      return [];
    }
    const note = (): string => {
      const context = this.conditionContext();
      const configuration = this.model.configuration;
      // What would surprise the author about the order: a layout that can never win, no default.
      const surprises = pdfLayoutConditionFindings(context, configuration)
        .filter(
          (finding) => finding.code === "pdf-layout.condition.shadowed" || finding.code === "pdf-layout.no-default"
        )
        .map((finding) => finding.message);
      return [pdfLayoutOrderInWords(context, configuration), ...surprises].join(" ");
    };
    return [
      {
        id: "pdf.order",
        label: this.text("pdf.order.label"),
        // Read on every paint, so a form label edited since reads as it now stands.
        get note() {
          return note();
        },
        open: { label: this.text("pdf.order.open") }
      }
    ];
  }

  /** What the conditions, the order, the names and the default are: a change repaints the words that say them. */
  private conditionsSignature(): string {
    const configuration = this.model.configuration;
    return JSON.stringify([
      pdfLayoutsOf(configuration).map((layout) => [
        layout.id,
        layout.name ?? null,
        layout.when ?? null,
        layout.kind === "template" ? layout.template.storage : null
      ]),
      configuration.defaultLayoutId ?? null
    ]);
  }

  /** The layout on the page as it stands: as designed so far (committed edits; drafts wait for Save). */
  private currentLayout(): PdfLayoutDocument | undefined {
    const selected = this.model.selected();
    const entry = selected ? this.entries.get(selected.id) : undefined;
    if (selected?.kind === "generated" && entry?.designer && entry.designer.layout.id === selected.id) {
      return entry.designer.layoutFrom(entry.controller.snapshot());
    }
    if (selected?.kind === "template" && entry?.template && entry.template.layout.id === selected.id) {
      return entry.template.layoutFrom(entry.controller.snapshot());
    }
    return selected;
  }

  /** Commits an edited configuration: the page follows `select`, the chrome is redrawn, the change reported. */
  private applyConfiguration(
    next: PdfConfiguration,
    layout: PdfLayoutDocument,
    reason: PdfBuilderModeChangeDetail["reason"],
    select?: string
  ): void {
    const conditionsBefore = this.conditionsSignature();
    const previous = this.model.configuration;
    const result = this.model.apply(next, select);
    const entry = result.after ? this.entries.get(result.after.id) : undefined;
    this.followCatalog(previous, result.after?.id);
    if (result.renamed && result.after && entry?.built && entry.kind === result.after.kind) {
      this.pushName(entry, result.after.name);
    } else if (
      result.rebuild &&
      entry &&
      !select &&
      JSON.stringify(pdfLayoutsOf(previous).find((layout) => layout.id === entry.id)) !== JSON.stringify(result.after)
    ) {
      // The layout on the page changed underneath its designer (a host replaced it): start over.
      // A page that only fell back to a layout as it was (a copy on the page taken back) keeps
      // that layout's designer and its history.
      entry.built = undefined;
    } else if (
      entry?.built &&
      !result.rebuild &&
      result.after?.id === result.before?.id &&
      conditionsBefore !== this.conditionsSignature()
    ) {
      // A catalog action says nothing to the open layout's controller, yet its Rules tab says
      // where it stands in the order and what the others' conditions mean for it:
      // a repaint reads those words again.
      entry.controller.repaintPreview();
    }
    this.syncControls();
    this.options.onChange?.({
      layout,
      pdf: this.model.configuration,
      reason,
      ...(select !== undefined ? { select } : {})
    });
    if (select !== undefined && result.after && result.after.id === select && result.before?.id !== select) {
      this.options.onSelect?.({ layoutId: select, layout: result.after });
    }
    // A rename's follow-up carried by an Undo or a Redo (`followFormStep`) has brought every
    // built tree along already: the page is only brought up to date when the layout on it must
    // be built again, so a designer the form's step left as it stood keeps its history.
    if (result.rebuild || (result.after !== result.before && !this.renames.carrying)) {
      void this.ensureFresh().then(() => this.applyView());
    }
  }

  /**
   * The designers off the page follow a catalog change to their layouts, so the next edit on
   * one cannot write the layout it was built over back over the change (a host's
   * `renameLayout` or `replaceLayout` of a layout visited earlier): a new name is pushed into
   * the open tree, as on the page; anything else rebuilds it from the catalog on its next visit.
   * A designer whose layout is gone — removed, or now under another id — is disposed, so a
   * layout given that id later is built afresh. The page's own designer is the caller's.
   */
  private followCatalog(previous: PdfConfiguration, onPage: string | undefined): void {
    const before = new Map(pdfLayoutsOf(previous).map((layout) => [layout.id, layout]));
    const now = new Map(this.model.layouts.map((layout) => [layout.id, layout]));
    const sansName = (layout: PdfLayoutDocument): string => JSON.stringify({ ...layout, name: undefined });
    for (const [id, entry] of [...this.entries]) {
      const layout = now.get(id);
      if (!layout) {
        this.disposeEntry(entry);
        this.entries.delete(id);
        continue;
      }
      const was = before.get(id);
      if (id === onPage || !entry.built || !was || JSON.stringify(was) === JSON.stringify(layout)) {
        continue;
      }
      if (entry.kind === layout.kind && was.kind === layout.kind && sansName(was) === sansName(layout)) {
        this.pushName(entry, layout.name);
      } else {
        // Whatever was building over the old layout is dropped with it.
        entry.token += 1;
        entry.built = undefined;
      }
    }
  }

  /**
   * A layout's new name into its built tree's document root (the inspector's "Layout name"),
   * without an entry of the tree's: the catalog's change is a step of the
   * form's history (a rename, Make default, the form's Undo or Redo putting a name back), so the
   * tree's own Undo never takes it back on its own nor twice.
   */
  private pushName(entry: LayoutEntry, name: string | undefined): void {
    const controller = entry.controller;
    this.quietly(() => {
      controller.setPropertyUnrecorded(controller.rootId(), "name", name ?? "");
      refreshReported(entry);
    });
  }

  /** Runs `run` as the mode's own push into an open tree ({@link syncingName}). */
  private quietly<T>(run: () => T): T {
    this.syncingName = true;
    try {
      return run();
    } finally {
      this.syncingName = false;
    }
  }

  // --- the entries -------------------------------------------------------------

  private entryFor(id: string): LayoutEntry {
    let entry = this.entries.get(id);
    if (entry) {
      return entry;
    }
    const controller = new BuilderController();
    // The root's condition is a formula written as a property, so Save holds it back unparsed.
    controller.setOptions({ ruleTargets: ["when"] });
    const created: LayoutEntry = {
      id,
      controller,
      token: 0,
      builds: 0,
      // Only the root carries the condition; every other node has nothing to say.
      notes: (edited, tree, componentId) => (componentId === tree.id ? this.rootNotes(created, edited) : []),
      unsubscribe: () => undefined
    };
    const offChange = controller.on("change", (event) =>
      this.onEntryChange(created, event.reason, event.root, event.historyStep)
    );
    const offSelection = controller.on("selection", () => syncTemplateViewer(created, () => this.formIds()));
    created.unsubscribe = () => {
      offChange();
      offSelection();
    };
    entry = created;
    this.entries.set(id, entry);
    return entry;
  }

  private disposeEntry(entry: LayoutEntry): void {
    entry.token += 1;
    entry.unsubscribe();
    entry.viewer?.dispose();
    entry.surface?.remove();
    if (this.context && this.model.selected()?.id === entry.id) {
      this.context.showCanvasSurface(undefined);
    }
  }

  /** An edit on one layout's tree: the catalog follows, the viewer follows, the host hears. */
  private onEntryChange(
    entry: LayoutEntry,
    reason: BuilderChangeReason,
    root: ComponentNode,
    historyStep?: "undo" | "redo"
  ): void {
    // `init` is the designer's own seeding; `preview` and `select` leave the layout as it was.
    if (reason === "init" || reason === "preview" || reason === "select") {
      if (entry.kind === "template") {
        syncTemplateViewer(entry, () => this.formIds());
      }
      return;
    }
    // The Suggest mappings note counts and names fields as the tree stood when it was written; any
    // later edit (a hand mapping, an undo, a form change) can make it wrong, so it goes.
    if (entry.noteEl && !entry.noteEl.hidden) {
      entry.noteEl.hidden = true;
    }
    const designer = entry.designer ?? entry.template;
    if (!designer || !this.model.layouts.some((layout) => layout.id === entry.id)) {
      return;
    }
    const next = designer.layoutFrom(root);
    const nextJson = JSON.stringify(next);
    if (entry.kind === "template") {
      // The viewer follows drafts too: an unsaved rectangle or mapping shows on the pages.
      syncTemplateViewer(entry, () => this.formIds());
    }
    if (nextJson === entry.reportedJson) {
      // A draft keystroke, or an edit that left the layout as it was: nothing to keep or report.
      entry.reportedJson = nextJson;
      return;
    }
    const previous = this.model.layouts.find((layout) => layout.id === entry.id);
    const blockBefore = this.model.configuration;
    try {
      this.model.replaceQuietly(entry.id, next);
    } catch (error) {
      this.options.onError?.("A layout edit could not be kept", error);
      return;
    }
    // A node, mapping or area the edit took out takes its translations with it; one whose id
    // changed takes them along. The translations are the form's and its history is
    // not the layout's, so what is pruned is held (`pruned`) and written again when the designer's
    // Undo brings the address back: the texts the layout has now that it lacked before.
    if (previous) {
      // The follow-up is the tree step's own (`formSteps.followUp`): the tree's Undo or Redo of
      // an edit whose follow-up is the form's next entry that way steps that entry, which puts
      // the wording and the block back as they were (the block already reads as the tree, so
      // its part writes nothing), and writes no entry over a catalog step held under it.
      this.formSteps.followUp(entry.controller, historyStep, () => {
        const { prune, move } = layoutTextChanges(previous, next);
        const returning = this.defaultsOf([next], this.defaultsOf([previous]));
        if (prune.length > 0 || move.length > 0 || (this.pruned.size > 0 && returning.size > 0)) {
          // The layout and its wording are one step of the form's history, as the designer's own
          // Undo restores the layout too: neither double-restores (`restoreHeld` writes only where
          // the map lacks the entry, and the block is carried, not replaced).
          this.options.form?.()?.rewriteTranslations(
            (map) =>
              this.restoreHeld(
                move.reduce(
                  (moved, step) => moveTranslations(moved, step.from, step.to),
                  prune.reduce((pruned, prefix) => this.pruneHeld(pruned, prefix), map)
                ),
                returning
              ),
            this.blockCommand(blockBefore, this.model.configuration),
            move.flatMap((step) => {
              const [level, from] = step.from.path ?? [];
              const to = step.to.path?.[1];
              return step.from.owner !== undefined && level !== undefined && from !== undefined && to !== undefined
                ? [{ kind: "pdf" as const, owner: step.from.owner, within: level, from, to }]
                : [];
            })
          );
        }
      });
    }
    entry.reportedJson = nextJson;
    this.syncControls();
    if (
      entry.kind === "template" &&
      entry.template &&
      next.kind === "template" &&
      !sameTemplate(next.template, entry.template.layout.template)
    ) {
      // Another PDF: its fields are read and the tree starts over on them, the mappings
      // carried by name.
      entry.built = undefined;
      void this.ensureFresh().then(() => this.applyView());
    }
    if (!this.syncingName) {
      this.options.onChange?.({ layout: next, pdf: this.model.configuration, reason });
    }
  }

  /**
   * Brings the layout on the page up to date with the catalog and the form: rebuilt when the
   * page moved to a layout whose designer is not built, or the form changed underneath a
   * custom layout, or a populated form's PDF changed; refreshed in place when only the sample
   * answers or the form's components did; left alone otherwise — so history, drafts and
   * selection survive a round trip through another tab.
   */
  private async ensureFresh(): Promise<void> {
    if (!this.model.selected()) {
      return;
    }
    // A mode disposed while the chunk came (the host removed it) builds nothing.
    const ticket = hold(() => this.disposed);
    if (!this.chunk) {
      // A layout is to be designed: the designers are the chunk's. A failed load was reported
      // (`ensureChunk`) and is tried again on the next visit.
      try {
        await this.ensureChunk();
      } catch (error) {
        this.chunkFailure = error ?? new Error("The PDF designer could not load");
        return;
      }
    }
    // Read after the wait: the page may have moved to another layout meanwhile.
    const selected = this.model.selected();
    if (!selected || !ticket()) {
      return;
    }
    const entry = this.entryFor(selected.id);
    const rootJson = JSON.stringify(this.options.formRoot());
    const values = this.options.values?.() ?? {};
    const valuesJson = JSON.stringify(values);
    if (selected.kind === "generated") {
      const built = entry.built;
      if (!built || entry.kind !== "generated" || !entry.designer || built.rootJson !== rootJson) {
        await this.rebuildGenerated(entry, selected, rootJson, valuesJson);
        return;
      }
      this.syncLocalization(entry);
      let relay = this.giveWords(entry);
      if (built.valuesJson !== valuesJson) {
        // A designer started over while the previews refreshed (the host replaced the layout)
        // is the rebuild's to finish: this refresh was of the one it replaced.
        const refreshed = hold(() => entry.designer);
        await entry.designer.refresh(values);
        if (!refreshed()) {
          return;
        }
        built.valuesJson = valuesJson;
        relay = true;
      }
      if (relay) {
        // A bare "preview" change leaves the canvas's renderer as it was when the tree is the
        // same (it repaints only on a new tree, theme or renderer set), so the sheet kept the old
        // field previews in a real browser. A fresh renderer set (the same definitions, their
        // previews now over the new answers, in the builder's words as they stand) repaints it,
        // with the tree, history and selection untouched.
        const { componentTypes, componentDefinitions } = entry.designer.reworded();
        entry.controller.setComponentDefinitions(componentDefinitions, componentTypes);
      }
      return;
    }
    const built = entry.built;
    const waiting =
      entry.template !== undefined && entry.template.inspection === undefined && this.executor.canExecute();
    if (
      !built ||
      entry.kind !== "template" ||
      !entry.template ||
      !built.template ||
      !sameTemplate(built.template, selected.template) ||
      waiting
    ) {
      await this.rebuildTemplate(entry, selected, rootJson);
      return;
    }
    this.syncLocalization(entry);
    const reworded = this.giveWords(entry);
    if (reworded) {
      const inspected = this.executor.inspectionFor(built.template);
      entry.viewer?.setDocument(inspected?.info, inspected?.bytes);
      this.sayTemplate(entry, built.template, inspected?.info);
    }
    if (reworded || built.rootJson !== rootJson) {
      await this.refreshTemplateComponents(entry, this.options.formRoot());
    }
  }

  /**
   * The form changed: the components a widget or an area of a populated form may be filled
   * from did too. The definitions are refreshed under the tree, which stays as it is.
   */
  private async refreshTemplateComponents(entry: LayoutEntry, root: ComponentNode): Promise<void> {
    const template = entry.template;
    if (!template) {
      return;
    }
    const hostTemplates = await this.hostTemplates();
    const profiles = await this.hostProfiles();
    if (entry.template !== template) {
      // Rebuilt meanwhile (another PDF): that designer is already over the form as it is.
      return;
    }
    const fresh = (await this.ensureChunk()).createPdfTemplateDesigner({
      layout: template.layoutFrom(entry.controller.snapshot()),
      inspection: template.inspection,
      formRoot: root,
      locale: this.locale(),
      translations: this.formMap(),
      translationCatalog: this.options.translations?.(),
      text: this.words(),
      hostTemplates,
      outputIntentProfiles: profiles,
      // The widgets keep the ids the tree gave them.
      tree: entry.controller.snapshot()
    });
    // Swapped under the tree, not rebuilt: its history, open drafts and selection stay.
    entry.controller.setComponentDefinitions(
      fresh.builderOptions.componentDefinitions ?? [],
      fresh.builderOptions.componentTypes
    );
    // Suggest mappings, the notes and the pickers read the form through the designer.
    entry.template = fresh;
    if (entry.built) {
      entry.built.rootJson = JSON.stringify(root);
    }
    // The answers an option list offers moved with the form: the layout's stale-map line follows.
    syncTemplateViewer(entry, () => this.formIds());
  }

  /**
   * The form's locales onto the layout's controller, when they moved since the designer was
   * built (a locale added on the Form side, say). Not a layout edit: the change is kept off
   * the mode's own change reporting, and the panels repaint as for a preview.
   */
  private syncLocalization(entry: LayoutEntry): void {
    const before = JSON.stringify(entry.controller.localization() ?? null);
    entry.controller.setLocalization(this.options.localization?.(), { silent: true });
    if (JSON.stringify(entry.controller.localization() ?? null) !== before) {
      entry.controller.repaintPreview();
    }
  }

  private async rebuildGenerated(
    entry: LayoutEntry,
    layout: PdfLayoutDocument & { kind: "generated" },
    rootJson: string,
    valuesJson: string
  ): Promise<void> {
    entry.token += 1;
    const ticket = hold(() => entry.token);
    entry.designer = undefined;
    entry.template = undefined;
    entry.kind = "generated";
    entry.builds += 1;
    entry.failed = undefined;
    try {
      const designer = await (
        await this.ensureChunk()
      ).createPdfDesigner({
        formRoot: this.options.formRoot(),
        layout,
        values: this.options.values?.(),
        locale: this.locale(),
        text: () => this.words(),
        translations: this.formMap(),
        translationCatalog: this.options.translations?.(),
        dataSources: this.options.dataSources?.(),
        dataSourceResolver: this.options.dataSourceResolver,
        title: this.title(),
        pdfThemes: this.options.pdfThemes?.(),
        outputIntentProfiles: await this.hostProfiles(),
        formulaFunctions: this.formulaFunctionsValue
      });
      if (!ticket()) {
        return;
      }
      // The catalog moved on while the designer was built: a form rename followed into the
      // layout's condition (`formRenamed` passes over a designer not up yet). Built from the
      // layout as it was, this one would put the old id back; it is built again from the catalog.
      const current = this.model.layouts.find((candidate) => candidate.id === layout.id);
      if (current?.kind === "generated" && JSON.stringify(current) !== JSON.stringify(layout)) {
        await this.rebuildGenerated(entry, current, rootJson, valuesJson);
        return;
      }
      entry.designer = designer;
      // Opening a layout is no edit: the catalog keeps the layout as it holds
      // it, byte for byte — the name on the tree's root for the inspector's "Layout name" box
      // is the designer's own copy, and no default the definition lacks is written. The layout
      // stays on the page whatever the default does next.
      this.model.keepShown(layout.id);
      this.giveWords(entry);
      // The form's locales ride along: the layout's own text is authored in them. So do the
      // notes on its condition.
      entry.controller.setOptions({
        ...designer.builderOptions,
        localization: this.options.localization?.(),
        notes: entry.notes
      });
      refreshReported(entry);
      entry.built = { rootJson, valuesJson };
      this.syncControls();
      this.options.onReady?.({ layout: designer.layout });
    } catch (error) {
      if (ticket()) {
        entry.failed = true;
        this.options.onError?.("The PDF designer could not be built for this form", error);
      }
    } finally {
      entry.builds -= 1;
    }
  }

  /** {@link buildTemplate}, counted while it runs and marked when it fails, for {@link whenOpenReady}. */
  private async rebuildTemplate(entry: LayoutEntry, requested: PdfTemplateLayout, rootJson: string): Promise<void> {
    entry.builds += 1;
    entry.failed = undefined;
    const run = this.buildTemplate(entry, requested, rootJson);
    // The build took its token before its first wait: a later one supersedes it.
    const ticket = hold(() => entry.token);
    try {
      await run;
    } catch (error) {
      if (ticket()) {
        entry.failed = true;
      }
      throw error;
    } finally {
      entry.builds -= 1;
    }
  }

  private async buildTemplate(entry: LayoutEntry, requested: PdfTemplateLayout, rootJson: string): Promise<void> {
    entry.token += 1;
    const ticket = hold(() => entry.token);
    let layout = requested;
    entry.designer = undefined;
    entry.kind = "template";
    const kit = await this.ensureChunk();
    if (!ticket()) {
      return;
    }
    ensureTemplateSurface(entry, kit, {
      pages: async () => (await this.executor.ensure()).pages,
      text: () => this.words(),
      suggestButton: this.suggestButtonEl
    });
    let inspected = this.executor.inspectionFor(layout.template);
    let problem: string | undefined;
    if (!inspected && this.executor.canExecute()) {
      setStatus(entry, this.text("pdf.status.inspecting"));
      try {
        inspected = await this.executor.inspect(layout.template);
      } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
      }
      if (!ticket()) {
        return;
      }
    }
    const hostTemplates = await this.hostTemplates();
    const profiles = await this.hostProfiles();
    if (!ticket()) {
      return;
    }
    // The layout as the catalog holds it now: a form rename may have been followed into its
    // condition while the PDF was read (`formRenamed` passes over a designer not up yet).
    const current = this.model.layouts.find((candidate) => candidate.id === layout.id);
    if (current?.kind === "template" && sameTemplate(current.template, layout.template)) {
      layout = current;
    }
    const designer = kit.createPdfTemplateDesigner({
      layout,
      inspection: inspected?.info,
      formRoot: this.options.formRoot(),
      locale: this.locale(),
      translations: this.formMap(),
      translationCatalog: this.options.translations?.(),
      text: this.words(),
      hostTemplates,
      outputIntentProfiles: profiles
    });
    entry.template = designer;
    entry.built = { rootJson, valuesJson: "", template: layout.template };
    // Opening it is no edit: a default the definition lacks is not written here.
    this.model.replaceQuietly(layout.id, designer.layout, { declareDefault: false });
    this.giveWords(entry);
    entry.controller.setOptions({
      ...designer.builderOptions,
      localization: this.options.localization?.(),
      // The root's notes are the mode's (its condition); a widget's or an area's are
      // the designer's — whichever is current, since a form change swaps it (refreshTemplateComponents).
      notes: (edited, tree, componentId) =>
        componentId === tree.id
          ? entry.notes(edited, tree, componentId)
          : (entry.template?.notesFor(edited, tree, componentId) ?? []),
      problems: (edited, tree, componentId) => entry.template?.problemsFor(edited, tree, componentId) ?? []
    });
    refreshReported(entry);
    entry.viewer?.setDocument(inspected?.info, inspected?.bytes);
    if (problem !== undefined) {
      entry.failed = true;
    }
    this.sayTemplate(entry, layout.template, inspected?.info, problem);
    syncTemplateViewer(entry, () => this.formIds());
    this.syncControls();
    this.options.onReady?.({ layout: designer.layout });
  }

  /** What a populated form's status line says of its PDF as it stands: what was read of it, why it could not be, or that it waits to be. */
  private sayTemplate(
    entry: LayoutEntry,
    template: PdfTemplateSource,
    info: PdfTemplateInfo | undefined,
    problem?: string
  ): void {
    const words = this.words();
    const { name } = template;
    const provenance = templateProvenance(template, words);
    if (problem !== undefined) {
      setStatus(entry, this.text("pdf.status.failed", { name, provenance, problem }), "error");
    } else {
      setStatus(
        entry,
        info ? inspectionSummary(info, template, words) : this.text("pdf.status.waiting", { name, provenance })
      );
    }
  }

  /**
   * Shows what the page holds: a populated form's pages in the sheet's place, the sheet for a
   * custom layout, and with no layout at all the empty state.
   */
  private applyView(): void {
    const context = this.context;
    if (!context) {
      return;
    }
    const selected = this.model.selected();
    if (!selected) {
      context.showCanvasSurface(this.emptySurface());
      return;
    }
    if (this.chunkFailure !== undefined && !this.chunk) {
      context.showCanvasSurface(this.failedSurface());
      return;
    }
    const entry = this.entries.get(selected.id);
    // The page viewer zooms itself; the canvas bar's zoom tools drive it.
    const viewer = selected.kind === "template" && entry?.kind === "template" ? entry.viewer : undefined;
    context.showCanvasSurface(
      selected.kind === "template" && entry?.kind === "template" ? entry.surface : undefined,
      // A template's page viewer is tryable too: its Try it draws the form in its place.
      viewer ? { zoom: (to) => viewer.zoom(to), zoomable: true, tryable: true } : undefined
    );
  }

  private layoutName(layout: PdfLayoutDocument): string {
    return pdfLayoutLabel(layout, this.locale(), this.textSources());
  }

  /** The card a layout shows when the designer's chunk would not load: the shell's failed card, with Retry. */
  private failedSurface(): HTMLElement {
    if (!this.failedEl) {
      const element = document.createElement("div");
      element.className = "logic-state";
      element.setAttribute("role", "alert");
      element.addEventListener("click", (event) => {
        if (!(event.target as HTMLElement | null)?.closest("[data-pdf-retry]")) {
          return;
        }
        this.chunkFailure = undefined;
        void this.ensureFresh().then(() => this.applyView());
      });
      this.failedEl = element;
    }
    this.failedEl.innerHTML = `<p><strong>${esc(this.text("shell.load.failed.layouts"))}</strong></p><p>${esc(this.text("shell.load.check"))}</p><button type="button" class="btn" data-pdf-retry>${esc(this.text("shell.load.retry"))}</button>`;
    return this.failedEl;
  }

  /** The empty state: what a download prints without a layout, and the add popover under its button. */
  private emptySurface(): HTMLElement {
    if (!this.emptyEl) {
      const element = document.createElement("div");
      element.className = "empty-state is-page";
      element.setAttribute("data-pdf-empty", "");
      element.addEventListener("click", (event) => {
        const button = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-pdf-empty-add]");
        if (button) {
          this.openAdd(button);
        }
      });
      this.emptyEl = element;
    }
    // Worded each time it is shown, so a builder language switched since reads; drawn again only when the words moved.
    const html = `
        <h2>${esc(this.text("pdf.empty.title"))}</h2>
        <p>${esc(this.text("pdf.empty.body"))}</p>
        <p>${esc(this.text("pdf.empty.hint"))}</p>
        <button type="button" class="btn primary" data-pdf-empty-add>${esc(this.text("pdf.empty.add"))}</button>`;
    if (this.emptyHtml !== html) {
      this.emptyEl.innerHTML = html;
      this.emptyHtml = html;
    }
    return this.emptyEl;
  }

  private syncControls(): void {
    const canExecute = this.executor.canExecute();
    const selected = this.model.selected();
    const entry = selected ? this.entries.get(selected.id) : undefined;
    const populated =
      selected?.kind === "template" && entry?.kind === "template" && entry.template?.inspection !== undefined;
    // A PDF with no fields has nothing to suggest for or to create from; its summary line already says so.
    const hasFields = populated && (entry.template?.inspection?.fields.length ?? 0) > 0;
    this.suggestButtonEl.hidden = !hasFields;
    this.createFieldsButtonEl.hidden = !(hasFields && this.options.form?.() !== undefined);
    // Worded on every sync, so a builder language switched since reads in the next state change.
    this.suggestButtonEl.textContent = this.text("pdf.bar.suggest");
    this.suggestButtonEl.title = this.text("pdf.bar.suggest.title");
    this.createFieldsButtonEl.textContent = this.text("pdf.bar.createFields");
    this.createFieldsButtonEl.title = this.text("pdf.bar.createFields.title");
    this.previewButtonEl.disabled = !canExecute || this.preview.busy;
    this.previewButtonEl.textContent = this.text(this.preview.busy ? "pdf.bar.rendering" : "pdf.bar.preview");
    let previewTitle: BuilderTextKey;
    if (!canExecute) {
      previewTitle = "pdf.bar.preview.noExecutor";
    } else if (selected) {
      previewTitle = "pdf.bar.preview.layout";
    } else {
      previewTitle = "pdf.bar.preview.derived";
    }
    this.previewButtonEl.title = this.text(previewTitle);
    this.notifyDocuments();
    // The Form panel's PDF group redraws when what it says in words moved.
    const settings = this.conditionsSignature();
    if (settings !== this.settingsSignature) {
      this.settingsSignature = settings;
      this.settingsListeners.notify();
    }
  }
}

/** The PDF designer as a builder mode: register it with `<datum-builder>.addMode()`. */
export function createPdfBuilderMode(options: PdfBuilderModeOptions): PdfBuilderMode {
  return new PdfBuilderModeImpl(options);
}

/**
 * The layouts' block `current` with the change a history step made `from` one state `to`
 * another carried onto it: exactly `to` while the block still stands as `from` did, else the
 * layouts the step touched are changed, added (each after the nearest layout before it in `to`
 * that is there) or removed, matched by `id`, and the rest is kept.
 */
function carryPdfBlock(current: PdfConfiguration, from: PdfConfiguration, to: PdfConfiguration): PdfConfiguration {
  if (sameData(current, from)) {
    return structuredClone(to);
  }
  const carried = carryChange(current, from, to) as PdfConfiguration;
  const layouts = carryMembership(pdfLayoutsOf(carried), pdfLayoutsOf(from), pdfLayoutsOf(to));
  return { ...carried, layouts: layouts as PdfLayoutDocument[] };
}
