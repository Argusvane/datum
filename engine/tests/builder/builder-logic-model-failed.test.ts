// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";

/*
 * A Logic model build that fails (a rule past what the model reads) leaves the Logic workspace
 * standing: it paints no rules and says why, instead of throwing out of its paint.
 */

vi.mock("../../form-engine/builder/logic/logic-model.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../form-engine/builder/logic/logic-model.js")>();
  return {
    ...actual,
    buildLogicModelAndWords: () => {
      throw new RangeError("Maximum call stack size exceeded");
    }
  };
});

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

async function until(check: () => unknown, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  for (;;) {
    if (check()) {
      return;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error("until(): condition not met in time");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("a Logic model build that fails", () => {
  it("paints the workspace with no rules and one worded error, without a Show them button", async () => {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = {
      initialRoot: {
        id: "root",
        type: "form",
        configuration: { title: "Intake" },
        children: {
          content: [
            { id: "a", type: "text", configuration: { label: "A" } },
            { id: "x", type: "text", configuration: { label: "X" }, rules: { visibleWhen: 'a = "1"' } }
          ]
        }
      },
      componentTypes: [{ type: "text", label: "Text" }]
    };
    element.setAttribute("features", "minimal logic");
    document.body.append(element);
    await until(() => element.shadowRoot?.querySelector("datum-builder-logic, [data-tests-panel-item], .canvas"));
    element.setWorkspace("logic");
    const surface = () => element.shadowRoot?.querySelector("datum-builder-logic")?.shadowRoot;
    await until(() => surface()?.querySelector('[data-logic-diagnostic="model-failed"]'));
    const note = surface()!.querySelector('[data-logic-diagnostic="model-failed"]')!;
    expect(note.textContent).toContain("The rules could not be listed");
    expect(note.textContent).toContain("Maximum call stack size exceeded");
    expect(note.querySelector("[data-logic-spotlight]")).toBeNull();
    expect(surface()!.querySelector("[data-logic-rule]")).toBeNull();
  });
});
