#!/usr/bin/env node
// Fetches qjs-wasi.wasm from the official quickjs-ng release the pin names and verifies its size and sha256 against the pin
// (datum_qjs_wasm/runtime.json, written by integrations/shared/scripts/pin-runtime.mjs). build-assets.mjs calls
// fetchRuntime(); the command line is the same step on its own.
//
//   node integrations/fastapi/scripts/fetch-runtime.mjs [--qjs-wasm-file <path>] [--out <path>]
//
// --qjs-wasm-file takes the file from disk instead of the network (an air-gapped build); it is held to the same pin. A file that
// fails the check is never written. Only the official quickjs-ng repository is read.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PACKAGE_DIR = join(here, "..", "packages", "argusvane-datum-qjs-wasm", "src", "datum_qjs_wasm");

export const PIN_PATH = join(PACKAGE_DIR, "runtime.json");
export const WASM_PATH = join(PACKAGE_DIR, "qjs-wasi.wasm");
export const OFFICIAL_RELEASE_PREFIX = "https://github.com/quickjs-ng/quickjs/releases/download/";

const sha256Of = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The pin, read from runtime.json; throws with the repair command when it is missing or incomplete. */
export const loadPin = (path = PIN_PATH) => {
  if (!existsSync(path)) {
    throw new Error(`fetch-runtime: ${path} is missing — run \`npm run fastapi:pin-runtime -- v0.16.2\`.`);
  }
  const pin = JSON.parse(readFileSync(path, "utf8"));
  for (const key of ["asset", "url", "sha256", "size"]) {
    if (pin[key] === undefined) {
      throw new Error(`fetch-runtime: ${path} has no "${key}".`);
    }
  }
  return pin;
};

/** Throws unless the bytes have the pinned size and sha256. */
export const verifyRuntimeBytes = (bytes, pin) => {
  if (bytes.length !== pin.size) {
    throw new Error(`fetch-runtime: qjs-wasi.wasm has size ${bytes.length}, the pin says ${pin.size}.`);
  }
  const actual = sha256Of(bytes);
  if (actual !== pin.sha256) {
    throw new Error(`fetch-runtime: qjs-wasi.wasm has sha256 ${actual}, the pin says ${pin.sha256}.`);
  }
};

export const DEFAULT_TIMEOUT_MS = 120_000;
export const ATTEMPTS = 4;
/** The longest a Retry-After is waited for. */
export const MAX_RETRY_WAIT_MS = 30_000;

/** A status worth asking again for: a timeout, a rate limit or the server's own failure. */
export const isPassing = (status) => status === 408 || status === 429 || status >= 500;

/**
 * How long to wait after failed attempt number `attempt`: what Retry-After says (seconds or an HTTP date), at most
 * MAX_RETRY_WAIT_MS, else 1, 2, 4 seconds.
 */
export const retryDelayMs = (attempt, retryAfter, now = Date.now()) => {
  const value = retryAfter?.trim() ?? "";
  const asked = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isNaN(asked) ? 1000 * 2 ** (attempt - 1) : Math.min(Math.max(asked, 0), MAX_RETRY_WAIT_MS);
};

/**
 * The bytes at `url`. A network error or a passing status is asked again, up to ATTEMPTS times; any other status fails at
 * once. `signal` covers every request, body and wait together.
 */
const download = async (url, { signal, timeoutMs, wait }) => {
  let last;
  for (let attempt = 1; ; attempt += 1) {
    let retryAfter;
    let retry = true;
    try {
      const response = await fetch(url, { headers: { "user-agent": "datum-fetch-runtime" }, signal });
      if (response.ok) {
        return Buffer.from(await response.arrayBuffer());
      }
      await response.body?.cancel();
      retry = isPassing(response.status);
      retryAfter = response.headers.get("retry-after");
      last = new Error(`HTTP ${response.status}`);
    } catch (error) {
      last = error;
    }
    if (retry && attempt < ATTEMPTS && !signal.aborted) {
      const delay = retryDelayMs(attempt, retryAfter);
      console.warn(`fetch-runtime: ${url}: ${last.message}; asking again in ${delay} ms.`);
      // An abort ends the wait early; it is reported below.
      await wait(delay, undefined, { signal }).catch(() => {});
      if (!signal.aborted) {
        continue;
      }
    }
    const tried = `after ${attempt} attempt${attempt === 1 ? "" : "s"}`;
    throw new Error(
      signal.aborted
        ? `fetch-runtime: ${url} timed out after ${timeoutMs} ms (${tried}).`
        : `fetch-runtime: ${url}: ${last.message} (${tried}).`,
      { cause: last }
    );
  }
};

/**
 * Puts the verified qjs-wasi.wasm at `out` and returns its path. Order: `file` (--qjs-wasm-file) when given; else a copy already
 * at `out` that passes the pin; else the pin's URL (official quickjs-ng release only, retried on a passing failure and abandoned
 * after `timeoutMs`). The write is atomic. `wait` is injected for the tests.
 */
export const fetchRuntime = async ({
  pin = loadPin(),
  out = WASM_PATH,
  file,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  wait = sleep
} = {}) => {
  if (!pin.url.startsWith(OFFICIAL_RELEASE_PREFIX)) {
    throw new Error(
      `fetch-runtime: the pin's URL ${pin.url} is not under ${OFFICIAL_RELEASE_PREFIX} (only the official quickjs-ng release is read).`
    );
  }
  let bytes;
  if (file !== undefined) {
    bytes = readFileSync(file);
  } else {
    if (existsSync(out)) {
      try {
        verifyRuntimeBytes(readFileSync(out), pin);
        return out;
      } catch {
        // Stale or damaged: fetched again below.
      }
    }
    // One signal covers every attempt: a stalled download ends with a named error, never a hung build.
    bytes = await download(pin.url, { signal: AbortSignal.timeout(timeoutMs), timeoutMs, wait });
  }
  verifyRuntimeBytes(bytes, pin);
  mkdirSync(dirname(out), { recursive: true });
  const partial = `${out}.partial`;
  writeFileSync(partial, bytes);
  try {
    renameSync(partial, out);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
  return out;
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  const valueOf = (name) => {
    const at = argv.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
    if (at < 0) {
      return undefined;
    }
    return argv[at].includes("=") ? argv[at].slice(name.length + 1) : argv[at + 1];
  };
  try {
    const path = await fetchRuntime({ file: valueOf("--qjs-wasm-file"), out: valueOf("--out") ?? WASM_PATH });
    console.log(`fetch-runtime: ${path} verified against the pin`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
