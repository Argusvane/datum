// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { WASM_ABI_VERSION } from "@argusvane/datum-engine";

import { ChunkLoadError, importUrl } from "../src/chunk-load-error.js";
import { loadPdfSupport } from "../src/pdf-loader.js";
import { loadWasmValidationHost } from "../src/wasm-loader.js";

const mod = (body: string) => `data:text/javascript,${encodeURIComponent(body)}`;
const fnExport =
  "export async function createWasmValidationHost(){ return { run: async () => ({errors: []}), dispose(){} }; }";

describe("wasm loader", () => {
  it("refuses a module of another ABI, with none, or without the export", async () => {
    const wrong = mod(`export const WASM_ABI_VERSION="0.0.1";${fnExport}`);
    const none = mod(fnExport);
    const noFn = mod(`export const WASM_ABI_VERSION=${JSON.stringify(WASM_ABI_VERSION)};`);
    for (const url of [wrong, none, noFn]) {
      await expect(loadWasmValidationHost(url, [])).rejects.toThrow(/ABI|createWasmValidationHost/);
    }
  });

  // The retry must ask for a URL the browser's module map has never seen.
  it("marks an ABI-mismatched or export-less URL for a fresh import on the next try", async () => {
    const wrong = mod(`export const WASM_ABI_VERSION="0.0.2";${fnExport}`);
    const noFn = mod(`export const WASM_ABI_VERSION=${JSON.stringify(WASM_ABI_VERSION)};/*retry*/`);
    for (const url of [wrong, noFn]) {
      expect(importUrl(url)).toBe(url);
      await expect(loadWasmValidationHost(url, [])).rejects.toThrow();
      expect(importUrl(url)).not.toBe(url);
    }
  });
});

describe("a module imported by its URL", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A fetch that answers every request with `answer`, recording what it was asked. */
  function answering(answer: Partial<Response>) {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return { type: "basic", redirected: false, ok: true, status: 200, body: null, ...answer } as Response;
      })
    );
    return calls;
  }

  it("is refused when the server answers it with a redirect, before anything is imported", async () => {
    const calls = answering({ type: "opaqueredirect", status: 0, ok: false });
    const error = await loadWasmValidationHost("https://cdn.example/redirected/datum-wasm.js", []).then(
      () => undefined,
      (reason: unknown) => reason
    );
    expect(error).toBeInstanceOf(ChunkLoadError);
    expect((error as Error).message).toContain("https://cdn.example/redirected/datum-wasm.js");
    expect((error as Error).message).toContain("answers it with a redirect");
    expect(calls[0]).toEqual({
      url: "https://cdn.example/redirected/datum-wasm.js",
      init: { method: "GET", redirect: "manual", credentials: "same-origin" }
    });

    const pdf = await loadPdfSupport("https://cdn.example/redirected/datum-pdf.js").then(
      () => undefined,
      (reason: unknown) => reason
    );
    expect(pdf).toBeInstanceOf(ChunkLoadError);
    expect((pdf as Error).message).toContain("answers it with a redirect");
  });

  it("is refused when a redirect was followed on the way (a service worker's answer)", async () => {
    answering({ redirected: true });
    await expect(loadWasmValidationHost("https://cdn.example/followed/datum-wasm.js", [])).rejects.toThrow(
      /answers it with a redirect/
    );
  });

  it("goes on to the import when the server answers the URL itself, or cannot be asked", async () => {
    answering({});
    const served = await loadWasmValidationHost("https://cdn.example/served/datum-wasm.js", []).then(
      () => undefined,
      (reason: unknown) => reason
    );
    // The import itself fails here (nothing serves cdn.example), but not for a redirect.
    expect(served).toBeInstanceOf(ChunkLoadError);
    expect((served as Error).message).not.toContain("redirect");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")))
    );
    const offline = await loadWasmValidationHost("https://cdn.example/offline/datum-wasm.js", []).then(
      () => undefined,
      (reason: unknown) => reason
    );
    expect((offline as Error).message).not.toContain("redirect");
  });

  it("asks nothing of a URL that cannot redirect", async () => {
    const calls = answering({ type: "opaqueredirect" });
    const url = mod(`export const WASM_ABI_VERSION=${JSON.stringify(WASM_ABI_VERSION)};${fnExport}/*data*/`);
    await expect(loadWasmValidationHost(url, [])).resolves.toBeTruthy();
    expect(calls).toEqual([]);
  });
});
