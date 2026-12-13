// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * `options` set again after the author has edited: only what the assignment carries reaches the
 * controller, so a later assignment without a form (a locale, new component types) keeps the edits
 * and their history, while one with a new `initialRoot` still loads that form.
 */

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

const formRoot = (title: string): ComponentNode =>
  ({
    id: "root",
    type: "form",
    configuration: { title },
    children: { content: [{ id: "name", type: "text", configuration: { label: "Full name" } }] }
  }) as ComponentNode;

const contentIds = (element: DatumBuilderElement): string[] =>
  (element.value.children?.content ?? []).map((node) => node.id);

function mount(): { element: DatumBuilderElement; reasons: string[] } {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  element.options = { initialRoot: formRoot("Loaded"), componentTypes: [{ type: "text", label: "Text" }] };
  document.body.append(element);
  const reasons: string[] = [];
  element.addEventListener("builder-change", (event) =>
    reasons.push((event as CustomEvent<{ reason: string }>).detail.reason)
  );
  return { element, reasons };
}

describe("options set again after an edit", () => {
  it("keeps the edit and its history when the assignment carries no form", () => {
    const { element, reasons } = mount();
    element.controller.add("text");
    const edited = contentIds(element);
    expect(edited).toHaveLength(2);
    expect(element.controller.canUndo()).toBe(true);
    reasons.length = 0;

    element.options = { locale: "en" };
    element.options = { componentTypes: [{ type: "text", label: "Short text" }] };

    expect(contentIds(element)).toEqual(edited);
    expect(element.controller.canUndo()).toBe(true);
    expect(reasons).not.toContain("init");
    // The getter is still everything set so far.
    expect(element.options.initialRoot).toEqual(formRoot("Loaded"));
    expect(element.options.locale).toBe("en");
    expect(element.options.componentTypes).toEqual([{ type: "text", label: "Short text" }]);

    element.controller.undo();
    expect(contentIds(element)).toEqual(["name"]);
  });

  it("loads a new initialRoot in place of the edited form", () => {
    const { element, reasons } = mount();
    element.controller.add("text");
    reasons.length = 0;

    element.options = { initialRoot: formRoot("Opened") };

    expect(element.value.configuration).toEqual({ title: "Opened" });
    expect(contentIds(element)).toEqual(["name"]);
    expect(element.controller.canUndo()).toBe(false);
    expect(reasons).toEqual(["init"]);
  });
});
