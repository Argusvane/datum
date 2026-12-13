// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  defineDatumBuilderElement,
  type BuilderFileActions,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * File › Open applies the latest pick only: an earlier file the host checks more slowly asks
 * nothing and applies nothing once a later one has been chosen, and its refusal is not shown
 * over the later one.
 */

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

const formRoot = (title: string): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title },
  children: { content: [{ id: "fullName", type: "text", configuration: { label: "Full name" } }] }
});

const q = <T extends HTMLElement = HTMLElement>(element: DatumBuilderElement, selector: string): T =>
  element.shadowRoot!.querySelector<T>(selector)!;

async function until(check: () => unknown, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("until(): condition not met in time");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

function chooseFile(element: DatumBuilderElement, file: File): void {
  const input = q<HTMLInputElement>(element, "[data-file-input]");
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** The host's check, finished when the test says: one gate per file name. */
function gatedOpen(element: () => DatumBuilderElement) {
  const gates = new Map<string, { pass: () => void; refuse: (error: Error) => void }>();
  const open: BuilderFileActions["open"] = (file) =>
    new Promise<() => void>((resolve, reject) => {
      gates.set(file.name, {
        pass: () => resolve(() => (element().options = { initialRoot: formRoot(file.name) })),
        refuse: reject
      });
    });
  return { open, gates };
}

async function mount(): Promise<{ element: DatumBuilderElement; gates: ReturnType<typeof gatedOpen>["gates"] }> {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  const { open, gates } = gatedOpen(() => element);
  element.options = { initialRoot: formRoot("Loaded"), componentTypes: [{ type: "text", label: "Text" }] };
  element.fileActions = { open };
  document.body.append(element);
  await until(() => element.shadowRoot?.querySelector("[data-file-input]"));
  return { element, gates };
}

const confirmShown = (element: DatumBuilderElement): boolean =>
  element.shadowRoot!.querySelector<HTMLDialogElement>("[data-file-confirm]")?.open === true;

describe("two File › Open picks in quick succession", () => {
  it("never asks about or applies the older file once the newer one is chosen", async () => {
    const { element, gates } = await mount();
    chooseFile(element, new File(['{"a":1}'], "old.json"));
    await until(() => gates.has("old.json"));
    chooseFile(element, new File(['{"b":1}'], "new.json"));
    await until(() => gates.has("new.json"));
    gates.get("new.json")!.pass();
    await until(() => confirmShown(element));
    q(element, "[data-file-confirm-ok]").click();
    expect((element.value.configuration as { title?: string } | undefined)?.title).toBe("new.json");
    gates.get("old.json")!.pass();
    await flush();
    expect(confirmShown(element)).toBe(false);
    expect((element.value.configuration as { title?: string } | undefined)?.title).toBe("new.json");
  });

  it("shows no refusal of the older file over the newer one's question", async () => {
    const { element, gates } = await mount();
    chooseFile(element, new File(['{"a":1}'], "old.json"));
    await until(() => gates.has("old.json"));
    chooseFile(element, new File(['{"b":1}'], "new.json"));
    await until(() => gates.has("new.json"));
    gates.get("new.json")!.pass();
    await until(() => confirmShown(element));
    gates.get("old.json")!.refuse(new Error("Not a form"));
    await flush();
    expect(q(element, "[data-file-error]").hidden).toBe(true);
    expect(confirmShown(element)).toBe(true);
  });
});
