import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { ComponentNode, FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * The options dialog edits one field's choices on the form under the inspector. When that form
 * goes (the host loads another) or the inspector moves to another component, the dialog goes with
 * it: it never comes back over the next selection, and its Apply never writes the old rows.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

function definition(options: Array<{ value: string; label: string }>): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.splice(1, 0, {
    id: "contact",
    type: "select",
    configuration: { label: "Contact", options }
  });
  return base;
}

const A = [
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone" }
];
const B = [{ value: "post", label: "Post" }];

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;
const optionsDialog = (element: DatumFormBuilderElement): HTMLDialogElement | null =>
  inspector(element).querySelector<HTMLDialogElement>("dialog[data-options-dialog]");
const optionsOf = (element: DatumFormBuilderElement): unknown =>
  (
    element.builder!.controller.snapshot().children!.content!.find((node: ComponentNode) => node.id === "contact")!
      .configuration as Record<string, unknown>
  ).options;

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
}

/** The builder on a form whose "contact" has its options dialog open. */
async function dialogOpen(): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = definition(structuredClone(A));
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  await select(element, "contact");
  inspector(element).querySelector<HTMLButtonElement>('[data-options-edit="options"]')!.click();
  await until(() => optionsDialog(element));
  return element;
}

describe("the options dialog when what it edits goes", () => {
  it("goes for good when the host loads another form, and writes nothing into it", async () => {
    const element = await dialogOpen();
    element.definition = definition(structuredClone(B));
    await select(element, "fullName");
    expect(optionsDialog(element)).toBeNull();
    await select(element, "contact");
    expect(optionsDialog(element)).toBeNull();
    expect(optionsOf(element)).toEqual(B);
  });

  it("goes for good when the selection moves to another component", async () => {
    const element = await dialogOpen();
    await select(element, "fullName");
    await select(element, "contact");
    expect(optionsDialog(element)).toBeNull();
  });

  it("stays while the form and the field stay, and its Apply still applies", async () => {
    const element = await dialogOpen();
    element.builder!.controller.setProperty("fullName", "label", "Your name");
    optionsDialog(element)!.querySelector<HTMLElement>("[data-options-apply]")!.click();
    expect(optionsDialog(element)).toBeNull();
    expect(optionsOf(element)).toEqual(A);
  });
});
