/**
 * The sandbox host <datum-form> hands its runtime before the sandbox has arrived: it resolves the
 * real host at each run, arrived or awaited, and says which modules a load was for.
 */
import {
  WASM_ABI_VERSION,
  WasmValidationHost,
  type WasmPluginModule,
  type WasmSubmissionOutcome,
  type WasmValidationRequest
} from "@argusvane/datum-engine";

/**
 * The host the runtime is built with whenever the element has a way to a sandbox — `wasm` set,
 * or `wasmValidationHost` assigned — before that sandbox has necessarily arrived. It is a host
 * in name alone: each run defers to whichever sandbox the element resolves at that moment (the
 * page's, else the module's for the plugins of the moment). So a submit before the sandbox has
 * loaded waits for it rather than skipping it; the sandbox landing later rebuilds nothing,
 * which would drop what has been typed; and a change of plugins takes effect on the next submit.
 */
export class DeferredWasmValidationHost extends WasmValidationHost {
  constructor(private readonly resolve: () => Promise<WasmValidationHost>) {
    // The base holds an instance; this one is never run, as `run` defers past it.
    super([], {
      instance: {
        abiVersion: WASM_ABI_VERSION,
        run: () => {
          throw new Error("The deferred sandbox runs through the one it resolves");
        }
      }
    });
  }

  public override run(request: WasmValidationRequest): Promise<WasmSubmissionOutcome> {
    return this.resolve().then((host) => host.run(request));
  }

  /** The sandboxes it resolves to are the element's, or the page's, to release. */
  public override dispose(): void {}
}

/** A sandbox load in progress or done: what it was asked for, and the host once it has arrived. */
export interface WasmLoad {
  spec: string;
  /** The integrity the module was held to, when one was given. */
  integrity: string | undefined;
  /** The modules it was wired with: the installed plugins', then the page's `wasmPlugins`. */
  plugins: readonly WasmPluginModule[];
  host: Promise<WasmValidationHost>;
  ready: WasmValidationHost | undefined;
}

/** Whether two module lists are the same modules in the same order — a rebuilt runtime with the same plugins keeps its sandbox. */
export function sameModules(a: readonly WasmPluginModule[], b: readonly WasmPluginModule[]): boolean {
  return a.length === b.length && a.every((module, index) => module === b[index]);
}
