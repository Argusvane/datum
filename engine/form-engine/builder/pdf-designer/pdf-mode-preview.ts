/**
 * The PDF mode's Preview: the dialog the bar's Preview PDF, Try it's Preview PDF and the
 * browser-assistant tools share, one render at a time, mounted into the shell's root when asked
 * for from another workspace, opened without focus for an assistant while the person is busy
 * elsewhere, and focus given back to what opened it when it closes.
 */
import { setRootStyles } from "../../render/web-component/root-styles.js";
import { resolvePdfPageSetup, type PdfConfiguration, type PdfLayoutDocument } from "../../core/schema/pdf-layout.js";
import type { RenderableRuntime } from "../../render/core/runtime-render-bridge.js";
import type { RenderFormPdfResult } from "../../render/pdf/pdf-service.js";
import { deepActiveElement } from "../deep-active-element.js";
import { hold, holds } from "../held.js";
import type { BuilderTextOptions } from "../logic/builder-texts.js";
import { builderText } from "./pdf-mode-texts-en.js";
import { MODAL_INSET, followModalBox } from "../web-component/shared/modal-place.js";
import type { PdfPreviewReport, PdfPreviewReportOptions } from "./pdf-builder-mode-types.js";
import type { PdfDesignerModule } from "./pdf-designer-loader.js";
import type { PreviewDialog } from "./pdf-designer-panels.js";
import type { PdfModeModel } from "./pdf-mode-model.js";
import { PDF_DESIGNER_PANEL_STYLES } from "./pdf-panel-styles.js";

/** The mode's own chrome: the Preview button on the bar, the template surface, the dialogs. */
export const PDF_BUILDER_MODE_STYLES = `
  ${PDF_DESIGNER_PANEL_STYLES}
  /*
   * The preview a browser assistant opened while the person was busy elsewhere:
   * not modal, so it takes no focus and leaves the page live, yet sits where the modal one does,
   * over the shell, not in the flow of the shadow root it was appended to.
   */
  dialog.dpd[data-preview-quiet] { position: fixed; inset: ${MODAL_INSET}; z-index: var(--db-z-popover); }
`;

/** What one preview is asked for. */
export interface PreviewRequest {
  runtime: RenderableRuntime | undefined;
  /** No layout by name: the answers choose, as a download that names none. */
  byAnswers: boolean;
  layoutId?: string | undefined;
  /** The shell's root the dialog goes into while the mode is not on the page. */
  root?: ShadowRoot | undefined;
  /** How many answers were typed; absent, the runtime's dirty keys. */
  typed?: number | undefined;
  /** An assistant's preview: while the person's focus is elsewhere, or the shell is inert, it takes no focus. */
  quietFocus?: boolean | undefined;
}

/** What {@link PdfModePreview} reads of the mode it serves. */
export interface PdfModePreviewHost {
  /** The mode's id: the key of the styles the dialog takes into another root. */
  modeId: string;
  model: PdfModeModel;
  /** The Preview button follows whether a preview is being made. */
  syncControls: () => void;
  /** The designer's chunk, which draws the dialog. */
  ensureChunk: () => Promise<PdfDesignerModule>;
  renderPdf: (options: {
    layoutId?: string | undefined;
    runtime?: RenderableRuntime | undefined;
    byAnswers?: boolean | undefined;
  }) => Promise<RenderFormPdfResult>;
  /** The layout on the page as it stands. */
  currentLayout: () => PdfLayoutDocument | undefined;
  layoutName: (layout: PdfLayoutDocument) => string;
  words: () => BuilderTextOptions;
  /** The root the mode was last given. */
  root: () => ShadowRoot | undefined;
  /** The dialog could not be drawn because the designer's chunk would not load: said on the canvas, with Retry. */
  chunkFailed: (error: unknown, message: string) => void;
  /** The bar's Preview PDF: focus goes back to it when the dialog closes. */
  previewButton: HTMLElement;
}

/** The preview dialog of one PDF mode. */
export class PdfModePreview {
  /** The dialog's element, one of the mode's overlays. */
  public readonly element: HTMLDialogElement;
  /** The dialog over {@link element}, made by the mode once the designer's chunk is in. */
  public dialog: PreviewDialog | undefined;
  /** Where focus goes when the dialog closes: Try it's Preview PDF, or the bar's. */
  private origin: "bar" | "try" = "bar";
  private making = false;
  private readonly host: PdfModePreviewHost;

  constructor(host: PdfModePreviewHost) {
    this.host = host;
    const element = document.createElement("dialog");
    element.setAttribute("data-preview-dialog", "");
    // A preview an assistant opened without focus (`showWithoutFocus`) is an ordinary one once closed.
    element.addEventListener("close", () => element.removeAttribute("data-preview-quiet"));
    this.element = element;
  }

  /** Whether a preview is being made. */
  public get busy(): boolean {
    return this.making;
  }

  /** A preview the person asked for, from the bar or from Try it: focus goes back there when it closes. */
  public open(
    origin: "bar" | "try",
    request: PreviewRequest
  ): Promise<PdfPreviewReport | { error: string; busy?: true }> {
    this.origin = origin;
    return this.show(request);
  }

  /** See `PdfBuilderMode.previewReport`. */
  public async report(
    options: PdfPreviewReportOptions = {}
  ): Promise<PdfPreviewReport | { error: string; busy?: true }> {
    if (this.making) {
      return { error: "A preview is being made already.", busy: true };
    }
    // A preview already open (Try it's, say) is refilled: closing it still goes back where the person opened it.
    if (!(this.element.open || this.element.hasAttribute("open"))) {
      this.origin = "bar";
    }
    const root = options.root ?? this.host.root();
    return this.show({
      runtime: options.runtime,
      // No layout named: the answers choose, as a download that names none.
      byAnswers: options.layoutId === undefined,
      ...(options.layoutId !== undefined ? { layoutId: options.layoutId } : {}),
      ...(root ? { root } : {}),
      quietFocus: true
    });
  }

  public close(): void {
    this.dialog?.close();
  }

  /** The mode is gone: so is a dialog mounted into the shell's root by a Preview PDF from another workspace. */
  public detach(): void {
    const root = this.element.getRootNode();
    this.element.remove();
    if (root instanceof ShadowRoot) {
      setRootStyles(root, `mode-preview:${this.host.modeId}`, undefined);
    }
  }

  /** Focus returns to what opened the preview (the Try panel re-renders, so it is looked up afresh). */
  public restoreFocus(): void {
    this.host.syncControls();
    const root = this.element.getRootNode();
    const tryButton =
      this.origin === "try" && root instanceof ShadowRoot
        ? root.querySelector("datum-builder-canvas")?.shadowRoot?.querySelector<HTMLElement>("[data-try-pdf]")
        : undefined;
    (tryButton ?? this.host.previewButton).focus();
  }

  /**
   * Renders and shows the preview dialog, and says what it rendered; one at a time, shared by the
   * bar's button, Try it's Preview PDF and the browser-assistant tools' (`previewReport`).
   * `quietFocus`: while the person's focus is elsewhere, or the shell is inert, the dialog opens
   * without taking it (`opensQuietly`).
   */
  private async show(request: PreviewRequest): Promise<PdfPreviewReport | { error: string; busy?: true }> {
    if (this.making) {
      return { error: "A preview is being made already.", busy: true };
    }
    const { runtime, byAnswers, layoutId, root, typed } = request;
    const host = this.host;
    // From another workspace this mode is not on the page and its overlays are not mounted: the
    // dialog (and the styles it needs) go into the shell's root the caller names, and stay there
    // closed until the mode is activated, when the shell moves them into place.
    const dialogEl = this.element;
    if (root && !dialogEl.isConnected) {
      setRootStyles(root, `mode-preview:${host.modeId}`, PDF_BUILDER_MODE_STYLES);
      root.append(dialogEl);
    }
    if (request.quietFocus && !dialogEl.isConnected) {
      // A preview the person would not see is no preview: the caller is told, nothing renders.
      return { error: "The preview dialog is not on the page." };
    }
    this.making = true;
    host.syncControls();
    // The dialog shows the preview where it was asked for: taken off the page meanwhile (the
    // workspace left, the mode removed), it shows nothing, and the preview is dropped.
    const shown = hold(holds(() => dialogEl.isConnected));
    try {
      // The dialog is the chunk's: a Preview before any layout opened brings it in first.
      await host.ensureChunk();
      const result = await host.renderPdf({ runtime, byAnswers, ...(layoutId !== undefined ? { layoutId } : {}) });
      if (!shown()) {
        return { error: "The preview dialog is not on the page." };
      }
      // Named by the layout rendered: the page may have opened another while it rendered.
      const current = byAnswers || layoutId !== undefined ? undefined : host.currentLayout();
      const layout =
        current?.id === result.layoutId
          ? current
          : host.model.layouts.find((candidate) => candidate.id === result.layoutId);
      const show = (): void =>
        this.dialog?.show(result, {
          layoutName: layout ? host.layoutName(layout) : undefined,
          paper: layout?.kind === "generated" ? paperName(layout, host.words()) : undefined,
          // Typed answers only: the host's sample values and calculated ones are not the author's.
          answers: typed ?? (runtime ? typedAnswers(runtime) : 0),
          // A layout named that is not the open one is said by its name, as one the answers chose.
          byAnswers: byAnswers || result.layoutId !== host.model.selected()?.id
        });
      if (this.opensQuietly(request.quietFocus)) {
        this.showWithoutFocus(show);
      } else {
        this.showModally(show);
      }
      return previewReportOf(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (this.dialog) {
        if (!shown()) {
          return { error: message };
        }
        if (this.opensQuietly(request.quietFocus)) {
          this.showWithoutFocus(() => this.dialog?.showError(message));
        } else {
          this.showModally(() => this.dialog?.showError(message));
        }
      } else {
        // The dialog is the chunk's and the chunk is not in: said where the author is looking, with Retry on the canvas.
        host.chunkFailed(error, message);
      }
      return { error: message };
    } finally {
      this.making = false;
      host.syncControls();
    }
  }

  /**
   * Whether an assistant's preview (`quietFocus`) opens without focus: while the
   * person's focus is elsewhere, and while the shell is inert (an assistant session) — a modal
   * dialog there would make the whole page inert under it, the session banner's Stop included,
   * whoever had focus. The person's own previews always open modal.
   */
  private opensQuietly(quietFocus: boolean | undefined): boolean {
    return quietFocus === true && (focusIsElsewhere(this.element) || underInert(this.element));
  }

  /**
   * The dialog opened as the person's Preview opens it: modal, taking focus. One the assistant
   * opened quietly is closed first, so it opens modal now.
   */
  private showModally(show: () => void): void {
    const dialogEl = this.element;
    if (dialogEl.hasAttribute("data-preview-quiet")) {
      dialogEl.removeAttribute("data-preview-quiet");
      if (dialogEl.open || dialogEl.hasAttribute("open")) {
        if (typeof dialogEl.close === "function") {
          dialogEl.close();
        } else {
          dialogEl.removeAttribute("open");
        }
      }
    }
    show();
  }

  /**
   * The dialog opened for the browser-assistant tools while the person's focus is elsewhere
   *: not modal, so nothing on the page goes inert under the person,
   * placed where the modal one sits (`data-preview-quiet`), and focus left where it was. It is
   * opened by its `open` attribute, never `show()`: a browser's `show()` runs the dialog focusing
   * steps, and focus taken and given back still blurs the person's control (a rename box or an
   * inspector box commits on that blur, a composition ends). The chunk's `openDialog` then sees
   * it open and leaves it so. A dialog already open stays as it is.
   */
  private showWithoutFocus(show: () => void): void {
    const dialogEl = this.element;
    const before = deepActiveElement();
    if (!(dialogEl.open || dialogEl.hasAttribute("open"))) {
      dialogEl.setAttribute("data-preview-quiet", "");
      dialogEl.setAttribute("open", "");
      // Not modal, yet over the builder's box as the modal one is.
      followModalBox(dialogEl);
    }
    // Open already: the chunk's show() fills it and leaves it open as it is.
    show();
    // Nothing above moves focus; should anything do so, it goes back.
    const after = deepActiveElement();
    if (after === before) {
      return;
    }
    if (before instanceof HTMLElement && before !== document.body && before.isConnected) {
      before.focus({ preventScroll: true });
    } else if (after instanceof HTMLElement && dialogEl.contains(after)) {
      after.blur();
    }
  }
}

/**
 * A runtime handed in by Try it is the canvas's preview runtime, which holds no
 * layouts while this mode is registered (it is the one that edits them): it is read through a
 * view that answers `pdfConfiguration` with the layouts as edited here (`configuration`), so the
 * answers choose among them. A runtime that already names a configuration is left alone. What the
 * canvas's runtime lacks and the host's (`hostRuntime`) carries comes from there.
 */
export function runtimeWithLayouts(
  runtime: RenderableRuntime,
  configuration: PdfConfiguration,
  hostRuntime: () => RenderableRuntime
): RenderableRuntime {
  if (runtime.pdfConfiguration?.() !== undefined) {
    return runtime;
  }
  // The canvas's runtime lacks what the host's carries (the translations, the renditions, the
  // form id): the PDF it prints should match the bar's Preview PDF, so those come from there.
  const host = hostRuntime() as unknown as Record<string, unknown>;
  return new Proxy(runtime, {
    get: (target, property) => {
      if (property === "pdfConfiguration") {
        return () => configuration;
      }
      const value = Reflect.get(target, property, target) as unknown;
      if (
        value === undefined &&
        (property === "translationCatalog" ||
          property === "translations" ||
          property === "pdfRenditionSources" ||
          property === "formId")
      ) {
        const fromHost = host[property];
        return typeof fromHost === "function" ? (fromHost as (...args: unknown[]) => unknown).bind(host) : fromHost;
      }
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    }
  });
}

/** The paper of a custom layout in words ("Letter", "A4 landscape"); a custom size reads as such. */
export function paperName(layout: PdfLayoutDocument, words: BuilderTextOptions): string | undefined {
  if (layout.kind !== "generated") {
    return undefined;
  }
  const setup = resolvePdfPageSetup((layout.root.configuration as { page?: unknown } | undefined)?.page);
  const size = typeof setup.size === "string" ? setup.size : builderText("pdf.paper.custom", undefined, words);
  return setup.orientation === "landscape" ? builderText("pdf.paper.landscape", { size }, words) : size;
}

/** What a preview rendered, as {@link PdfPreviewReport} says it: no bytes, no kernel message. */
function previewReportOf(result: RenderFormPdfResult): PdfPreviewReport {
  const report: PdfPreviewReport = {
    layoutId: result.layoutId,
    layoutChoice: result.layoutChoice,
    layoutKind: result.layoutKind,
    pageCount: result.pageCount,
    warnings: result.warnings.map((warning) =>
      warning.componentId !== undefined
        ? { code: warning.code, componentId: warning.componentId }
        : { code: warning.code }
    )
  };
  if (result.fields) {
    const filled = result.fields.filter((field) => field.status === "filled").length;
    report.fields = { filled, empty: result.fields.length - filled };
  }
  return report;
}

/**
 * Whether the person's focus is somewhere opening a dialog would take it from: the
 * browser's own panels or another window (the page lacks focus), or an element on the page other
 * than the dialog itself. Nothing focused on a focused page is not elsewhere.
 */
function focusIsElsewhere(dialog: HTMLElement): boolean {
  if (typeof document.hasFocus === "function" && !document.hasFocus()) {
    return true;
  }
  const active = deepActiveElement();
  return active !== null && active !== document.body && active !== document.documentElement && !dialog.contains(active);
}

/**
 * Whether an element sits in an inert subtree: an ancestor with `inert`, looked for across the
 * shadow roots it is in (the session's `inert` is on the builder element, the dialog in its shadow).
 */
function underInert(element: Element): boolean {
  for (let node: Element | null = element; node;) {
    if (node.hasAttribute("inert")) {
      return true;
    }
    const parent: Node | null = node.parentNode;
    node = parent instanceof ShadowRoot ? parent.host : node.parentElement;
  }
  return false;
}

/** How many answers were typed (not calculated, not the host's samples) into a runtime: its dirty keys. */
function typedAnswers(runtime: RenderableRuntime): number {
  const dirty = runtime.state().dirty as Iterable<string> | undefined;
  return dirty ? Array.from(dirty).filter((key) => !key.startsWith("@")).length : 0;
}
