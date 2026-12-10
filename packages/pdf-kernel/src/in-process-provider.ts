/**
 * The provider a JS host uses: the program's own modules, called directly with
 * objects — no JSON, no sandbox. Byte-identical to the QuickJS provider by construction, which
 * the parity suite holds it to.
 */
import type { PdfKernelRequest, PdfKernelResponse, PdfRenderProvider } from "@argusvane/datum-engine/render";
import { PdfProgramProvider } from "./program-provider.js";
import { handlePdfRequest, registerPdfProgramModule } from "./program/entry.js";
import { installPdfProgramPolyfills } from "./program/polyfills.js";

export const IN_PROCESS_PDF_PROVIDER_ID = "datum-pdf-kernel";

export interface InProcessPdfProviderOptions {
  /** Plugin modules carrying `pdfRenditions`, registered before the first request. */
  modules?: unknown[];
}

class InProcessPdfProvider extends PdfProgramProvider {
  public readonly id = IN_PROCESS_PDF_PROVIDER_ID;

  protected exchange(request: PdfKernelRequest): PdfKernelResponse | Promise<PdfKernelResponse> {
    return handlePdfRequest(request);
  }
}

export function createInProcessPdfProvider(options: InProcessPdfProviderOptions = {}): PdfRenderProvider {
  installPdfProgramPolyfills();
  for (const module of options.modules ?? []) {
    registerPdfProgramModule(module);
  }
  return new InProcessPdfProvider();
}
