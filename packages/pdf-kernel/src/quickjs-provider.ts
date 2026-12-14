/**
 * The PDF provider over QuickJS-WASM: the bundled program evaluated in a sandboxed runtime
 * under the document profile, every request crossing as ABI-canonical JSON. What a browser or
 * Node host uses to prove, in its own process, exactly what a JVM or .NET host will get from the
 * same program — the parity suite holds the two providers to identical bytes.
 *
 * Every call runs in a sandbox of its own: a WebAssembly instance of the engine made for it (its
 * own linear memory), a runtime and a context, the program and the modules evaluated afresh, all
 * dropped when the call ends. A request is the caller's bytes (a PDF to verify or inspect), so
 * nothing one call left in the runtime (state, a grown memory, a runtime a host-side error
 * unwound through) reaches the next. `create` builds the first sandbox, to prove the program and
 * the modules load, and that one serves the first call. The price is paid on the calling thread
 * at every call: the WebAssembly instance is a few milliseconds, evaluating the 1.2 MB program is
 * the rest, about 270 ms under Node on a quiet machine.
 */
import { kernelStableStringify } from "@argusvane/datum-engine";
import { PdfKernelError, type PdfKernelRequest, type PdfKernelResponse } from "@argusvane/datum-engine/render";
import {
  DOCUMENT_PROFILE,
  QuickJsExecutionError,
  assertRequestWithinLimits,
  createQuickJsProgramHost,
  type QuickJsProgramHost,
  type QuickJsProgramLimits
} from "@argusvane/datum-quickjs-wasm-host";
import { PdfProgramProvider } from "./program-provider.js";

export const QUICKJS_PDF_PROVIDER_ID = "datum-pdf-kernel-quickjs";

export interface QuickJsPdfProviderOptions {
  /** The program's text. Default: `dist/datum-pdf.program.js` beside this package. */
  program?: string;
  /** Where to read the program from when `program` is not given (a path in Node, a URL elsewhere). */
  programUrl?: string;
  limits?: Partial<QuickJsProgramLimits>;
  /** Plugin modules (ES2020 expressions evaluating to `{ pdfRenditions: [...] }`), registered at startup. */
  modules?: string[];
}

function isNode(): boolean {
  const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
  return typeof proc?.versions?.node === "string";
}

/** The bundled program's text, read from disk in Node or fetched elsewhere. */
export async function loadPdfProgram(location?: string): Promise<string> {
  if (isNode() && (!location || !/^https?:/.test(location))) {
    const fs = await import("node:fs/promises");
    const { fileURLToPath } = await import("node:url");
    // The href, not the URL object: under a DOM test environment `URL` is the DOM's class, which Node's path conversion refuses.
    let path: string;
    if (!location) {
      path = fileURLToPath(new URL("../dist/datum-pdf.program.js", import.meta.url).href);
    } else {
      path = location.startsWith("file:") ? fileURLToPath(location) : location;
    }
    return fs.readFile(path, "utf8");
  }
  const url = location ?? new URL("../dist/datum-pdf.program.js", import.meta.url).href;
  const fetchImpl = (globalThis as { fetch?: typeof fetch }).fetch;
  if (!fetchImpl) {
    throw new Error("Cannot load the PDF program: no file system and no fetch");
  }
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Cannot load the PDF program from ${url}: ${response.status}`);
  }
  return response.text();
}

function toKernelError(error: unknown): never {
  if (error instanceof QuickJsExecutionError) {
    throw new PdfKernelError("internal", `QuickJS ${error.code}: ${error.message}`);
  }
  throw error;
}

export class QuickJsPdfProvider extends PdfProgramProvider {
  public readonly id = QUICKJS_PDF_PROVIDER_ID;

  /** The sandbox `create` built and no call has run in yet; taken (and cleared) by the first call. */
  private prepared: QuickJsProgramHost | undefined;
  private disposed = false;

  private constructor(
    private readonly program: string,
    private readonly modules: readonly string[],
    private readonly limits: QuickJsProgramLimits,
    prepared: QuickJsProgramHost
  ) {
    super();
    this.prepared = prepared;
  }

  public static async create(options: QuickJsPdfProviderOptions = {}): Promise<QuickJsPdfProvider> {
    const program = options.program ?? (await loadPdfProgram(options.programUrl));
    const limits: QuickJsProgramLimits = { ...DOCUMENT_PROFILE, ...(options.limits ?? {}) };
    const modules = [...(options.modules ?? [])];
    return new QuickJsPdfProvider(program, modules, limits, await QuickJsPdfProvider.sandbox(program, modules, limits));
  }

  /** One sandbox over a WebAssembly instance of its own, the program and the modules evaluated in it. */
  private static async sandbox(
    program: string,
    modules: readonly string[],
    limits: QuickJsProgramLimits
  ): Promise<QuickJsProgramHost> {
    const host = await createQuickJsProgramHost({ limits, ownModule: true });
    try {
      host.evaluate(program, "datum-pdf.program.js");
      for (const [index, module] of modules.entries()) {
        host.evaluate(`globalThis.__datum_pdf_register((${module}));`, `pdf-module-${index + 1}`);
      }
      return host;
    } catch (error) {
      host.dispose();
      throw error;
    }
  }

  protected async exchange(request: PdfKernelRequest): Promise<PdfKernelResponse> {
    if (this.disposed) {
      throw new PdfKernelError("internal", "The QuickJS PDF provider is disposed");
    }
    let host = this.prepared;
    this.prepared = undefined;
    try {
      const argument = kernelStableStringify(request);
      // Refused before a sandbox is built for it.
      assertRequestWithinLimits(argument, this.limits);
      host ??= await QuickJsPdfProvider.sandbox(this.program, this.modules, this.limits);
      return JSON.parse(host.call("__datum_pdf", argument)) as PdfKernelResponse;
    } catch (error) {
      return toKernelError(error);
    } finally {
      // A runtime a host-side error unwound through is left allocated by dispose; its instance goes with it.
      host?.dispose();
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.prepared?.dispose();
    this.prepared = undefined;
  }
}

export function createQuickJsPdfProvider(options: QuickJsPdfProviderOptions = {}): Promise<QuickJsPdfProvider> {
  return QuickJsPdfProvider.create(options);
}
