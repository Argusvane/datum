// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { findByFocusKey, keyedFocusOf } from "../../form-engine/builder/web-component/shared/focus-key.js";
import {
  attributesSelector,
  captureFocusSnapshot,
  inputOfType,
  restoreFocusSnapshot
} from "../../form-engine/builder/web-component/shared/focus-snapshot.js";

afterEach(() => {
  document.body.innerHTML = "";
});

function host(html: string): ShadowRoot {
  const element = document.createElement("div");
  document.body.append(element);
  const root = element.attachShadow({ mode: "open" });
  root.innerHTML = html;
  return root;
}

const byKey = (active: HTMLElement): string | undefined => active.dataset.k;
const bySelector = (active: HTMLElement): string | undefined =>
  active.dataset.k === undefined ? undefined : `[data-k="${active.dataset.k}"]`;

describe("captureFocusSnapshot", () => {
  it("is undefined when nothing is focused, or the focused control has no handle", () => {
    const root = host(`<input data-k="a"><input data-other>`);
    expect(captureFocusSnapshot(root, bySelector)).toBeUndefined();
    root.querySelector<HTMLInputElement>("[data-other]")!.focus();
    expect(captureFocusSnapshot(root, bySelector)).toBeUndefined();
  });

  it("keeps the caret only for the types the caller names", () => {
    const root = host(`<input type="text" data-k="t" value="hello"><input type="search" data-k="s" value="hello">`);
    const text = root.querySelector<HTMLInputElement>('[data-k="t"]')!;
    text.focus();
    text.setSelectionRange(1, 3);
    expect(captureFocusSnapshot(root, bySelector, { caret: inputOfType("text") })).toEqual({
      selector: '[data-k="t"]',
      start: 1,
      end: 3
    });
    const search = root.querySelector<HTMLInputElement>('[data-k="s"]')!;
    search.focus();
    search.setSelectionRange(2, 2);
    expect(captureFocusSnapshot(root, bySelector, { caret: inputOfType("text") })).toEqual({
      selector: '[data-k="s"]',
      start: null,
      end: null
    });
    expect(captureFocusSnapshot(root, bySelector)?.start).toBeNull();
  });

  it("keeps the text as typed when asked", () => {
    const root = host(`<input data-k="a" value="typed">`);
    root.querySelector<HTMLInputElement>("input")!.focus();
    expect(
      captureFocusSnapshot(root, bySelector, { value: (active) => (active as HTMLInputElement).value })?.value
    ).toBe("typed");
  });
});

describe("restoreFocusSnapshot", () => {
  it("focuses what the selector finds and puts the caret back", () => {
    const root = host(`<input type="text" data-k="a" value="hello world">`);
    const found = restoreFocusSnapshot(root, { selector: '[data-k="a"]', start: 2, end: 5 });
    expect(found).toBe(root.querySelector("input"));
    expect(root.activeElement).toBe(found);
    expect([(found as HTMLInputElement).selectionStart, (found as HTMLInputElement).selectionEnd]).toEqual([2, 5]);
  });

  it("writes the text as typed back before focusing", () => {
    const root = host(`<textarea data-k="a">drawn</textarea>`);
    const found = restoreFocusSnapshot(root, { selector: '[data-k="a"]', start: null, end: null, value: "typed" });
    expect((found as HTMLTextAreaElement).value).toBe("typed");
  });

  it("does not throw for a selector it cannot parse, or one that finds nothing", () => {
    const root = host(`<input data-k="a">`);
    expect(restoreFocusSnapshot(root, { selector: '[data-k="a\nb"]', start: null, end: null })).toBeUndefined();
    expect(restoreFocusSnapshot(root, { selector: '[data-k="b"]', start: null, end: null })).toBeUndefined();
    expect(restoreFocusSnapshot(root, undefined)).toBeUndefined();
  });

  it("does not throw for a box with no selection range", () => {
    const root = host(`<input type="checkbox" data-k="a">`);
    expect(restoreFocusSnapshot(root, { selector: '[data-k="a"]', start: 1, end: 1 })).toBe(
      root.querySelector("input")
    );
  });

  it("leaves a control that has focus already as it is, when asked", () => {
    const root = host(`<input type="text" data-k="a" value="hello">`);
    const box = root.querySelector<HTMLInputElement>("input")!;
    box.focus();
    box.setSelectionRange(4, 4);
    restoreFocusSnapshot(root, { selector: '[data-k="a"]', start: 1, end: 1 }, { leaveFocused: true });
    expect(box.selectionStart).toBe(4);
  });
});

describe("attributesSelector", () => {
  it("reads the first attribute that passes, or every one, empty ones by presence", () => {
    const root = host(`<input data-x-a="1" data-x-b="" data-y="2">`);
    const box = root.querySelector("input")!;
    const accepts = (name: string): boolean => name.startsWith("data-x");
    expect(attributesSelector(box, accepts)).toBe('[data-x-a="1"]');
    expect(attributesSelector(box, accepts, { every: true })).toBe('[data-x-a="1"][data-x-b]');
    expect(attributesSelector(box, (name) => name === "data-z")).toBeUndefined();
  });

  it("adds the value of a radio or checkbox when asked for that type", () => {
    const root = host(`<input type="radio" name="r" data-x="pick" value='a"b'>`);
    const box = root.querySelector("input")!;
    const accepts = (name: string): boolean => name === "data-x";
    expect(attributesSelector(box, accepts, { valueFor: ["radio"] })).toBe('[data-x="pick"][value="a\\"b"]');
    expect(attributesSelector(box, accepts, { valueFor: ["checkbox"] })).toBe('[data-x="pick"]');
  });
});

describe("keyed focus", () => {
  it("reads a key and the caret, and finds the control by its key", () => {
    const root = host(`<button data-k="b"></button><textarea data-k="t">abcdef</textarea>`);
    const box = root.querySelector("textarea")!;
    box.focus();
    box.setSelectionRange(1, 4);
    const focus = keyedFocusOf(box, byKey, (element) => element instanceof HTMLTextAreaElement);
    expect(focus).toEqual({ key: "t", start: 1, end: 4 });
    expect(keyedFocusOf(root.querySelector("button"), byKey, () => false)).toEqual({
      key: "b",
      start: null,
      end: null
    });
    expect(keyedFocusOf(null, byKey, () => true)).toBeUndefined();
    expect(findByFocusKey(root, "t", byKey)).toBe(box);
    expect(findByFocusKey(root, "x", byKey)).toBeUndefined();
  });
});
