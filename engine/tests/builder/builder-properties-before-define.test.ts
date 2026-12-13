// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  DATUM_BUILDER_TAG_NAME,
  defineDatumBuilderElement,
  type BuilderFileActions,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * Properties a host sets on a `<datum-builder>` before the element is defined (the tag in the
 * page's HTML or made by a framework, the bundle loaded after) are taken off the un-upgraded
 * element at upgrade and passed through the class's setters, as if they had been set after.
 * This file defines the element itself, after making its elements: nothing here may define it first.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const formRoot = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "Set early" },
  children: { content: [{ id: "fullName", type: "text", configuration: { label: "Full name" } }] }
});

async function until(check: () => unknown, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("until(): condition not met in time");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("properties set before <datum-builder> is defined", () => {
  it("are applied at upgrade: the form loads, File has Save, and each reads back through its getter", async () => {
    expect(customElements.get(DATUM_BUILDER_TAG_NAME)).toBeUndefined();
    document.body.innerHTML = `<${DATUM_BUILDER_TAG_NAME}></${DATUM_BUILDER_TAG_NAME}>`;
    const raw = document.body.firstElementChild as HTMLElement & Record<string, unknown>;
    const options = { initialRoot: formRoot(), componentTypes: [{ type: "text", label: "Text" }] };
    const fileActions: BuilderFileActions = { save: () => undefined };
    raw.options = options;
    raw.fileActions = fileActions;
    raw.maxDefinitionBytes = 4096;
    raw.fullWindow = true;
    // Not one of the element's properties: left as the host's own.
    raw.hostNote = "mine";

    defineDatumBuilderElement();
    const element = raw as unknown as DatumBuilderElement;
    expect(element).toBeInstanceOf(customElements.get(DATUM_BUILDER_TAG_NAME)!);
    for (const key of ["options", "fileActions", "maxDefinitionBytes", "fullWindow"]) {
      expect(Object.prototype.hasOwnProperty.call(element, key), key).toBe(false);
    }
    expect((element.value.configuration as { title?: string } | undefined)?.title).toBe("Set early");
    expect(element.value.children?.content?.map((node) => node.id)).toEqual(["fullName"]);
    expect(element.options.initialRoot).toEqual(formRoot());
    expect(element.fileActions).toBe(fileActions);
    expect(element.maxDefinitionBytes).toBe(4096);
    expect(element.hasAttribute("full-window")).toBe(true);
    expect((raw as Record<string, unknown>).hostNote).toBe("mine");
    await until(() => element.shadowRoot?.querySelector("[data-file-save]"));
    expect(element.shadowRoot!.querySelector<HTMLElement>("[data-file-save]")!.hidden).toBe(false);
    element.fullWindow = false;
  });
});
