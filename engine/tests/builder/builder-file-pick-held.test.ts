// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { CapabilityDefinition, ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * A file picked in the inspector is read before it lands on the component's draft. A form the
 * host loads while it is read is not the one it was picked for: nothing lands on it.
 */

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const attachment: CapabilityDefinition = {
  id: "attachment",
  version: "1.0.0",
  configureEditor: () => ({
    fields: [{ id: "attachment", type: "file", propertyPath: "attachment", label: "Attachment" }]
  }),
  apply: (component) => component
};
const doc: ComponentDefinition = {
  type: "doc",
  version: "1.0.0",
  createDefault: () => ({ id: "doc", type: "doc", configuration: {} }),
  capabilities: [attachment]
} as unknown as ComponentDefinition;

const form = (title: string): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title },
  children: { content: [{ id: "a", type: "doc", configuration: {} }] }
});
const options = (title: string) => ({
  initialRoot: form(title),
  componentDefinitions: [doc],
  componentTypes: [{ type: "doc", label: "Document" }]
});

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("a file picked in the inspector while another form loads", () => {
  it("lands on no component of the form loaded since", async () => {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = options("A");
    document.body.append(element);
    element.controller.select("a");
    const props = (element.shadowRoot!.querySelector(".props") as HTMLElement).shadowRoot!;
    const input = props.querySelector<HTMLInputElement>('input[type="file"][data-control="file"]')!;
    expect(input).not.toBeNull();
    Object.defineProperty(input, "files", {
      value: [new File(["hello"], "hello.txt", { type: "text/plain" })],
      configurable: true
    });
    input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    element.options = options("B");
    await settle();
    expect(element.controller.hasPendingChanges("a")).toBe(false);
    expect(element.controller.draftProperty("a", "attachment")).toBeUndefined();
  });

  it("lands on the component's draft while the form stays", async () => {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = options("A");
    document.body.append(element);
    element.controller.select("a");
    const props = (element.shadowRoot!.querySelector(".props") as HTMLElement).shadowRoot!;
    const input = props.querySelector<HTMLInputElement>('input[type="file"][data-control="file"]')!;
    Object.defineProperty(input, "files", {
      value: [new File(["hello"], "hello.txt", { type: "text/plain" })],
      configurable: true
    });
    input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    await settle();
    expect(element.controller.draftProperty("a", "attachment")).toMatchObject({ storage: "base64", name: "hello.txt" });
  });
});

describe("two files picked into one control", () => {
  it("lands the newer pick, and drops the older one that is read more slowly", async () => {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = options("A");
    document.body.append(element);
    element.controller.select("a");
    const props = (element.shadowRoot!.querySelector(".props") as HTMLElement).shadowRoot!;
    const input = props.querySelector<HTMLInputElement>('input[type="file"][data-control="file"]')!;
    // The older file takes longer to read than the newer one.
    const read = FileReader.prototype.readAsDataURL;
    vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (this: FileReader, blob: Blob) {
      const run = (): void => read.call(this, blob);
      if ((blob as File).name === "older.txt") {
        setTimeout(run, 40);
      } else {
        run();
      }
    });
    const pick = (name: string): void => {
      Object.defineProperty(input, "files", {
        value: [new File([name], name, { type: "text/plain" })],
        configurable: true
      });
      input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    };
    pick("older.txt");
    pick("newer.txt");
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(element.controller.draftProperty("a", "attachment")).toMatchObject({ storage: "base64", name: "newer.txt" });
  });
});
