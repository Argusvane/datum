/**
 * How `<datum-form>` finds the sandbox module (`wasm.ts`, built as `dist/datum-wasm.js`) from
 * the `wasm` attribute: `"auto"` loads it from beside the running bundle, anything else is a
 * URL resolved against the page (the element takes the attribute only on the page's origin or
 * one `allow-origins` lists; the property may name any). The module is fetched once per URL and shared by every
 * element on the page; each element builds a host of its own from it, since the plugins are
 * wired in at instantiation.
 */
import {
  WASM_ABI_VERSION,
  wasmAbiAccepted,
  type WasmAbiCheck,
  type WasmPluginModule,
  type WasmValidationHost
} from "@argusvane/datum-engine";

import { ChunkLoadError, importUrl, noteImportFailure } from "./chunk-load-error.js";
import { moduleRedirectProblem } from "./support.js";
import type { CreateWasmValidationHostOptions } from "./wasm.js";

interface WasmModule {
  /** The ABI the module's sandbox speaks (`wasm.ts` re-exports the engine's constant). */
  WASM_ABI_VERSION?: unknown;
  createWasmValidationHost?: (
    plugins?: readonly WasmPluginModule[],
    options?: CreateWasmValidationHostOptions
  ) => Promise<WasmValidationHost>;
}

const loads = new Map<string, Promise<WasmModule>>();

/** Where `"auto"` points: the sandbox module beside this bundle (`import.meta.url` is the bundle's own URL). */
export function defaultWasmModuleUrl(): string {
  return new URL(/* @vite-ignore */ "./datum-wasm.js", import.meta.url).href;
}

/** Resolves the `wasm` attribute's value to the module URL. */
export function resolveWasmModuleUrl(spec: string): string {
  const trimmed = spec.trim();
  if (trimmed === "" || trimmed === "auto") {
    return defaultWasmModuleUrl();
  }
  return new URL(trimmed, document.baseURI).href;
}

/**
 * Why a sandbox that says it speaks `found` is refused, in the one sentence both ways to a sandbox
 * use; `undefined` when it speaks this element's ABI, or states none and `check` allows that.
 */
function abiProblem(what: string, found: unknown, check?: WasmAbiCheck): string | undefined {
  if (wasmAbiAccepted(found, check)) {
    return undefined;
  }
  const spoken = typeof found === "string" ? `ABI ${found}` : "no ABI version";
  return `${what} speaks ${spoken}, this element needs ABI ${WASM_ABI_VERSION}; rebuild or update datum-wasm.js`;
}

/**
 * Why a host the page assigned (`wasmValidationHost`) is refused: it speaks another ABI than this
 * element, or does not say which. Such a host was built by the page's own copy of the sandbox
 * module, which nothing here loaded and so nothing here compared: it is held to the same version
 * a module the element loads is, read from the host itself (`abiVersion`). A host that names none
 * (one built before hosts said, or something that is no host at all) is as stale as one naming
 * another, unless the page allows it (`check` is `"allow-unstated"`, the element's
 * `wasm-abi-check`): then only a host naming another version is refused. `undefined` when the
 * host may run.
 */
export function assignedHostAbiProblem(host: unknown, check?: WasmAbiCheck): string | undefined {
  // Something that is no object is no host: it names no version, and no word lets it run.
  if (typeof host !== "object" || host === null) {
    return abiProblem("The sandbox the page assigned", undefined);
  }
  return abiProblem("The sandbox the page assigned", (host as { abiVersion?: unknown }).abiVersion, check);
}

/** What loading the sandbox may be told besides where it is. */
export interface LoadWasmOptions {
  /** Milliseconds the module may take to arrive and build a host before the load fails; `0` or unset, no limit. */
  timeoutMs?: number | undefined;
  /**
   * Subresource Integrity the module is held to (`sha384-...`, as `<script integrity>` takes it).
   * Set, the module is fetched, its bytes are checked, and those bytes are imported from a `blob:`
   * URL; a module that does not match is never run. Unset, the module is imported by its URL, and
   * refused when the server answers that URL with a redirect.
   */
  integrity?: string | undefined;
}

/**
 * Loads the sandbox module at `spec` (see {@link resolveWasmModuleUrl}) and builds a host over
 * `plugins` from it. The load fails, and the failure is not cached, when the module speaks
 * another ABI than this element (or does not say which: a module built before the ABI export
 * was added is as stale as one built for 2.8) and when it takes longer than `timeoutMs`; a
 * host that arrives after the timeout is disposed, since nothing will hold it.
 */
export function loadWasmValidationHost(
  spec: string,
  plugins: readonly WasmPluginModule[],
  options: LoadWasmOptions = {}
): Promise<WasmValidationHost> {
  const work = loadHost(spec, plugins, options.integrity);
  const ms = options.timeoutMs;
  if (ms === undefined || !(ms > 0)) {
    return work;
  }
  return new Promise<WasmValidationHost>((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      reject(new Error(`The sandbox module at ${resolveWasmModuleUrl(spec)} did not load within ${ms} ms`));
    }, ms);
    work.then(
      (host) => {
        clearTimeout(timer);
        if (late) {
          host.dispose();
        } else {
          resolve(host);
        }
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/** The module at `url` imported by its URL, once the server is seen not to redirect it (see moduleRedirectProblem). */
async function importUnredirected<T>(url: string): Promise<T> {
  const problem = await moduleRedirectProblem(url);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  return (await import(/* @vite-ignore */ url)) as T;
}

async function loadHost(
  spec: string,
  plugins: readonly WasmPluginModule[],
  integrity: string | undefined
): Promise<WasmValidationHost> {
  const url = resolveWasmModuleUrl(spec);
  const checked = integrity !== undefined && integrity.trim() !== "";
  // A module held to a hash is a load of its own: one imported by URL is not proof of the hash.
  const key = checked ? `${url}\n${integrity.trim()}` : url;
  let load = loads.get(key);
  if (!load) {
    // The integrity check is a chunk of its own: only a page that sets wasm-integrity loads it.
    const imported: Promise<WasmModule> = checked
      ? import("./integrity.js").then(({ importWithIntegrity }) =>
          importWithIntegrity<WasmModule>(importUrl(url), integrity.trim(), `The sandbox module at ${url}`)
        )
      : importUnredirected<WasmModule>(importUrl(url));
    load = imported.then(
      (module: WasmModule) => {
        // A module that loaded but is unusable is retried through a fresh URL too, so a corrected
        // deployment at the same URL is fetched, not served from the module map.
        if (typeof module.createWasmValidationHost !== "function") {
          noteImportFailure(url);
          throw new Error(`The sandbox module at ${url} does not export createWasmValidationHost()`);
        }
        // Fail closed on a stale sandbox: a program of another ABI would judge
        // submissions by other rules (a 2.8 program checks no choice answer), and never run.
        const stale = abiProblem(`The sandbox module at ${url}`, module.WASM_ABI_VERSION);
        if (stale !== undefined) {
          noteImportFailure(url);
          throw new Error(stale);
        }
        return module;
      },
      (error: unknown): never => {
        // Forgotten below. The next load asks for a fresh URL, so bytes the browser's cache holds
        // are not checked and refused again after the server has the right ones.
        noteImportFailure(url);
        if (error instanceof Error && error.name === "IntegrityError") {
          throw error;
        }
        // A module that is not there (deleted, blocked, a 404) names itself.
        throw new ChunkLoadError(`The sandbox module (${url})`, error);
      }
    );
    load.catch(() => loads.delete(key));
    loads.set(key, load);
  }
  const module = await load;
  return module.createWasmValidationHost!(plugins);
}
