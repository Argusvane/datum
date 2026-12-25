// @vitest-environment jsdom
// The guard a binding puts on a component that acts in its own handlers (render/live/read-only-guard.ts).
import { beforeEach, describe, expect, it } from "vitest";
import { readOnlyGuard } from "../../form-engine/render/live/index.js";

describe("readOnlyGuard", () => {
  let field: HTMLElement;
  let inner: HTMLElement;
  let outside: HTMLElement;
  let heard: string[];
  let remove: () => void;

  beforeEach(() => {
    document.body.innerHTML = '<div data-readonly="true"><x-list></x-list><p></p></div>';
    field = document.body.querySelector("div")!;
    outside = field.querySelector("p")!;
    const host = field.querySelector("x-list")!;
    inner = document.createElement("button");
    host.attachShadow({ mode: "open" }).append(inner);
    heard = [];
    for (const target of [inner, outside])
      for (const type of ["mousedown", "click", "keydown", "beforeinput"])
        target.addEventListener(type, () => heard.push(type));
    remove = readOnlyGuard("x-list")(field);
  });

  const send = (target: HTMLElement, event: Event): boolean => target.dispatchEvent(event);
  const options = { bubbles: true, composed: true, cancelable: true };
  const all = (target: HTMLElement): boolean[] => [
    send(target, new MouseEvent("mousedown", options)),
    send(target, new MouseEvent("click", options)),
    send(target, new KeyboardEvent("keydown", { ...options, key: "Enter" })),
    send(target, new InputEvent("beforeinput", options))
  ];

  it("refuses the pointer, the keys and text put in without a key before the component hears them", () => {
    expect(all(inner)).toEqual([false, false, false, false]);
    expect(heard).toEqual([]);
  });

  it("lets Tab and Shift through, and everything outside the named component", () => {
    for (const key of ["Tab", "Shift"])
      expect(send(inner, new KeyboardEvent("keydown", { ...options, key }))).toBe(true);
    expect(all(outside)).toEqual([true, true, true, true]);
  });

  it("refuses nothing in a field that is not read-only, nor once it is removed", () => {
    field.dataset["readonly"] = "false";
    expect(all(inner)).toEqual([true, true, true, true]);
    field.dataset["readonly"] = "true";
    remove();
    expect(all(inner)).toEqual([true, true, true, true]);
  });
});
