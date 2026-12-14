// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  createJourneyBuilderMode,
  type JourneyBuilderMode
} from "../../form-engine/builder/journey-designer/journey-builder-mode.js";
import type { BuilderModeContext } from "../../form-engine/builder/web-component/shell/builder-modes.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * After the Journeys mode moves focus (a journey made, a step removed) it follows focus through
 * the paints that come for a moment after, on a timer. Disposing of the mode, leaving its
 * workspace or taking the builder off the page ends that: no look comes after, and none reads the
 * document, which may be gone with the page.
 */

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const form = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "Intake" },
  children: { content: [{ id: "fullName", type: "text", configuration: { label: "Full name" } }] }
});

/** A turn of the event loop that the fake clock leaves alone. */
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

interface Made {
  mode: JourneyBuilderMode;
  host: HTMLElement;
}

/** The mode active in a builder on the page, a blank journey just made from its New popover: focus is being followed. */
async function madeFromNew(): Promise<Made> {
  const mode = createJourneyBuilderMode({
    form: new BuilderController({ initialRoot: form() }),
    journey: { journeys: [] }
  });
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.append(...(mode.overlays ?? []));
  document.body.append(host);
  const context: BuilderModeContext = {
    host,
    root,
    showCanvasSurface: () => undefined,
    holdForInspector: (run) => (run(), true)
  };
  await mode.activate?.(context);
  const made: string[] = [];
  await mode.openAdd(undefined, { onEnd: (id) => made.push(id ?? "none") });
  // The popover hears outside clicks from the next turn on.
  await new Promise((resolve) => setTimeout(resolve, 0));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  root.querySelector<HTMLElement>('[data-journey-add="blank"]')!.click();
  for (let tries = 0; tries < 200 && made.length === 0; tries += 1) {
    await turn();
  }
  expect(made).toHaveLength(1);
  expect(made[0]).not.toBe("none");
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  return { mode, host };
}

describe("the Journeys mode's timers", () => {
  it("leaves no timer once disposed, and no look at focus comes after", async () => {
    const { mode } = await madeFromNew();
    mode.dispose?.();
    expect(vi.getTimerCount()).toBe(0);
    const reads = vi.spyOn(document, "activeElement", "get");
    expect(() => vi.advanceTimersByTime(5_000)).not.toThrow();
    expect(reads).not.toHaveBeenCalled();
  });

  it("stops following focus when its workspace is left", async () => {
    const { mode } = await madeFromNew();
    mode.deactivate?.();
    const reads = vi.spyOn(document, "activeElement", "get");
    vi.advanceTimersByTime(5_000);
    expect(reads).not.toHaveBeenCalled();
    mode.dispose?.();
  });

  it("reads nothing from the document once the builder is off the page", async () => {
    const { mode, host } = await madeFromNew();
    host.remove();
    const reads = vi.spyOn(document, "activeElement", "get");
    vi.advanceTimersByTime(5_000);
    expect(reads).not.toHaveBeenCalled();
    mode.dispose?.();
  });

  it("does nothing, and throws nothing, on a look due after the document itself is gone", async () => {
    const { mode } = await madeFromNew();
    // As when the page, or a test environment, is torn down with the builder still on it.
    vi.stubGlobal("document", undefined);
    try {
      expect(() => vi.advanceTimersByTime(5_000)).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
    mode.dispose?.();
  });
});
