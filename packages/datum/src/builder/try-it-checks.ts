/**
 * What <datum-form-builder>'s Try it validates with on the server's side: the page's own checks,
 * else the WebAssembly sandbox `wasm` names, run on the answers tried.
 */
import type {
  FormDefinition,
  FormPlugin,
  TryItServerChecks,
  TryItServerChecksSource,
  WasmPluginModule,
  WasmSandboxPolicy
} from "@argusvane/datum-engine";

import { loadWasmValidationHost } from "../wasm-loader.js";

/** What {@link TryItChecks} reads of the element it serves. */
export interface TryItChecksHost {
  /** The page's plugins, then the element's own: their sandbox modules wire the validator. */
  allPlugins: () => FormPlugin[];
  /** The definition as authored now. */
  definition: () => FormDefinition;
}

/** Try it's server-side checks: `serverChecks`, `wasm` and `wasm-integrity`, and the validator built from them. */
export class TryItChecks {
  /** The page's own checks: they win over the sandbox. */
  public serverChecks: TryItServerChecks | undefined;
  /** `wasm`: absent or `"auto"`, the bundle's sandbox module; a URL, that module; `"off"`, none. */
  public wasm: string | undefined;
  public wasmIntegrity: string | undefined;
  /** Try it's WebAssembly validator from `wasm`, built once per module URL, integrity and plugin set (see {@link wasmChecks}). */
  private wasmChecksMemo:
    | {
        spec: string;
        integrity: string | undefined;
        plugins: readonly WasmPluginModule[];
        source: TryItServerChecksSource;
      }
    | undefined;

  private readonly host: TryItChecksHost;

  constructor(host: TryItChecksHost) {
    this.host = host;
  }

  /** What Try it validates with on the server's side: the page's checks, else the sandbox `wasm` names. */
  public source(): TryItServerChecksSource | undefined {
    return this.serverChecks ?? this.wasmChecks();
  }

  /**
   * A loader of the sandbox `wasm` names, wired with the plugins' sandbox modules:
   * the same kernel and validators a submission meets, run on the answers tried, under the
   * strict policy (no network, files, processes or environment).
   */
  private wasmChecks(): TryItServerChecksSource | undefined {
    const spec = this.wasm?.trim() || "auto";
    if (spec === "off" || spec === "none") {
      return undefined;
    }
    const plugins = this.host
      .allPlugins()
      .flatMap((plugin) => (plugin.wasmPlugin ? [plugin.wasmPlugin as WasmPluginModule] : []));
    const memo = this.wasmChecksMemo;
    const integrity = this.wasmIntegrity;
    if (
      memo &&
      memo.spec === spec &&
      memo.integrity === integrity &&
      memo.plugins.length === plugins.length &&
      memo.plugins.every((module, index) => module === plugins[index])
    ) {
      return memo.source;
    }
    const policy: WasmSandboxPolicy = {
      allowNetwork: false,
      allowFilesystem: false,
      allowProcess: false,
      allowEnvironment: false
    };
    const definition = this.host.definition;
    const source: TryItServerChecksSource = () =>
      loadWasmValidationHost(spec, plugins, { integrity }).then(
        (host): TryItServerChecks => ({
          label: "WebAssembly",
          run: async ({ root, answers, locale, kinds, hostContext, rowsCap }) => {
            const outcome = await host.run({
              context: {
                formId: definition().id,
                values: answers,
                locale,
                form: root,
                ...(definition().translations !== undefined ? { translations: definition().translations } : {}),
                // The form's `kinds` map as Save writes it: the kernel checks a `gcds-date` as a date, as the browser does.
                ...(kinds !== undefined ? { kinds } : {}),
                // The host values Try it's Settings gave, so a `host.` rule is judged here as the preview judges it.
                ...(hostContext !== undefined ? { hostContext } : {}),
                // The host's row cap, as the builder tries the form under it: the kernel holds a collection to the same number.
                ...(rowsCap !== undefined ? { rowsCap } : {}),
                unknownFields: "strip"
              },
              policy
            });
            return { errors: outcome.errors };
          }
        }),
        (error: unknown) => {
          // Said plainly in Try it: the file the page did not ship, rather than a module error. A
          // module refused for its hash was there, and its own message says so.
          if (error instanceof Error && error.name === "IntegrityError") {
            throw error;
          }
          const reason = error instanceof Error ? error.message : String(error);
          throw new Error(
            spec === "auto"
              ? `datum-wasm.js was not found beside the builder (${reason})`
              : `the module at ${spec} did not load (${reason})`
          );
        }
      );
    this.wasmChecksMemo = { spec, integrity, plugins, source };
    return source;
  }
}
