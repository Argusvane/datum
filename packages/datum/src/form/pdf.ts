/**
 * The PDFs of <datum-form>: the module that makes them (named by `pdf`, or the support a page
 * assigned), loaded for the first one, and the settings the renderer draws and signs them with.
 */
import type {
  AgentProvenance,
  DownloadPdfResult,
  FormFeature,
  PdfSignatureOptions,
  PdfSigner,
  PdfTemplateResolver,
  PdfUnknownComponentPolicy,
  RenderFormPdfOptions,
  RenderFormPdfResult
} from "@argusvane/datum-engine";

import type { DatumFormElement } from "../form-element.js";
import { loadPdfSupport, type PdfModuleIntegrity } from "../pdf-loader.js";
import { pdfServiceDependencies } from "../pdf-render.js";
import type { DatumPdfSupport } from "../pdf.js";
import { resolveElementPdfTheme } from "../support.js";

/** What {@link FormPdf} reads of the element it serves. */
export interface FormPdfHost {
  element: Pick<DatumFormElement, "renderer" | "themes" | "pdfTheme" | "formulaErrors" | "riskyPatterns"> & HTMLElement;
  /** The theme ids already warned about as unknown. */
  unresolvedThemes: Set<string>;
  allows: (feature: FormFeature) => boolean;
  ignoreLeftOut: (feature: FormFeature, asked: string) => void;
  leftOut: (feature: FormFeature, what: string) => Error;
  allowsSigning: (asked: string) => boolean;
  moduleOriginProblem: (name: "pdf", spec: string) => string | undefined;
  agentProvenance: (by: "agent" | "page") => AgentProvenance | undefined;
  reportChunkLoadFailure: (error: unknown) => void;
}

/** The element's PDF settings, under the names its `pdf...` properties give them, and what makes a PDF of them. */
export class FormPdf {
  public support: DatumPdfSupport | undefined;
  public templates: PdfTemplateResolver | undefined;
  public unknownComponents: PdfUnknownComponentPolicy | undefined;
  public signer: PdfSigner | undefined;
  public signature: PdfSignatureOptions | undefined;
  /** Where the module is; {@link setSpec} sets it. */
  public spec: string | undefined;
  /** The hashes the module and its fonts are held to; {@link setPin} sets them. */
  public pin: PdfModuleIntegrity = {};
  private load: Promise<DatumPdfSupport> | undefined;

  private readonly host: FormPdfHost;

  constructor(host: FormPdfHost) {
    this.host = host;
  }

  public setSpec(value: string | undefined): void {
    this.spec = value;
    this.load = undefined;
  }

  public setPin(key: keyof PdfModuleIntegrity, value: string | undefined): void {
    this.pin = {
      ...this.pin,
      [key]: typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
    };
    this.load = undefined;
  }

  /** A PDF can be asked for: a module is named, or its support assigned. */
  public get possible(): boolean {
    return this.spec !== undefined || Boolean(this.support);
  }

  public async render(options: RenderFormPdfOptions): Promise<RenderFormPdfResult> {
    await this.ensure();
    const result = await this.host.element.renderer?.renderPdf(options).catch((error: unknown) => this.fail(error));
    if (!result) {
      throw new Error("No form to render as a PDF");
    }
    return result;
  }

  public async download(options: RenderFormPdfOptions & { agent?: true }): Promise<DownloadPdfResult> {
    await this.ensure();
    const { agent, ...rest } = options;
    const provenance = this.host.agentProvenance(agent ? "agent" : "page");
    const result = await this.host.element.renderer
      ?.downloadPdf({
        ...rest,
        ...(agent ? { trigger: "agent" as const } : {}),
        ...(provenance !== undefined ? { agent: provenance } : {})
      })
      .catch((error: unknown) => this.fail(error));
    if (!result) {
      throw new Error("No form to render as a PDF");
    }
    return result;
  }

  /** Gives the renderer the PDF support and settings, or none when the form's features leave PDFs out. */
  public apply(): void {
    const renderer = this.host.element.renderer;
    if (!renderer) {
      return;
    }
    // The list leaves PDFs out: the renderer gets none of the PDF wiring, and what the
    // page set for it is ignored with one warning. formulaErrors and riskyPatterns are the
    // runtime's, not the PDF's, and stay.
    const pdf = this.host.allows("pdf");
    if (!pdf && (this.spec !== undefined || this.support !== undefined || this.host.element.pdfTheme !== undefined)) {
      this.host.ignoreLeftOut("pdf", "the pdf, pdfSupport and pdf-theme settings");
    }
    // The support and the element's settings map onto the PDF pipeline as `renderPdf(runtime)`
    // in datum-pdf.js maps them (pdf-render.ts), so the element and the function draw one document.
    const drawing = pdf
      ? pdfServiceDependencies(this.support, {
          theme: resolveElementPdfTheme(
            this.host.element,
            this.host.element.themes,
            this.host.element.pdfTheme,
            this.host.unresolvedThemes
          ),
          themes: this.host.element.themes.pdfLookup,
          templates: this.templates
        })
      : undefined;
    renderer.pdfProvider = drawing?.provider;
    renderer.pdfFonts = drawing?.fonts;
    renderer.pdfImages = drawing?.images;
    renderer.pdfTemplates = drawing?.templates;
    renderer.pdfTheme = drawing?.theme;
    renderer.pdfThemes = drawing?.themes;
    renderer.pdfUnknownComponents = pdf ? this.unknownComponents : undefined;
    renderer.formulaErrors = this.host.element.formulaErrors;
    renderer.riskyPatterns = this.host.element.riskyPatterns;
    const signs = pdf && this.host.allowsSigning("pdfSigner and pdfSignature");
    renderer.pdfSigner = signs ? this.signer : undefined;
    renderer.pdfSignature = signs ? this.signature : undefined;
  }

  /** A PDF that failed in the renderer: the PDF service chunk not arriving is told to the page, then the failure goes on to the caller. */
  private fail(error: unknown): never {
    this.host.reportChunkLoadFailure(error);
    throw error;
  }

  /** The PDF support, loading the module named by `pdf` the first time it is needed. */
  private async ensure(): Promise<DatumPdfSupport> {
    if (!this.host.allows("pdf")) {
      throw this.host.leftOut("pdf", "PDF rendering");
    }
    if (this.support) {
      return this.support;
    }
    if (this.spec === undefined) {
      throw new Error('No PDF support: set the "pdf" attribute (e.g. pdf="auto") or assign pdfSupport');
    }
    const refused = this.host.moduleOriginProblem("pdf", this.spec);
    if (refused !== undefined) {
      throw new Error(refused);
    }
    const load = (this.load ??= loadPdfSupport(this.spec, this.pin));
    let support: DatumPdfSupport;
    try {
      support = await load;
    } catch (error) {
      // A load that failed (a chunk that 404ed for a moment) is forgotten, so the next request asks again.
      if (this.load === load) {
        this.load = undefined;
      }
      // A module that is not there is told to the page as `datum-error`, as the
      // WebAuthn and server-validator chunks are; the caller still gets the rejection.
      this.host.reportChunkLoadFailure(error);
      throw error;
    }
    // A pdfSupport the page assigned while the module loaded is kept.
    const assigned = this.support as DatumPdfSupport | undefined;
    if (assigned) {
      return assigned;
    }
    this.support = support;
    this.apply();
    return this.support;
  }
}
