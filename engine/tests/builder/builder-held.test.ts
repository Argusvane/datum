import { describe, expect, it } from "vitest";

import { formLoad, hold, holds, newest, whileHeld } from "../../form-engine/builder/held.js";

/*
 * Held work: a ticket reads its facts when the work is held and again before it runs, and the
 * work runs only while each reads the same.
 */

describe("hold", () => {
  it("holds while every fact reads as it did, and fails once one moves", () => {
    const state = { generation: 1, mode: "pdf" };
    const ticket = hold(
      () => state.generation,
      () => state.mode
    );
    expect(ticket()).toBe(true);
    state.mode = "journeys";
    expect(ticket()).toBe(false);
    state.mode = "pdf";
    expect(ticket()).toBe(true);
    state.generation = 2;
    expect(ticket()).toBe(false);
  });

  it("holds with no facts", () => {
    expect(hold()()).toBe(true);
  });
});

describe("holds", () => {
  it("needs its condition true when the work is held and when it runs", () => {
    let on = true;
    const ticket = hold(holds(() => on));
    expect(ticket()).toBe(true);
    on = false;
    expect(ticket()).toBe(false);
    on = true;
    expect(ticket()).toBe(true);
    on = false;
    const late = hold(holds(() => on));
    expect(late()).toBe(false);
  });
});

describe("whileHeld", () => {
  it("runs the work with its arguments while the ticket holds, and drops it otherwise", () => {
    let live = true;
    const ran: number[] = [];
    let dropped = 0;
    const run = whileHeld(
      () => live,
      (value: number) => ran.push(value),
      () => (dropped += 1)
    );
    run(1);
    live = false;
    run(2);
    expect(ran).toEqual([1]);
    expect(dropped).toBe(1);
    expect(() =>
      whileHeld(
        () => false,
        () => undefined
      )()
    ).not.toThrow();
  });
});

describe("newest", () => {
  it("lets only the latest request in a slot run, each owner and slot apart", () => {
    const owner = {};
    const first = hold(newest(owner, "open"));
    const other = hold(newest(owner, "save"));
    const elsewhere = hold(newest({}, "open"));
    expect(first()).toBe(true);
    const second = hold(newest(owner, "open"));
    expect(first()).toBe(false);
    expect(second()).toBe(true);
    expect(other()).toBe(true);
    expect(elsewhere()).toBe(true);
  });
});

describe("formLoad", () => {
  it("moves with another load and with another controller", () => {
    let token = "load-1";
    const first = { remoteLoadToken: () => token };
    let current: typeof first | undefined = first;
    const ticket = hold(formLoad(() => current));
    expect(ticket()).toBe(true);
    token = "load-2";
    expect(ticket()).toBe(false);
    token = "load-1";
    current = { remoteLoadToken: () => "load-3" };
    expect(ticket()).toBe(false);
    current = undefined;
    expect(ticket()).toBe(false);
  });
});
