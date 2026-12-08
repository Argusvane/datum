import { afterEach, describe, expect, it, vi } from "vitest";

/*
 * How the shell mounts a lazy workspace surface, where the order of its steps shows: a Languages
 * or Print chunk that arrives after the author moved on is connected already hidden (it draws
 * nothing until its workspace is back), and a surface that cannot be wired leaves the failure
 * card with Retry and nothing held. The loaders are wrapped so a test decides when a chunk
 * arrives, and what it holds.
 */
const { arrival, wiring } = vi.hoisted(() => {
  const arrival = {
    /** Resolves when the test lets the chunk in. */
    gate: Promise.resolve() as Promise<void>,
    open: (): void => undefined
  };
  return { arrival, wiring: { broken: false } };
});

/** Holds a loader's chunk until `arrival.open()`. */
function gated<M>(load: () => Promise<M>): () => Promise<M> {
  return async () => {
    await arrival.gate;
    return load();
  };
}

vi.mock("../../../engine/form-engine/builder/languages/languages-loader.ts", async (importOriginal) => {
  const actual = await importOriginal<{ loadLanguagesSurface(): Promise<unknown> }>();
  return { ...actual, loadLanguagesSurface: gated(actual.loadLanguagesSurface) };
});
vi.mock("../../../engine/form-engine/builder/print/print-loader.ts", async (importOriginal) => {
  const actual = await importOriginal<{ loadPrintSurface(): Promise<unknown> }>();
  return { ...actual, loadPrintSurface: gated(actual.loadPrintSurface) };
});
vi.mock("../../../engine/form-engine/builder/data/data-loader.ts", async (importOriginal) => {
  const actual = await importOriginal<{ loadDataSurface(): Promise<unknown> }>();
  return {
    ...actual,
    // While `wiring.broken`, the chunk holds an element whose controller cannot be set.
    loadDataSurface: () =>
      wiring.broken ? Promise.resolve({ DATUM_BUILDER_DATA_TAG: "datum-test-unwired-data" }) : actual.loadDataSurface()
  };
});

customElements.define(
  "datum-test-unwired-data",
  class extends HTMLElement {
    set controller(_value: unknown) {
      throw new Error("unwired");
    }
  }
);

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { sampleDefinition, until } from "./helpers.js";

afterEach(() => {
  document.body.innerHTML = "";
  arrival.gate = Promise.resolve();
  wiring.broken = false;
});

async function mount(): Promise<{
  element: DatumFormBuilderElement;
  errors: Array<{ message: string; cause: unknown }>;
}> {
  const element = document.createElement("datum-form-builder");
  element.setAttribute("features", "-pdf -journeys");
  element.definition = sampleDefinition();
  const errors: Array<{ message: string; cause: unknown }> = [];
  element.addEventListener("datum-error", (event) =>
    errors.push((event as CustomEvent<{ message: string; cause: unknown }>).detail)
  );
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  return { element, errors };
}

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;

/** The builder element's own fields for a surface, as the shell keeps them. */
const held = (element: DatumFormBuilderElement, field: string): unknown =>
  (element.builder as unknown as Record<string, unknown>)[field];

/** Notes the `shown` of each element the host is given, at the moment it is connected. */
function shownWhenConnected(host: HTMLElement): Array<boolean | undefined> {
  const seen: Array<boolean | undefined> = [];
  const replace = host.replaceChildren.bind(host);
  host.replaceChildren = (...nodes: Array<Node | string>) => {
    for (const node of nodes) {
      seen.push((node as { shown?: boolean }).shown);
    }
    replace(...nodes);
  };
  return seen;
}

describe("a lazy surface's mount", () => {
  for (const surface of [
    { workspace: "languages", host: "[data-languages-host]", tag: "datum-builder-languages", field: "languagesEl" },
    { workspace: "print", host: "[data-print-host]", tag: "datum-builder-print", field: "printEl" }
  ] as const) {
    it(`${surface.workspace}: a chunk that arrives after the author moved on is connected hidden, and shown on the next visit`, async () => {
      const { element } = await mount();
      arrival.gate = new Promise((resolve) => {
        arrival.open = resolve;
      });
      expect(element.setWorkspace(surface.workspace)).toBe(true);
      const host = shell(element).querySelector<HTMLElement>(surface.host)!;
      expect(host.querySelector('[role="status"]')).not.toBeNull();
      const seen = shownWhenConnected(host);
      element.setWorkspace("form");
      arrival.open();
      await until(() => host.querySelector(surface.tag));
      const mounted = host.querySelector(surface.tag) as HTMLElement & { shown: boolean };
      expect(seen).toEqual([false]);
      expect(mounted.shown).toBe(false);
      expect(host.hidden).toBe(true);
      expect(held(element, surface.field)).toBe(mounted);
      element.setWorkspace(surface.workspace);
      expect(host.hidden).toBe(false);
      expect(mounted.shown).toBe(true);
    });

    it(`${surface.workspace}: a chunk that arrives while its workspace is on is connected shown`, async () => {
      const { element } = await mount();
      const host = shell(element).querySelector<HTMLElement>(surface.host)!;
      const seen = shownWhenConnected(host);
      expect(element.setWorkspace(surface.workspace)).toBe(true);
      await until(() => host.querySelector(surface.tag));
      expect(seen).toEqual([true]);
    });
  }

  it("a surface that cannot be wired leaves the failure card with Retry and nothing held; Retry mounts it", async () => {
    const { element, errors } = await mount();
    wiring.broken = true;
    expect(element.setWorkspace("data")).toBe(true);
    const host = shell(element).querySelector<HTMLElement>("[data-data-host]")!;
    await until(() => host.querySelector("[data-data-retry]"));
    expect(host.querySelector("datum-test-unwired-data")).toBeNull();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("Data didn't load.");
    expect(held(element, "dataEl")).toBeUndefined();
    expect(held(element, "dataLoading")).toBe(false);
    expect(errors).toHaveLength(1);
    expect((errors[0]!.cause as Error).message).toBe("unwired");
    wiring.broken = false;
    host.querySelector<HTMLElement>("[data-data-retry]")!.click();
    await until(() => host.querySelector("datum-builder-data"));
    expect(held(element, "dataEl")).toBe(host.querySelector("datum-builder-data"));
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});
