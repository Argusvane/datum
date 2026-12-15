/**
 * The validation sandbox of <datum-form>: the way to one (`wasm`, or the page's
 * `wasmValidationHost`), the module the element loads and keeps for a spec and a plugin list,
 * and what the runtime is built with so a submit runs in it.
 */
import type {
  FormFeature,
  FormRuntime,
  WasmAbiCheck,
  WasmPluginModule,
  WasmValidationHost
} from "@argusvane/datum-engine";

import { isChunkLoadError } from "../chunk-load-error.js";
import { DeferredWasmValidationHost, sameModules, type WasmLoad } from "../deferred-wasm-host.js";
import { WASM_ABI_CHECKS } from "../form-attributes.js";
import type {
  DatumFormWasmExternalData,
  DatumFormWasmExternalDataContext,
  DatumFormWasmHost,
  DatumFormWasmReadyDetail
} from "../form-element-types.js";
import type { FormRuntimeConfig } from "../runtime-factory.js";
import { emit, reportError } from "../support.js";
import { assignedHostAbiProblem, loadWasmValidationHost } from "../wasm-loader.js";

/** Absent `wasm-timeout`: fifteen seconds for the sandbox module to arrive. */
const DEFAULT_WASM_TIMEOUT_MS = 15000;

/** What {@link FormSandbox} reads of the element it serves. */
export interface FormSandboxHost {
  /** The element: what the sandbox reports is reported on it. */
  element: HTMLElement;
  /** The runtime bound now, if any. */
  runtime: () => FormRuntime | undefined;
  allows: (feature: FormFeature) => boolean;
  ignoreLeftOut: (feature: FormFeature, asked: string) => void;
  leftOut: (feature: FormFeature, what: string) => Error;
  /** Why the module `spec` names may not be imported now (see the element's `moduleOriginProblem`). */
  moduleOriginProblem: (name: "wasm", spec: string) => string | undefined;
  /** Asks for the runtime to be built again. */
  rebuild: () => void;
}

/** The element's sandbox: its settings, the page's host, and the module loaded from `wasm`. */
export class FormSandbox {
  /** `wasm`: where the sandbox module is. */
  public spec: string | undefined;
  /** The page's own sandbox, as assigned: a host or a promise of one. */
  public assigned: DatumFormWasmHost | undefined;
  /** The page's sandbox once it has arrived. */
  public arrived: WasmValidationHost | undefined;
  public plugins: WasmPluginModule[] = [];
  public externalData: DatumFormWasmExternalData | undefined;
  public abiCheck: WasmAbiCheck | undefined;
  public timeout: number | undefined;
  public integrity: string | undefined;
  /** The sandbox loaded from `wasm` for a spec and a plugin list; superseded by a change to either. */
  private load: WasmLoad | undefined;

  private readonly host: FormSandboxHost;

  constructor(host: FormSandboxHost) {
    this.host = host;
  }

  /** The sandbox in use: the page's, else the one loaded from `wasm`, once it has arrived. */
  public get inUse(): WasmValidationHost | undefined {
    return this.arrived ?? this.load?.ready;
  }

  /** `wasm` set: the loaded sandbox goes, and the runtime gains or loses its stage as need be. */
  public setSpec(value: string | undefined): void {
    const hadSandbox = this.has();
    this.spec = value;
    this.drop();
    this.settle(hadSandbox);
  }

  /** `wasmValidationHost` set: held to this element's ABI once it arrives, then the sandbox in use. */
  public assign(value: DatumFormWasmHost | undefined): void {
    const hadSandbox = this.has();
    const element = this.host.element;
    this.assigned = value;
    this.arrived = undefined;
    if (value !== undefined) {
      Promise.resolve(value).then(
        (host) => {
          if (this.assigned !== value) {
            return;
          }
          // Held to this element's ABI as a module the element loads is: a host of another is
          // never the sandbox in use, and a submit fails closed on it (ensure).
          const stale = assignedHostAbiProblem(host, this.abiCheck);
          if (stale !== undefined) {
            reportError(
              element,
              "sandbox.unavailable",
              "The validation sandbox the page assigned cannot be used",
              new Error(stale)
            );
            return;
          }
          this.arrived = host;
          emit<DatumFormWasmReadyDetail>(element, "datum-wasm-ready", { host });
        },
        (error: unknown) => {
          if (this.assigned === value) {
            reportError(
              element,
              "sandbox.build-failed",
              "The validation sandbox the page assigned could not be built",
              error
            );
          }
        }
      );
    }
    this.settle(hadSandbox);
  }

  /** `wasmAbiCheck` set: a word outside the two is reported and the check keeps its value. */
  public setAbiCheck(value: WasmAbiCheck | undefined): void {
    if (value !== undefined && !WASM_ABI_CHECKS.includes(value)) {
      reportError(
        this.host.element,
        "attribute.invalid",
        `wasmAbiCheck must be one of ${WASM_ABI_CHECKS.join(", ")}, not ${String(value)}`
      );
      return;
    }
    if (value === this.abiCheck) {
      return;
    }
    this.abiCheck = value;
    // The assigned host is judged where it is taken: once more, under the new word.
    if (this.assigned !== undefined) {
      this.assign(this.assigned);
    }
  }

  /** `wasmPlugins` set: the next submit waits for a sandbox wired with them. */
  public setPlugins(value: WasmPluginModule[]): void {
    this.plugins = value;
    this.drop();
    this.prefetch();
  }

  /** `wasmIntegrity` set: trimmed, blank is unset; a change drops the loaded sandbox. */
  public setIntegrity(value: string | undefined): void {
    const next = typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
    if (next === this.integrity) {
      return;
    }
    const hadSandbox = this.has();
    this.integrity = next;
    this.drop();
    this.settle(hadSandbox);
  }

  /**
   * What the runtime is built with for the sandbox: the ABI check, and with a way to a sandbox a
   * stage that defers to it: what the element resolves at each submit, arrived or awaited (see
   * DeferredWasmValidationHost).
   */
  public runtimeOptions(): Pick<FormRuntimeConfig, "wasmAbiCheck" | "wasmValidationHost" | "wasmExternalDataProvider"> {
    return {
      ...(this.abiCheck !== undefined ? { wasmAbiCheck: this.abiCheck } : {}),
      ...(this.has()
        ? {
            wasmValidationHost: new DeferredWasmValidationHost(() => this.ensure()),
            wasmExternalDataProvider: (context: DatumFormWasmExternalDataContext) => this.resolveExternalData(context)
          }
        : {})
    };
  }

  /** Whether the runtime is built with a sandbox stage: there is a way to a sandbox, arrived or not. */
  public has(): boolean {
    if (this.spec === undefined && this.assigned === undefined) {
      return false;
    }
    // Asked for, but the list leaves the sandbox out: no stage, no module request.
    if (!this.host.allows("wasm")) {
      this.host.ignoreLeftOut("wasm", "the wasm attribute and wasmValidationHost");
      return false;
    }
    return true;
  }

  /**
   * After `wasm` or `wasmValidationHost` changed. The runtime gains or loses its sandbox stage
   * only when the way to one appeared or went, so a sandbox arriving on a form built to expect
   * one rebuilds nothing; otherwise the new way is taken up at once.
   */
  private settle(hadSandbox: boolean): void {
    if (this.has() !== hadSandbox) {
      this.host.rebuild();
    } else {
      this.prefetch();
    }
  }

  /** Starts the sandbox loading as soon as a form is live, so the first submit does not wait on the module. */
  public prefetch(): void {
    if (!this.host.runtime() || !this.has() || this.assigned !== undefined) {
      return;
    }
    void this.ensure().catch(() => {
      // Reported by the load itself; a submit meanwhile fails closed with the same cause.
    });
  }

  /** The sandbox to run in: the page's, else the module's for the current spec and plugins, loading it if need be. */
  private ensure(): Promise<WasmValidationHost> {
    if (!this.host.allows("wasm")) {
      return Promise.reject(this.host.leftOut("wasm", "The validation sandbox"));
    }
    if (this.assigned !== undefined) {
      // The page's host is no module this element loaded, so its ABI is compared here, before
      // every run: one that speaks another rejects, and the submit is refused, never sent on
      // unvalidated (the runtime reads a sandbox that could not run as `wasm.execution_error`).
      return Promise.resolve(this.assigned).then((host) => {
        const stale = assignedHostAbiProblem(host, this.abiCheck);
        if (stale !== undefined) {
          throw new Error(stale);
        }
        return host;
      });
    }
    const spec = this.spec;
    if (spec === undefined) {
      return Promise.reject(
        new Error('No validation sandbox: set the "wasm" attribute (e.g. wasm="auto") or assign wasmValidationHost')
      );
    }
    const refused = this.host.moduleOriginProblem("wasm", spec);
    if (refused !== undefined) {
      return Promise.reject(new Error(refused));
    }
    const plugins = this.modules();
    let load = this.load;
    const integrity = this.integrity;
    if (!load || load.spec !== spec || load.integrity !== integrity || !sameModules(load.plugins, plugins)) {
      this.drop();
      const element = this.host.element;
      const current: WasmLoad = {
        spec,
        integrity,
        plugins,
        host: loadWasmValidationHost(spec, plugins, {
          timeoutMs: this.timeout ?? DEFAULT_WASM_TIMEOUT_MS,
          integrity
        }),
        ready: undefined
      };
      load = current;
      this.load = current;
      current.host.then(
        (host) => {
          if (this.load === current) {
            current.ready = host;
            emit<DatumFormWasmReadyDetail>(element, "datum-wasm-ready", { host });
          } else {
            // Superseded while loading: nothing will run in it.
            host.dispose();
          }
        },
        (error: unknown) => {
          if (this.load === current) {
            this.load = undefined;
            // A module that is not there arrives as a ChunkLoadError: its message names the file,
            // and the browser's own error is the cause, as for the PDF module.
            if (isChunkLoadError(error)) {
              reportError(
                element,
                "sandbox.unavailable",
                `The validation sandbox could not be loaded (wasm="${spec}"): ${error.message}`,
                (error as { cause?: unknown }).cause
              );
            } else {
              reportError(
                element,
                "sandbox.unavailable",
                `The validation sandbox could not be loaded (wasm="${spec}")`,
                error
              );
            }
          }
        }
      );
    }
    return load.host;
  }

  /** The modules the sandbox is wired with: the installed plugins', then the page's `wasmPlugins`. */
  private modules(): WasmPluginModule[] {
    return [...(this.host.runtime()?.installedPlugins()?.mergedWasmPlugins ?? []), ...this.plugins];
  }

  /** Releases the sandbox loaded from `wasm`; one still loading is released on arrival. */
  private drop(): void {
    const load = this.load;
    if (!load) {
      return;
    }
    this.load = undefined;
    load.ready?.dispose();
  }

  /** The snapshot a submit injects: what the page assigned, resolved for this submit when it is a function. */
  private async resolveExternalData(context: DatumFormWasmExternalDataContext): Promise<Record<string, unknown>> {
    const source = this.externalData;
    if (source === undefined) {
      return {};
    }
    return typeof source === "function" ? source(context) : source;
  }
}
