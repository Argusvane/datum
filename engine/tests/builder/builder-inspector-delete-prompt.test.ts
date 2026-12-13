// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * The inspector's Delete prompt names the component the inspector shows, on the form under it.
 * When that form goes (the host loads another, another mode's controller takes the panel) or the
 * inspector moves to another component, the prompt goes too, and never comes back to delete
 * whatever has that id then.
 */

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

const form = (title: string): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title },
  children: {
    content: [
      { id: "name", type: "text", configuration: { label: "Name" } },
      { id: "other", type: "text", configuration: { label: "Other" } }
    ]
  }
});

const ids = (controller: BuilderController): string[] =>
  (controller.snapshot().children?.content ?? []).map((node) => node.id);

const props = (element: DatumBuilderElement): ShadowRoot =>
  (element.shadowRoot!.querySelector(".props") as HTMLElement).shadowRoot!;

const confirmButton = (element: DatumBuilderElement): HTMLElement | null =>
  props(element).querySelector<HTMLElement>("[data-confirm-delete]");

/** The builder on form A with the inspector's Delete prompt up for "name". */
function promptOpen(): DatumBuilderElement {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  element.options = { initialRoot: form("A"), componentTypes: [{ type: "text", label: "Text" }] };
  document.body.append(element);
  element.controller.select("name");
  props(element).querySelector<HTMLElement>("[data-inspector-delete]")!.click();
  expect(confirmButton(element)?.dataset.confirmDelete).toBe("name");
  return element;
}

describe("the inspector's Delete prompt when what it names goes", () => {
  it("goes for good when the host loads another form", () => {
    const element = promptOpen();
    element.options = { initialRoot: form("B"), componentTypes: [{ type: "text", label: "Text" }] };
    element.controller.select("other");
    expect(confirmButton(element)).toBeNull();
    element.controller.select("name");
    expect(confirmButton(element)).toBeNull();
    expect(ids(element.controller)).toEqual(["name", "other"]);
  });

  it("goes for good when the selection moves to another component", () => {
    const element = promptOpen();
    element.controller.select("other");
    expect(confirmButton(element)).toBeNull();
    element.controller.select("name");
    expect(confirmButton(element)).toBeNull();
    expect(ids(element.controller)).toEqual(["name", "other"]);
  });

  it("stays while the form and the component stay, and its Delete still deletes", () => {
    const element = promptOpen();
    element.controller.setProperty("root", "title", "Intake");
    confirmButton(element)!.click();
    expect(ids(element.controller)).toEqual(["other"]);
  });
});
