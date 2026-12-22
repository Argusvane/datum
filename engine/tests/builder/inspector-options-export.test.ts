// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels,
  type DatumBuilderPropertiesElement
} from "../../form-engine/builder/web-component/builder-panels.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * The options editor's Export: the download's object URL outlives the click, revoked a second
 * later, since the browser may read the file only after the click has returned. jsdom has no
 * object URLs, so they are stubbed and the anchor's click is caught.
 */

defineBuilderPanels();

const urlStatics = URL as unknown as {
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
};
const urlDescriptors = {
  createObjectURL: Object.getOwnPropertyDescriptor(URL, "createObjectURL"),
  revokeObjectURL: Object.getOwnPropertyDescriptor(URL, "revokeObjectURL")
};
const downloads: string[] = [];
const revoke = vi.fn();

beforeEach(() => {
  downloads.length = 0;
  revoke.mockReset();
  urlStatics.createObjectURL = () => "blob:stub-1";
  urlStatics.revokeObjectURL = revoke;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const [name, descriptor] of Object.entries(urlDescriptors)) {
    if (descriptor) {
      Object.defineProperty(URL, name, descriptor);
    } else {
      delete (urlStatics as Record<string, unknown>)[name];
    }
  }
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
        }
      ]
    }
  }) as ComponentNode;

async function openOptions(): Promise<ShadowRoot> {
  const controller = new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });
  const panel = document.createElement(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement;
  panel.controller = controller;
  document.body.append(panel);
  controller.select("answer");
  const root = panel.shadowRoot!;
  root.querySelector<HTMLElement>("[data-options-edit]")!.click();
  // The dialogs are a lazy chunk: the first open waits for it (before the test fakes the timers).
  await vi.waitFor(() => expect(root.querySelector("dialog[data-options-dialog]")).not.toBeNull(), { timeout: 5000 });
  return root;
}

describe("the options editor's Export", () => {
  it("revokes the download's URL a second after the click, not during it", async () => {
    const root = await openOptions();
    vi.useFakeTimers();
    root.querySelector<HTMLElement>("[data-options-export]")!.click();
    expect(downloads).toEqual(["options.json"]);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(999);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith("blob:stub-1");
  });
});
