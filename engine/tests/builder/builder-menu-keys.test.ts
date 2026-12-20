// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { ANY_MENU_ITEM, menuItemsOf, rovingIndex } from "../../form-engine/builder/web-component/shared/menu-keys.js";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("rovingIndex", () => {
  it("steps down and up, wrapping at both ends", () => {
    expect(rovingIndex("ArrowDown", 0, 3)).toBe(1);
    expect(rovingIndex("ArrowDown", 2, 3)).toBe(0);
    expect(rovingIndex("ArrowUp", 1, 3)).toBe(0);
    expect(rovingIndex("ArrowUp", 0, 3)).toBe(2);
  });

  it("jumps to the ends with Home and End", () => {
    expect(rovingIndex("Home", 2, 3)).toBe(0);
    expect(rovingIndex("End", 0, 3)).toBe(2);
  });

  it("enters from outside the items at the first going down and the last going up", () => {
    expect(rovingIndex("ArrowDown", -1, 4)).toBe(0);
    expect(rovingIndex("ArrowUp", -1, 4)).toBe(3);
  });

  it("has nowhere to go with no items, or for another key", () => {
    expect(rovingIndex("ArrowDown", -1, 0)).toBeUndefined();
    expect(rovingIndex("Home", 0, 0)).toBeUndefined();
    expect(rovingIndex("ArrowLeft", 0, 3)).toBeUndefined();
    expect(rovingIndex("Tab", 0, 3)).toBeUndefined();
    expect(rovingIndex("Enter", 0, 3)).toBeUndefined();
  });
});

describe("menuItemsOf", () => {
  function menu(html: string): HTMLElement {
    const element = document.createElement("div");
    element.setAttribute("role", "menu");
    element.innerHTML = html;
    document.body.append(element);
    return element;
  }

  it("lists the items in order, passing over a hidden item, one in a hidden group and a disabled one", () => {
    const list = menu(`
      <button role="menuitem" data-n="a"></button>
      <button role="menuitem" data-n="b" hidden></button>
      <div hidden><button role="menuitem" data-n="c"></button></div>
      <button role="menuitem" data-n="d" disabled></button>
      <button role="menuitem" data-n="e"></button>`);
    expect(menuItemsOf(list).map((item) => item.dataset.n)).toEqual(["a", "e"]);
  });

  it("keeps an aria-disabled item reachable", () => {
    const list = menu(`<button role="menuitem" data-n="a" aria-disabled="true"></button>`);
    expect(menuItemsOf(list).map((item) => item.dataset.n)).toEqual(["a"]);
  });

  it("does not read a hidden menu itself as hiding its items", () => {
    const list = menu(`<button role="menuitem" data-n="a"></button>`);
    list.hidden = true;
    expect(menuItemsOf(list).map((item) => item.dataset.n)).toEqual(["a"]);
  });

  it("lists plain, tickable and either-or items together when asked for items of any kind", () => {
    const list = menu(`
      <button role="menuitem" data-n="a"></button>
      <button role="menuitemcheckbox" aria-checked="true" data-n="b"></button>
      <div role="separator"></div>
      <button role="menuitemradio" aria-checked="false" data-n="c"></button>
      <button role="menuitemcheckbox" data-n="d" hidden></button>`);
    expect(menuItemsOf(list, ANY_MENU_ITEM).map((item) => item.dataset.n)).toEqual(["a", "b", "c"]);
    expect(menuItemsOf(list).map((item) => item.dataset.n)).toEqual(["a"]);
  });

  it("takes another selector, and no menu at all", () => {
    const list = menu(`<button class="x" data-n="a"></button><button role="menuitem" data-n="b"></button>`);
    expect(menuItemsOf(list, ".x").map((item) => item.dataset.n)).toEqual(["a"]);
    expect(menuItemsOf(null)).toEqual([]);
    expect(menuItemsOf(undefined)).toEqual([]);
  });
});
