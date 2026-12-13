// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * The Journeys mode's Add waits for the designer's code before its popover opens. A mode the host
 * removes meanwhile opens no popover when the code arrives: the add flow ends with nothing made.
 */

const DESIGNER_MODULE = "../../form-engine/builder/journey-designer/journey-designer.js";

afterEach(() => {
  vi.doUnmock(DESIGNER_MODULE);
  vi.resetModules();
  document.body.innerHTML = "";
});

const form = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "Intake" },
  children: { content: [{ id: "fullName", type: "text", configuration: { label: "Full name" } }] }
});

describe("the Journeys Add in a mode removed while the designer loads", () => {
  it("opens no popover, and ends the add flow with nothing made", async () => {
    vi.resetModules();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.doMock(DESIGNER_MODULE, async () => {
      await gate;
      return await vi.importActual(DESIGNER_MODULE);
    });
    const { createJourneyBuilderMode } =
      await import("../../form-engine/builder/journey-designer/journey-builder-mode.js");
    const mode = createJourneyBuilderMode({
      form: new BuilderController({ initialRoot: form() }),
      journey: { journeys: [] }
    });
    const host = document.createElement("div");
    host.append(...(mode.overlays ?? []));
    document.body.append(host);
    const ended: string[] = [];
    const adding = mode.openAdd(undefined, { fromOverview: true, onEnd: (made) => ended.push(made ?? "none") });
    mode.dispose?.();
    release();
    await adding;
    expect(document.querySelector("[data-journey-add-stakes]")).toBeNull();
    expect(host.querySelector("[data-journey-add-popover]:not([hidden])")).toBeNull();
    expect(ended).toEqual(["none"]);
  });
});
