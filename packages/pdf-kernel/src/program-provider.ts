/**
 * What the program's answers become for a caller, the same for every way of running it: a
 * provider says how one request is exchanged, and every operation is read here.
 */
import {
  PDF_ABI_VERSION,
  base64ToBytes,
  unwrapPdfResponse,
  type PdfCapabilities,
  type PdfCompleteRequest,
  type PdfCompleteResult,
  type PdfDocumentRequest,
  type PdfFillRequest,
  type PdfFillResult,
  type PdfInspectRequest,
  type PdfKernelRequest,
  type PdfKernelResponse,
  type PdfLayoutRequest,
  type PdfLayoutResult,
  type PdfRenderProvider,
  type PdfRenderRequest,
  type PdfRenderResult,
  type PdfSignRequest,
  type PdfSignResult,
  type PdfTemplateInfo,
  type PdfTimestampRequest,
  type PdfVerifyRequest,
  type PdfVerifyResult
} from "@argusvane/datum-engine/render";

export abstract class PdfProgramProvider implements PdfRenderProvider {
  public abstract readonly id: string;
  public readonly abiVersion = PDF_ABI_VERSION;

  /** One request to the program and its answer, a refusal included. */
  protected abstract exchange(request: PdfKernelRequest): PdfKernelResponse | Promise<PdfKernelResponse>;

  // The operations are the instance's own properties, so a caller may spread a provider or pass one operation on.

  public readonly render = async (request: PdfRenderRequest): Promise<PdfRenderResult> => {
    const response = unwrapPdfResponse(await this.exchange(request));
    if (response.op !== "render") {
      throw new Error(`Unexpected response op ${response.op}`);
    }
    return {
      bytes: base64ToBytes(response.bytes),
      pageCount: response.pageCount,
      pages: response.pages,
      warnings: response.warnings,
      providerId: this.id,
      ...(response.pdfa ? { pdfa: response.pdfa } : {}),
      ...(response.attachments ? { attachments: response.attachments } : {}),
      ...(response.signing ? { signing: response.signing } : {})
    };
  };

  public readonly layout = async (request: PdfLayoutRequest): Promise<PdfLayoutResult> => {
    const response = unwrapPdfResponse(await this.exchange(request));
    if (response.op !== "layout") {
      throw new Error(`Unexpected response op ${response.op}`);
    }
    return { pages: response.pages, warnings: response.warnings };
  };

  public readonly fill = async (request: PdfFillRequest): Promise<PdfFillResult> => {
    const response = unwrapPdfResponse(await this.exchange(request));
    if (response.op !== "fill") {
      throw new Error(`Unexpected response op ${response.op}`);
    }
    return {
      bytes: base64ToBytes(response.bytes),
      pageCount: response.pageCount,
      pages: [],
      fields: response.fields,
      ...(response.areas ? { areas: response.areas } : {}),
      warnings: response.warnings,
      providerId: this.id,
      ...(response.pdfa ? { pdfa: response.pdfa } : {}),
      ...(response.attachments ? { attachments: response.attachments } : {}),
      ...(response.signing ? { signing: response.signing } : {})
    };
  };

  public readonly inspect = async (request: PdfInspectRequest): Promise<PdfTemplateInfo> => {
    const response = unwrapPdfResponse(await this.exchange(request));
    if (response.op !== "inspect") {
      throw new Error(`Unexpected response op ${response.op}`);
    }
    return response.info;
  };

  public readonly document = async (request: PdfDocumentRequest) => {
    const response = unwrapPdfResponse(await this.exchange(request));
    if (response.op !== "document") {
      throw new Error(`Unexpected response op ${response.op}`);
    }
    return {
      bytes: base64ToBytes(response.bytes),
      pageCount: response.pageCount,
      pages: response.pages,
      warnings: response.warnings,
      providerId: this.id,
      ...(response.fields ? { fields: response.fields } : {}),
      ...(response.areas ? { areas: response.areas } : {}),
      ...(response.pdfa ? { pdfa: response.pdfa } : {}),
      ...(response.attachments ? { attachments: response.attachments } : {}),
      ...(response.signing ? { signing: response.signing } : {}),
      // Which layout printed and how it was chosen.
      ...(response.layoutId !== undefined ? { layoutId: response.layoutId } : {}),
      ...(response.layoutKind ? { layoutKind: response.layoutKind } : {}),
      ...(response.layoutChoice ? { layoutChoice: response.layoutChoice } : {})
    };
  };

  public readonly sign = async (request: PdfSignRequest): Promise<PdfSignResult> => {
    const response = unwrapPdfResponse(await this.exchange(request));
    if (response.op !== "sign") {
      throw new Error(`Unexpected response op ${response.op}`);
    }
    return {
      bytes: base64ToBytes(response.bytes),
      signing: response.signing,
      warnings: response.warnings,
      providerId: this.id
    };
  };

  public readonly complete = async (request: PdfCompleteRequest): Promise<PdfCompleteResult> => {
    const response = unwrapPdfResponse(await this.exchange(request));
    if (response.op !== "complete") {
      throw new Error(`Unexpected response op ${response.op}`);
    }
    return {
      bytes: base64ToBytes(response.bytes),
      field: response.field,
      cms: response.cms,
      timestamped: response.timestamped,
      providerId: this.id
    };
  };

  public readonly timestampRequest = async (request: PdfTimestampRequest): Promise<Uint8Array> => {
    const response = unwrapPdfResponse(await this.exchange(request));
    if (response.op !== "timestampRequest") {
      throw new Error(`Unexpected response op ${response.op}`);
    }
    return base64ToBytes(response.request);
  };

  public readonly verify = async (request: PdfVerifyRequest): Promise<PdfVerifyResult> => {
    const response = unwrapPdfResponse(await this.exchange(request));
    if (response.op !== "verify") {
      throw new Error(`Unexpected response op ${response.op}`);
    }
    return {
      signatures: response.signatures,
      attachments: response.attachments,
      warnings: response.warnings,
      ...(response.documentId !== undefined ? { documentId: response.documentId } : {}),
      providerId: this.id
    };
  };

  public readonly capabilities = async (): Promise<PdfCapabilities> => {
    const response = unwrapPdfResponse(await this.exchange({ abi: PDF_ABI_VERSION, op: "capabilities" }));
    if (response.op !== "capabilities") {
      throw new Error(`Unexpected response op ${response.op}`);
    }
    return { abi: response.abi, kernelVersion: response.kernelVersion };
  };
}
