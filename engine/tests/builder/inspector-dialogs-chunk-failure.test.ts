// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels,
  type DatumBuilderPropertiesElement
} from "../../form-engine/builder/web-component/builder-panels.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * The inspector's dialogs load as a chunk of their own on the first press that opens one. A load
 * that fails (a chunk the server lost, a network hiccup) is told to the host as a `datum-error`, the
 * panel stays usable, and the next press asks for the chunk again. A press whose component the
 * author has left by the time the chunk arrives opens nothing.
 */

const chunk = vi.hoisted(() => ({ fail: true, asked: 0, arrived: Promise.resolve(), landed: false }));

vi.mock("../../form-engine/builder/web-component/panels/inspector-dialogs.js", async (importOriginal) => {
  chunk.asked += 1;
  if (chunk.fail) {
    throw new Error("the dialogs' chunk is not on the server");
  }
  await chunk.arrived;
  const module = await importOriginal();
  chunk.landed = true;
  return module;
});

defineBuilderPanels();

afterEach(() => {
  document.body.innerHTML = "";
});

const form = (): ComponentNode =>
  ({
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [
        {
          id: "answer",
          type: "radio",
          configuration: {
            label: "Answer",
            options: [
              { value: "yes", label: "Yes" },
              { value: "no", label: "No" }
            ]
          }
        },
        { id: "other", type: "radio", configuration: { label: "Other", options: [{ value: "a", label: "A" }] } }
      ]
    }
  }) as ComponentNode;

const dialogs = (root: ShadowRoot): HTMLDialogElement[] => [
  ...root.querySelectorAll<HTMLDialogElement>("dialog[data-options-dialog]")
];
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("the inspector's dialogs when their chunk does not load", () => {
  it("tells the host, leaves the panel usable, and loads on the next press", async () => {
    const controller = new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });
    const panel = document.createElement(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement;
    panel.controller = controller;
    const errors: Array<{ code: string; message: string; cause: unknown }> = [];
    document.body.addEventListener("datum-error", (event) => errors.push((event as CustomEvent).detail));
    document.body.append(panel);
    controller.select("answer");
    const root = panel.shadowRoot!;

    const edit = root.querySelector<HTMLButtonElement>("[data-options-edit]")!;
    edit.focus();
    edit.click();
    await vi.waitFor(() => expect(errors).toHaveLength(1), { timeout: 5000 });
    expect(errors[0]).toMatchObject({ code: "file.unavailable", message: "The editor didn't load. Try again." });
    expect(errors[0]!.cause).toBeInstanceOf(Error);
    expect(dialogs(root)).toEqual([]);
    // The panel is as it was: focus on the button pressed, and its boxes still draft.
    expect(root.activeElement).toBe(edit);
    const label = root.querySelector<HTMLInputElement>('[data-prop="label"]')!;
    label.value = "Your answer";
    label.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(controller.draftProperty("answer", "label")).toBe("Your answer");

    // The next press asks again; one made on a component left before the chunk arrives opens nothing.
    chunk.fail = false;
    let release: () => void = () => undefined;
    chunk.arrived = new Promise<void>((resolve) => {
      release = resolve;
    });
    root.querySelector<HTMLElement>("[data-options-edit]")!.click();
    await settle();
    expect(chunk.asked).toBe(2);
    controller.select("other");
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('input[data-prop="id"]')?.value).toBe("other"));
    release();
    await vi.waitFor(() => expect(chunk.landed).toBe(true), { timeout: 5000 });
    await settle();
    expect(dialogs(root)).toEqual([]);
    expect(errors).toHaveLength(1);

    // In now: a press opens at once.
    root.querySelector<HTMLElement>("[data-options-edit]")!.click();
    expect(dialogs(root)).toHaveLength(1);
    expect(dialogs(root)[0]!.dataset.optionsPath).toBe("options");
    expect(root.querySelector("dialog[data-options-dialog] h4")?.textContent).toBe("Options — Other");
    expect(chunk.asked).toBe(2);
  });
});
