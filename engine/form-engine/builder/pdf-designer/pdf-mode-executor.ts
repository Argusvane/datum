/**
 * The PDF mode's executor: the kernel that renders previews and inspects PDFs, given up front or
 * as a loader run on first use, and what it has read of each populated form's PDF, kept so a tab
 * visited again is not read again and a render can hand over an upload the host has not saved.
 */
import type { PdfTemplateInfo } from "../../render/pdf/pdf-abi.js";
import {
  BASE64_TEMPLATE_RESOLVER,
  buildPdfInspectRequest,
  type PdfTemplateResolver
} from "../../render/pdf/pdf-provider.js";
import type { PdfTemplateSource } from "../../core/schema/pdf-layout.js";
import { hold } from "../held.js";
import { sameTemplate } from "./pdf-template-source.js";
import type { PdfBuilderModeSupport, PdfBuilderModeSupportSource } from "./pdf-builder-mode-types.js";

/** What the kernel said about one PDF, kept so a tab visited again is not read again. */
export interface Inspected {
  source: PdfTemplateSource;
  bytes: Uint8Array;
  info: PdfTemplateInfo;
}

/** What {@link PdfModeExecutor} reads of the mode it serves. */
export interface PdfModeExecutorHost {
  /** The executor came in: the controls that need it follow. */
  syncControls: () => void;
  onError: (message: string, cause?: unknown) => void;
  /** The host's template resolver, read live. */
  templates: () => PdfTemplateResolver | undefined;
}

/** The PDF executor of one PDF mode, and its readings of the populated forms' PDFs. */
export class PdfModeExecutor {
  private value: PdfBuilderModeSupport | undefined;
  private loader: (() => Promise<PdfBuilderModeSupport>) | undefined;
  private loading: Promise<PdfBuilderModeSupport> | undefined;
  private readonly inspections: Inspected[] = [];
  private readonly host: PdfModeExecutorHost;

  constructor(host: PdfModeExecutorHost) {
    this.host = host;
  }

  /** The executor as assigned: the one in hand, else its loader. */
  public get source(): PdfBuilderModeSupportSource | undefined {
    return this.value ?? this.loader;
  }

  /** Takes another executor, or a loader for one; a load under way for the one before is no longer waited on. */
  public assign(value: PdfBuilderModeSupportSource | undefined): void {
    if (typeof value === "function") {
      this.value = undefined;
      this.loader = value;
    } else {
      this.value = value;
      this.loader = undefined;
    }
    this.loading = undefined;
  }

  /** Whether there is something to render and read PDFs with, in hand or to load. */
  public canExecute(): boolean {
    return this.value !== undefined || this.loader !== undefined;
  }

  public ensure(): Promise<PdfBuilderModeSupport> {
    if (this.value) {
      return Promise.resolve(this.value);
    }
    const loader = this.loader;
    if (!loader) {
      return Promise.reject(new Error("No PDF executor: assign the mode's support"));
    }
    // The host may assign another executor while this one loads: the newer one is kept, and a
    // failure of this one is no longer the mode's to report.
    const ticket = hold(() => this.loader);
    this.loading ??= loader().then(
      (support) => {
        if (ticket()) {
          this.value = support;
          this.host.syncControls();
        }
        return support;
      },
      (error: unknown) => {
        if (ticket()) {
          this.loading = undefined;
          this.host.onError("The PDF executor could not load", error);
        }
        throw error;
      }
    );
    return this.loading;
  }

  public inspectionFor(source: PdfTemplateSource): Inspected | undefined {
    return this.inspections.find((entry) => sameTemplate(entry.source, source));
  }

  /** The kernel's reading of a PDF, once per PDF: its bytes are kept for the pages and the preview. */
  public async inspect(source: PdfTemplateSource): Promise<Inspected> {
    const cached = this.inspectionFor(source);
    if (cached) {
      return cached;
    }
    const support = await this.ensure();
    if (!support.provider.inspect) {
      throw new Error("This PDF provider cannot inspect templates");
    }
    const bytes = await (this.host.templates() ?? BASE64_TEMPLATE_RESOLVER).resolve(source);
    const info = await support.provider.inspect(buildPdfInspectRequest(bytes));
    const inspected = { source, bytes, info };
    this.inspections.push(inspected);
    return inspected;
  }

  /**
   * The templates a render resolves from: a PDF the kernel has already read is handed over as
   * bytes (an upload not yet saved by the host resolves nowhere else), whichever layout the
   * render turns out to print — a render by the answers cannot know it beforehand — and anything
   * else, such as a hosted upload the fill attaches, goes to the host's resolver.
   */
  public templateResolver(): PdfTemplateResolver | undefined {
    const host = this.host.templates();
    if (this.inspections.length === 0) {
      return host;
    }
    const fallback: PdfTemplateResolver = host ?? BASE64_TEMPLATE_RESOLVER;
    return {
      ...fallback,
      resolve: (source) => {
        const held = this.inspectionFor(source);
        return held ? Promise.resolve(held.bytes) : fallback.resolve(source);
      }
    };
  }
}
