import { describe, expect, it } from "vitest";

import {
  discardAsksAbout,
  discardQuestion,
  discardStands
} from "../../form-engine/builder/web-component/shared/discard-question.js";

/*
 * Escape's "Discard changes?" question, as the inspector and the Header & footer panel both ask
 * it: it is about one component's draft, on the form the panel had loaded, and it still stands at
 * a paint only while that is all still so, the draft still holds changes and no other prompt is up.
 */

function panel() {
  const state: { token: string; subject: string | undefined; changed: Set<string> } = {
    token: "load-1",
    subject: "name",
    changed: new Set(["name"])
  };
  const controller = {
    remoteLoadToken: () => state.token,
    hasPendingChanges: (id: string) => state.changed.has(id)
  };
  const asked = discardQuestion(
    "name",
    undefined,
    () => controller,
    () => state.subject
  );
  return { state, controller, asked };
}

describe("Escape's discard question", () => {
  it("stands while the panel shows the component it asked about, on the same form, with changes", () => {
    const { controller, asked } = panel();
    expect(discardAsksAbout(asked, "name")).toBe(true);
    expect(discardStands(asked, controller, "name", false)).toBe(true);
  });

  it("is dropped once another form is loaded under the panel", () => {
    const { state, controller, asked } = panel();
    state.token = "load-2";
    expect(discardAsksAbout(asked, "name")).toBe(false);
    expect(discardStands(asked, controller, "name", false)).toBe(false);
  });

  it("is dropped once the panel shows another component", () => {
    const { state, controller, asked } = panel();
    state.subject = "email";
    state.changed.add("email");
    expect(discardAsksAbout(asked, "email")).toBe(false);
    expect(discardStands(asked, controller, "email", false)).toBe(false);
  });

  it("asks only about the component it was asked about, even before the panel's subject reads another", () => {
    const { state, controller, asked } = panel();
    state.changed.add("email");
    expect(discardAsksAbout(asked, "email")).toBe(false);
    expect(discardStands(asked, controller, "email", false)).toBe(false);
    expect(discardAsksAbout(asked, undefined)).toBe(false);
    expect(discardStands(asked, controller, undefined, false)).toBe(false);
  });

  it("no longer stands once the draft holds no changes, though an answer is still about it", () => {
    const { state, controller, asked } = panel();
    state.changed.clear();
    expect(discardStands(asked, controller, "name", false)).toBe(false);
    expect(discardAsksAbout(asked, "name")).toBe(true);
  });

  it("yields while another prompt is up", () => {
    const { controller, asked } = panel();
    expect(discardStands(asked, controller, "name", true)).toBe(false);
    expect(discardAsksAbout(asked, "name")).toBe(true);
  });
});
