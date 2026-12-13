// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { createJourneyAddPopover } from "../../form-engine/builder/journey-designer/journey-designer-panels.js";

/*
 * The New journey popover closes as the author chooses. A journey that cannot be made opens it
 * again with the reason, and with the name the author typed still in the box: the markup draws
 * the box empty (the default name is only its placeholder), so the name is put back.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the New journey popover when the journey cannot be made", () => {
  it("opens again with the reason, and the name typed back in the box", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const chosen: string[] = [];
    const pop = createJourneyAddPopover(host, {
      defaultName: () => "Journey",
      canCopy: () => false,
      questionCount: () => 1,
      onChoose: (choice, name) => {
        chosen.push(`${choice}:${name}`);
        return Promise.reject(new Error("The journeys could not be saved"));
      }
    });
    pop.open(undefined);
    host.querySelector<HTMLInputElement>("[data-journey-add-name]")!.value = "Short claim";
    host.querySelector<HTMLButtonElement>('[data-journey-add="blank"]')!.click();
    expect(pop.isOpen).toBe(false);

    await vi.waitFor(() => expect(pop.isOpen).toBe(true));
    expect(chosen).toEqual(["blank:Short claim"]);
    expect(host.querySelector("[data-journey-add-error]")?.textContent).toBe("The journeys could not be saved");
    const box = host.querySelector<HTMLInputElement>("[data-journey-add-name]")!;
    expect(box.value).toBe("Short claim");
    expect(box.placeholder).toBe("Journey");
  });
});
