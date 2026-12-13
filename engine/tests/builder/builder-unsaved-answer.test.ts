// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { unsavedAnswerOf, unsavedChangesPromptHtml } from "../../form-engine/builder/web-component/shared/markup.js";

afterEach(() => {
  document.body.innerHTML = "";
});

function prompt(): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = unsavedChangesPromptHtml({
    componentId: "name",
    label: "Full name",
    action: "select",
    blocked: false
  });
  document.body.append(host);
  return host;
}

describe("unsavedAnswerOf", () => {
  it("reads each of the prompt's buttons", () => {
    const host = prompt();
    expect(unsavedAnswerOf(host.querySelector("[data-unsaved-stay]"))).toBe("stay");
    expect(unsavedAnswerOf(host.querySelector("[data-unsaved-discard]"))).toBe("discard");
    expect(unsavedAnswerOf(host.querySelector("[data-unsaved-save]"))).toBe("save");
  });

  it("reads a click on something inside a button as the button", () => {
    const host = prompt();
    const inner = document.createElement("span");
    host.querySelector("[data-unsaved-discard]")!.append(inner);
    expect(unsavedAnswerOf(inner)).toBe("discard");
  });

  it("is undefined for anything else", () => {
    const host = prompt();
    expect(unsavedAnswerOf(host.querySelector("h4"))).toBeUndefined();
    expect(unsavedAnswerOf(host)).toBeUndefined();
    expect(unsavedAnswerOf(document.createTextNode("Apply"))).toBeUndefined();
    expect(unsavedAnswerOf(window)).toBeUndefined();
    expect(unsavedAnswerOf(null)).toBeUndefined();
  });
});
