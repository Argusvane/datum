// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * The page's scroll lock is shared by the builders on it: the first to go full window saves the
 * page's own `overflow`, and only the last to leave (by leaving full window or the page) puts it
 * back, whatever order they come and go in.
 */

defineDatumBuilderElement();

const ORIGINAL = "scroll";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.style.overflow = "";
});

const formRoot = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "Intake" },
  children: { content: [{ id: "fullName", type: "text", configuration: { label: "Full name" } }] }
});

function mount(): DatumBuilderElement {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  element.options = { initialRoot: formRoot(), componentTypes: [{ type: "text", label: "Text" }] };
  document.body.append(element);
  return element;
}

const overflow = (): string => document.documentElement.style.overflow;

type Step = ["enter" | "leave" | "remove", "a" | "b"];

/** Every order of A and B entering full window and then each leaving, by the attribute or by removal. */
function orders(): Step[][] {
  const out: Step[][] = [];
  for (const first of ["a", "b"] as const) {
    const second = first === "a" ? "b" : "a";
    for (const leaveFirst of ["a", "b"] as const) {
      const leaveSecond = leaveFirst === "a" ? "b" : "a";
      for (const how1 of ["leave", "remove"] as const) {
        for (const how2 of ["leave", "remove"] as const) {
          out.push([
            ["enter", first],
            ["enter", second],
            [how1, leaveFirst],
            [how2, leaveSecond]
          ]);
        }
      }
    }
  }
  return out;
}

describe("the page scroll lock across two builders", () => {
  it("stays locked while either is full window and ends with the page's own overflow, in any order", () => {
    for (const steps of orders()) {
      document.body.innerHTML = "";
      document.documentElement.style.overflow = ORIGINAL;
      const builders = { a: mount(), b: mount() };
      const full = new Set<string>();
      for (const [action, who] of steps) {
        if (action === "enter") {
          builders[who].fullWindow = true;
          full.add(who);
        } else if (action === "leave") {
          builders[who].fullWindow = false;
          full.delete(who);
        } else {
          builders[who].remove();
          full.delete(who);
        }
        expect(overflow(), `${JSON.stringify(steps)} after ${action} ${who}`).toBe(full.size > 0 ? "hidden" : ORIGINAL);
      }
    }
  });

  it("holds one lock per builder: entering twice, or leaving twice, counts once", () => {
    document.documentElement.style.overflow = ORIGINAL;
    const a = mount();
    const b = mount();
    a.fullWindow = true;
    a.fullWindow = true;
    b.fullWindow = true;
    a.fullWindow = false;
    a.fullWindow = false;
    expect(overflow()).toBe("hidden");
    b.fullWindow = false;
    expect(overflow()).toBe(ORIGINAL);
  });
});
