import { describe, expect, it } from "vitest";

import { Listeners } from "../../form-engine/builder/listeners.js";

/*
 * A list of callbacks: added, told over a copy, taken off by the function `add` returns or all at once by `clear`.
 */

describe("Listeners", () => {
  it("tells every listener with the arguments given", () => {
    const list = new Listeners<[string, number]>();
    const heard: string[] = [];
    list.add((word, count) => heard.push(`a:${word}:${count}`));
    list.add((word, count) => heard.push(`b:${word}:${count}`));
    list.notify("moved", 2);
    expect(heard).toEqual(["a:moved:2", "b:moved:2"]);
  });

  it("takes a listener off with the function add returned", () => {
    const list = new Listeners();
    let told = 0;
    const off = list.add(() => (told += 1));
    list.notify();
    off();
    list.notify();
    expect(told).toBe(1);
    expect(list.size).toBe(0);
  });

  it("tells a function added twice once", () => {
    const list = new Listeners();
    let told = 0;
    const listener = (): void => {
      told += 1;
    };
    list.add(listener);
    list.add(listener);
    list.notify();
    expect(told).toBe(1);
    expect(list.size).toBe(1);
  });

  it("still tells, in this telling, a listener removed during it, and not in the next", () => {
    const list = new Listeners();
    const heard: string[] = [];
    let offB: () => void = () => undefined;
    list.add(() => {
      heard.push("a");
      offB();
    });
    offB = list.add(() => heard.push("b"));
    list.notify();
    list.notify();
    expect(heard).toEqual(["a", "b", "a"]);
  });

  it("tells a listener added during a telling from the next one", () => {
    const list = new Listeners();
    const heard: string[] = [];
    let added = false;
    list.add(() => {
      heard.push("a");
      if (!added) {
        added = true;
        list.add(() => heard.push("b"));
      }
    });
    list.notify();
    expect(heard).toEqual(["a"]);
    list.notify();
    expect(heard).toEqual(["a", "a", "b"]);
  });

  it("takes every listener off with clear, and an old remover is harmless afterwards", () => {
    const list = new Listeners();
    const heard: string[] = [];
    const offA = list.add(() => heard.push("a"));
    list.add(() => heard.push("b"));
    list.clear();
    list.notify();
    expect(heard).toEqual([]);
    expect(list.size).toBe(0);
    offA();
    expect(list.size).toBe(0);
    list.add(() => heard.push("c"));
    list.notify();
    expect(heard).toEqual(["c"]);
  });

  it("finishes a telling over its copy when a listener clears during it", () => {
    const list = new Listeners();
    const heard: string[] = [];
    list.add(() => {
      heard.push("a");
      list.clear();
    });
    list.add(() => heard.push("b"));
    list.notify();
    expect(heard).toEqual(["a", "b"]);
    list.notify();
    expect(heard).toEqual(["a", "b"]);
  });

  it("counts its listeners", () => {
    const list = new Listeners();
    expect(list.size).toBe(0);
    const off = list.add(() => undefined);
    list.add(() => undefined);
    expect(list.size).toBe(2);
    off();
    expect(list.size).toBe(1);
  });
});
