import { describe, expect, it, vi } from "vitest";

import { EventBus } from "../../form-engine/core/events/event-bus.js";

describe("event bus", () => {
  it("publishes events to exact and wildcard listeners", () => {
    const bus = new EventBus();
    const seen: string[] = [];

    bus.subscribe("FORM_LOADED", () => seen.push("exact"));
    bus.subscribe("*", () => seen.push("wildcard"));

    bus.publish({
      id: "e1",
      type: "FORM_LOADED",
      timestamp: 1,
      source: "runtime",
      formId: "f1"
    });

    expect(seen).toEqual(["exact", "wildcard"]);
  });

  it("reaches every listener when one throws, reporting the failure to the console and not to the publisher", () => {
    const bus = new EventBus();
    const seen: string[] = [];
    const failure = new Error("listener broke");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    bus.subscribe("FORM_LOADED", () => {
      throw failure;
    });
    bus.subscribe("FORM_LOADED", () => seen.push("exact"));
    bus.subscribe("*", () => seen.push("wildcard"));

    expect(() =>
      bus.publish({ id: "e1", type: "FORM_LOADED", timestamp: 1, source: "runtime", formId: "f1" })
    ).not.toThrow();
    expect(seen).toEqual(["exact", "wildcard"]);
    expect(logged).toHaveBeenCalledWith(expect.any(String), failure);
    logged.mockRestore();
  });

  it("supports unsubscribe", () => {
    const bus = new EventBus();
    const seen: string[] = [];

    const off = bus.subscribe("FORM_LOADED", () => seen.push("hit"));
    off();

    bus.publish({
      id: "e1",
      type: "FORM_LOADED",
      timestamp: 1,
      source: "runtime",
      formId: "f1"
    });

    expect(seen).toEqual([]);
  });
});
