import { describe, expect, it } from "vitest";

import type { TranslationPrefix } from "../../form-engine/core/localization/translations.js";
import {
  PRUNED_KEPT,
  PrunedTranslations,
  underPrefix,
  type PrunedTranslation
} from "../../form-engine/builder/pruned-translations.js";

/*
 * Translations pruned with what the author removed, held by prefix against an Undo: held,
 * taken back, let go past the cap.
 */

function page(id: string): TranslationPrefix {
  return { kind: "journeys", owner: "j1", path: ["pages", id] };
}

function item(pageId: string, field: string, text = field): PrunedTranslation {
  return {
    locale: "fr",
    address: { kind: "journeys", owner: "j1", path: ["pages", pageId, field] },
    entry: { text, source: "0" }
  };
}

describe("PrunedTranslations", () => {
  it("gives back what was held under a prefix, once", () => {
    const pruned = new PrunedTranslations(PRUNED_KEPT);
    const held = [item("p1", "title"), item("p1", "help")];
    pruned.hold(page("p1"), held);
    expect(pruned.size).toBe(1);
    expect(pruned.take(page("p1"))).toEqual(held);
    expect(pruned.take(page("p1"))).toEqual([]);
    expect(pruned.size).toBe(0);
  });

  it("gives nothing back for a prefix it does not hold", () => {
    const pruned = new PrunedTranslations(PRUNED_KEPT);
    pruned.hold(page("p1"), [item("p1", "title")]);
    expect(pruned.take(page("p2"))).toEqual([]);
    expect(pruned.size).toBe(1);
  });

  it("lets the oldest prefix go past the cap", () => {
    const pruned = new PrunedTranslations(2);
    pruned.hold(page("p1"), [item("p1", "title")]);
    pruned.hold(page("p2"), [item("p2", "title")]);
    pruned.hold(page("p3"), [item("p3", "title")]);
    expect(pruned.size).toBe(2);
    expect(pruned.take(page("p1"))).toEqual([]);
    expect(pruned.take(page("p2"))).toHaveLength(1);
    expect(pruned.take(page("p3"))).toHaveLength(1);
  });

  it("makes a prefix held again the newest, so the oldest other prefix goes first", () => {
    const pruned = new PrunedTranslations(2);
    pruned.hold(page("p1"), [item("p1", "title", "old")]);
    pruned.hold(page("p2"), [item("p2", "title")]);
    pruned.hold(page("p1"), [item("p1", "title", "new")]);
    pruned.hold(page("p3"), [item("p3", "title")]);
    expect(pruned.take(page("p2"))).toEqual([]);
    expect(pruned.take(page("p1")).map((held) => held.entry.text)).toEqual(["new"]);
    expect(pruned.take(page("p3"))).toHaveLength(1);
  });

  it("takes the entries picked across prefixes, keeps the rest in place and lets an emptied prefix go", () => {
    const pruned = new PrunedTranslations(3);
    pruned.hold(page("p1"), [item("p1", "title"), item("p1", "help")]);
    pruned.hold(page("p2"), [item("p2", "title")]);
    pruned.hold(page("p3"), [item("p3", "help")]);
    const taken = pruned.takeWhere((held) => held.address.path[2] === "title");
    expect(taken.map((held) => held.address.path.join("/"))).toEqual(["pages/p1/title", "pages/p2/title"]);
    expect(pruned.size).toBe(2);
    // p1 kept its place, the oldest: one more prefix lets it go first.
    pruned.hold(page("p4"), [item("p4", "title")]);
    pruned.hold(page("p5"), [item("p5", "title")]);
    expect(pruned.take(page("p1"))).toEqual([]);
    expect(pruned.take(page("p3"))).toHaveLength(1);
  });

  it("forgets every prefix holding an entry picked", () => {
    const pruned = new PrunedTranslations(PRUNED_KEPT);
    pruned.hold(page("p1"), [item("p1", "title")]);
    pruned.hold(page("p2"), [item("p2", "title")]);
    pruned.hold({ kind: "journeys", owner: "j2" }, [
      { locale: "fr", address: { kind: "journeys", owner: "j2", path: ["name"] }, entry: { text: "x", source: "0" } }
    ]);
    pruned.forget((held) => underPrefix(held.address, { kind: "journeys", owner: "j1" }));
    expect(pruned.size).toBe(1);
    expect(pruned.take({ kind: "journeys", owner: "j2" })).toHaveLength(1);
  });

  it("lets everything go on clear", () => {
    const pruned = new PrunedTranslations(PRUNED_KEPT);
    pruned.hold(page("p1"), [item("p1", "title")]);
    pruned.hold(page("p2"), [item("p2", "title")]);
    pruned.clear();
    expect(pruned.size).toBe(0);
    expect(pruned.take(page("p1"))).toEqual([]);
  });
});

describe("underPrefix", () => {
  const address = { kind: "journeys" as const, owner: "j1", path: ["pages", "p1", "title"] };

  it("matches the same kind and owner with no path, and a path that leads to the address", () => {
    expect(underPrefix(address, { kind: "journeys", owner: "j1" })).toBe(true);
    expect(underPrefix(address, { kind: "journeys", owner: "j1", path: ["pages", "p1"] })).toBe(true);
    expect(underPrefix(address, { kind: "journeys", owner: "j1", path: ["pages", "p1", "title"] })).toBe(true);
  });

  it("does not match another kind, owner or path", () => {
    expect(underPrefix(address, { kind: "pdf", owner: "j1" })).toBe(false);
    expect(underPrefix(address, { kind: "journeys", owner: "j2" })).toBe(false);
    expect(underPrefix(address, { kind: "journeys", owner: "j1", path: ["pages", "p2"] })).toBe(false);
  });

  it("does not match a prefix whose path is longer than the address's", () => {
    expect(underPrefix(address, { kind: "journeys", owner: "j1", path: ["pages", "p1", "title", "more"] })).toBe(false);
  });
});
