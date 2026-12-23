import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../src/form.js";
import type { DatumFormElement } from "../src/form.js";
import type { DraftStore, FormDraft, FormDefinition } from "@argusvane/datum-engine";

/*
 * The draft store's writes go out one at a time, in the order they were asked for: the newest
 * answers are the ones stored, and a cleared draft stays cleared, however slow the store is.
 */

const definition = {
  id: "order",
  version: "1.0.0",
  schemaVersion: "1.0.0",
  root: {
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [
        { id: "name", type: "text", configuration: { label: "Name" } },
        { id: "more", type: "text", configuration: { label: "More" } }
      ]
    }
  }
} as FormDefinition;

interface SlowStore extends DraftStore {
  /** What the store was asked and what it did, in order: `start one`, `done one`, `delete`. */
  log: string[];
  /** How long after it is applied a save, by its answer, or `delete` is answered. */
  answers: Record<string, number>;
  drafts: Map<string, FormDraft>;
}

/** A store whose nth save takes the nth of `delays` (the last one's for the rest); `Infinity` never ends. */
function slowStore(...delays: number[]): SlowStore {
  const log: string[] = [];
  const drafts = new Map<string, FormDraft>();
  const answers: Record<string, number> = {};
  const answered = (what: string): Promise<void> | undefined =>
    answers[what] === undefined ? undefined : new Promise((resolve) => setTimeout(resolve, answers[what]));
  let saves = 0;
  return {
    log,
    answers,
    drafts,
    save: (draft) => {
      const delay = delays[Math.min(saves, delays.length - 1)] ?? 0;
      saves += 1;
      const answer = String(draft.values.name);
      log.push(`start ${answer}`);
      return new Promise<void>((resolve) => {
        if (delay !== Infinity) {
          setTimeout(() => {
            drafts.set(draft.id, structuredClone(draft));
            log.push(`done ${answer}`);
            resolve(answered(answer));
          }, delay);
        }
      });
    },
    load: async (id) => {
      const draft = drafts.get(id);
      if (!draft) {
        throw new Error("no draft");
      }
      return draft;
    },
    list: async () => [],
    delete: async (id) => {
      log.push("delete");
      drafts.delete(id);
      await answered("delete");
    }
  };
}

async function mount(
  store: DraftStore,
  key = "k",
  of = definition
): Promise<{ form: DatumFormElement; errors: string[] }> {
  const form = document.createElement("datum-form") as DatumFormElement;
  const errors: string[] = [];
  form.addEventListener("datum-error", (event) => errors.push((event as CustomEvent).detail.code));
  form.draft = key;
  form.draftStore = store;
  form.definition = of;
  document.body.append(form);
  await vi.advanceTimersByTimeAsync(0);
  await form.ready;
  return { form, errors };
}

/** Types an answer and lets the autosave's pause pass, so its save has been asked for. */
async function typed(form: DatumFormElement, answer: string): Promise<void> {
  form.runtime!.setValue("name", answer);
  await vi.advanceTimersByTimeAsync(300);
}

const stored = (store: SlowStore, key = "k"): unknown => store.drafts.get(key)?.values.name;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("draft writes in order", () => {
  it("keeps the newest answers when an earlier save is the slower one", async () => {
    const store = slowStore(1500, 100);
    const { form } = await mount(store);
    await typed(form, "one");
    await typed(form, "two");
    await typed(form, "three");
    await vi.advanceTimersByTimeAsync(5000);
    // What was asked while the first was out is one save, of the answers as they stood when it went.
    expect(store.log).toEqual(["start one", "done one", "start three", "done three"]);
    expect(stored(store)).toBe("three");
  });

  it("keeps a draft cleared when a save was still out", async () => {
    const store = slowStore(1500);
    const { form } = await mount(store);
    await typed(form, "one");
    await typed(form, "two");
    const cleared = form.clearDraft();
    await vi.advanceTimersByTimeAsync(5000);
    await cleared;
    expect(store.log).toEqual(["start one", "done one", "delete"]);
    expect(await form.hasDraft()).toBe(false);
  });

  it("saves what is typed after a clear behind the removal", async () => {
    const store = slowStore(1500, 100);
    const { form } = await mount(store);
    await typed(form, "one");
    const cleared = form.clearDraft();
    await typed(form, "two");
    await vi.advanceTimersByTimeAsync(5000);
    await cleared;
    expect(store.log).toEqual(["start one", "done one", "delete", "start two", "done two"]);
  });

  it("puts saveDraft() in the same line, and resolves it once its answers are stored", async () => {
    const store = slowStore(1500, 100);
    const { form } = await mount(store);
    await typed(form, "one");
    form.runtime!.setValue("name", "two");
    const saved = form.saveDraft();
    const cleared = form.clearDraft();
    await vi.advanceTimersByTimeAsync(5000);
    expect((await saved).id).toBe("k");
    await cleared;
    expect(store.log).toEqual(["start one", "done one", "start two", "done two", "delete"]);
    expect(await form.hasDraft()).toBe(false);
  });

  it("puts the save a page change makes in the same line", async () => {
    const store = slowStore(1500, 100);
    const { form } = await mount(store, "k", {
      ...definition,
      journey: {
        journeys: [
          {
            id: "j",
            pages: [
              { id: "first", components: ["name"] },
              { id: "last", components: ["more"] }
            ]
          }
        ]
      }
    } as FormDefinition);
    form.journey = "j";
    await vi.advanceTimersByTimeAsync(0);
    await form.ready;
    await typed(form, "one");
    form.runtime!.setValue("name", "two");
    await form.runtime!.nextPage();
    expect(form.page).toBe("last");
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.log).toEqual(["start one", "done one", "start two", "done two"]);
    expect(store.drafts.get("k")?.state.journey?.page).toBe("last");
  });

  it("goes on past a store that does not answer, and tells the page once of a save that fails", async () => {
    const store = slowStore(Infinity, 100);
    const { form, errors } = await mount(store);
    await typed(form, "one");
    await typed(form, "two");
    const cleared = form.clearDraft();
    await vi.advanceTimersByTimeAsync(15000);
    await cleared;
    expect(store.log).toEqual(["start one", "delete"]);
    await typed(form, "three");
    await vi.advanceTimersByTimeAsync(100);
    expect(stored(store)).toBe("three");
    store.save = () => Promise.reject(new Error("storage full"));
    await typed(form, "four");
    expect(errors).toEqual(["draft.save-failed"]);
  });

  it("clears the draft again when a save it stopped waiting for lands after all", async () => {
    const store = slowStore(20000);
    const { form } = await mount(store);
    await typed(form, "one");
    const cleared = form.clearDraft();
    await vi.advanceTimersByTimeAsync(15000);
    await cleared;
    await vi.advanceTimersByTimeAsync(10000);
    expect(store.log).toEqual(["start one", "delete", "done one", "delete"]);
    expect(await form.hasDraft()).toBe(false);
  });

  it("saves the newest answers again when an older save lands on them", async () => {
    const store = slowStore(20000, 100);
    const { form } = await mount(store);
    await typed(form, "one");
    await typed(form, "two");
    await vi.advanceTimersByTimeAsync(30000);
    expect(store.log).toEqual(["start one", "start two", "done two", "done one", "start two", "done two"]);
    expect(stored(store)).toBe("two");
  });

  it("clears the draft again when an older save lands before the removal is answered", async () => {
    const store = slowStore(20000);
    store.answers.delete = 8000;
    const { form } = await mount(store);
    await typed(form, "one");
    let hasDraft: boolean | undefined;
    void form.clearDraft().then(async () => {
      hasDraft = await form.hasDraft();
    });
    await vi.advanceTimersByTimeAsync(60000);
    expect(store.log).toEqual(["start one", "delete", "done one", "delete"]);
    // The caller is told once the draft is gone, not between the two removals.
    expect(hasDraft).toBe(false);
  });

  it("saves the newest answers again when an older save lands before theirs is answered", async () => {
    const store = slowStore(20000, 100);
    store.answers.two = 8000;
    const { form } = await mount(store);
    await typed(form, "one");
    await typed(form, "two");
    await vi.advanceTimersByTimeAsync(60000);
    expect(store.log).toEqual(["start one", "start two", "done two", "done one", "start two", "done two"]);
    expect(stored(store)).toBe("two");
  });

  it("clears the draft again when the save sent after the removal fails", async () => {
    const store = slowStore(20000);
    const { form, errors } = await mount(store);
    await typed(form, "one");
    const cleared = form.clearDraft();
    await vi.advanceTimersByTimeAsync(15000);
    await cleared;
    store.save = () => new Promise((_, reject) => setTimeout(() => reject(new Error("storage full")), 10000));
    await typed(form, "two");
    await vi.advanceTimersByTimeAsync(20000);
    expect(store.log).toEqual(["start one", "delete", "done one", "delete"]);
    expect(await form.hasDraft()).toBe(false);
    expect(errors).toEqual(["draft.save-failed"]);
  });

  it("sends what waits as the page is left, and puts the store right when the page comes back", async () => {
    const store = slowStore(1500, 100);
    const { form } = await mount(store);
    await typed(form, "one");
    await typed(form, "two");
    expect(store.log).toEqual(["start one"]);
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.log).toEqual(["start one", "start two"]);
    // Kept in the browser's memory, the page hears the older save land over the newer one.
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.log).toEqual(["start one", "start two", "done two", "done one", "start two", "done two"]);
    expect(stored(store)).toBe("two");
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.log).toHaveLength(6);
  });

  it("saves what was typed since the last pause as the page is left, once", async () => {
    const store = slowStore(100);
    const { form } = await mount(store);
    form.runtime!.setValue("name", "on");
    await vi.advanceTimersByTimeAsync(100);
    form.runtime!.setValue("name", "one");
    await vi.advanceTimersByTimeAsync(100);
    expect(store.log).toEqual([]);
    window.dispatchEvent(new Event("pagehide"));
    // At once: no timer runs in a page that is gone.
    await vi.advanceTimersByTimeAsync(0);
    expect(store.log).toEqual(["start one"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.log).toEqual(["start one", "done one"]);
    expect(stored(store)).toBe("one");
  });

  it("keeps a cleared draft cleared as the page is left, with an autosave armed when it was cleared", async () => {
    const store = slowStore(0);
    const { form } = await mount(store);
    form.runtime!.setValue("name", "one");
    await vi.advanceTimersByTimeAsync(100);
    await form.clearDraft();
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.log).toEqual(["delete"]);
    expect(await form.hasDraft()).toBe(false);
  });

  it("sends the newest answers last, and once, as the page is left with an earlier save still out", async () => {
    const store = slowStore(1500, 100);
    const { form } = await mount(store);
    await typed(form, "one");
    form.runtime!.setValue("name", "two");
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.log).toEqual(["start one", "start two"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(stored(store)).toBe("two");
    // With a save waiting behind the one out, what is typed since goes with it.
    store.log.length = 0;
    store.answers.three = 1500;
    await typed(form, "three");
    await typed(form, "four");
    form.runtime!.setValue("name", "five");
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.log.filter((line) => line.startsWith("start"))).toEqual(["start three", "start five"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(stored(store)).toBe("five");
  });

  it("goes on saving in a page that was left and came back", async () => {
    const store = slowStore(100);
    const { form } = await mount(store);
    form.runtime!.setValue("name", "one");
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.log).toEqual(["start one"]);
    await vi.advanceTimersByTimeAsync(1000);
    await typed(form, "two");
    await vi.advanceTimersByTimeAsync(1000);
    form.runtime!.setValue("name", "three");
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.log).toEqual(["start one", "done one", "start two", "done two", "start three", "done three"]);
  });

  it("listens for the page being left only while an autosave is armed or a write waits", async () => {
    const heard = new Set<unknown>();
    const add = vi.spyOn(window, "addEventListener").mockImplementation((type, listener) => {
      if (type === "pagehide") {
        heard.add(listener);
      }
    });
    const remove = vi.spyOn(window, "removeEventListener").mockImplementation((type, listener) => {
      if (type === "pagehide") {
        heard.delete(listener);
      }
    });
    try {
      const { form } = await mount(slowStore(0));
      expect(heard.size).toBe(0);
      form.runtime!.setValue("name", "one");
      expect(heard.size).toBe(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(heard.size).toBe(0);
      form.runtime!.setValue("name", "two");
      await form.clearDraft();
      expect(heard.size).toBe(0);
      form.runtime!.setValue("name", "three");
      expect(heard.size).toBe(1);
      form.remove();
      await vi.advanceTimersByTimeAsync(0);
      expect(heard.size).toBe(0);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it("holds the same key in another store for another draft", async () => {
    const before = slowStore(1500, 100);
    const after = slowStore(100);
    const { form } = await mount(before);
    await typed(form, "one");
    await typed(form, "two");
    form.draftStore = after;
    await vi.advanceTimersByTimeAsync(0);
    await form.ready;
    const cleared = form.clearDraft();
    await vi.advanceTimersByTimeAsync(5000);
    await cleared;
    // The removal is the new store's alone: the save waiting for the old one still goes there.
    expect(before.log[2]).toMatch(/^start /);
    expect(before.log).toHaveLength(4);
    expect(after.log).toEqual(["delete"]);
  });

  it("clears an old store's draft again there, not in the store that took its place", async () => {
    const before = slowStore(20000);
    const after = slowStore(100);
    const { form } = await mount(before);
    await typed(form, "one");
    const cleared = form.clearDraft();
    await vi.advanceTimersByTimeAsync(15000);
    await cleared;
    form.draftStore = after;
    await vi.advanceTimersByTimeAsync(0);
    await form.ready;
    await typed(form, "two");
    await vi.advanceTimersByTimeAsync(10000);
    expect(before.log).toEqual(["start one", "delete", "done one", "delete"]);
    expect(stored(before)).toBeUndefined();
    expect(after.log).toEqual(["start two", "done two"]);
  });

  it("knows a `draft-store` server's draft again after the form is rebuilt", async () => {
    const log: string[] = [];
    vi.stubGlobal("fetch", (_: string, init?: RequestInit) => {
      log.push(`start ${init?.method}`);
      return new Promise<Response>((resolve) =>
        setTimeout(() => {
          log.push(`done ${init?.method}`);
          resolve(new Response(null, { status: 204 }));
        }, 1500)
      );
    });
    try {
      const { form } = await mount(slowStore(0));
      form.setAttribute("draft-store", "server:/api/drafts");
      form.draftStore = undefined;
      await vi.advanceTimersByTimeAsync(0);
      await form.ready;
      await typed(form, "one");
      await typed(form, "two");
      form.definition = { ...definition, version: "1.0.1" };
      await vi.advanceTimersByTimeAsync(0);
      await form.ready;
      const cleared = form.clearDraft();
      await vi.advanceTimersByTimeAsync(5000);
      await cleared;
      expect(log).toEqual(["start PUT", "done PUT", "start DELETE", "done DELETE"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sends each save to the key and the store it was asked for, across a change of both", async () => {
    const before = slowStore(1500, 100);
    const after = slowStore(100);
    const { form } = await mount(before);
    await typed(form, "one");
    form.runtime!.setValue("name", "two");
    const saved = form.saveDraft();
    form.draft = "next";
    form.draftStore = after;
    await vi.advanceTimersByTimeAsync(0);
    await form.ready;
    await typed(form, "three");
    await vi.advanceTimersByTimeAsync(5000);
    await saved;
    expect(before.log).toEqual(["start one", "done one", "start two", "done two"]);
    expect(stored(before)).toBe("two");
    expect(after.log).toEqual(["start three", "done three"]);
    expect(stored(after, "next")).toBe("three");
  });

  it("still drops an autosave that has not been asked for when the element is detached", async () => {
    const store = slowStore(100);
    const { form } = await mount(store);
    form.runtime!.setValue("name", "one");
    await vi.advanceTimersByTimeAsync(100);
    form.remove();
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.log).toEqual([]);
  });
});
