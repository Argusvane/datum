import { describe, expect, it } from "vitest";

import { parseDraftFile, serializeDraftFile } from "../../form-engine/persistence/file-draft/draft-file.js";

describe("draft file serialization", () => {
  it("serializes deterministically", () => {
    const draft = {
      id: "d1",
      formId: "f1",
      formVersion: "1",
      runtime: { schemaVersion: "1", rendererVersion: "1.0.0" },
      locale: "fr-CA",
      values: { b: 2, a: 1 },
      state: {
        mode: "wizard" as const,
        currentStep: "s1",
        touched: ["a"],
        dirty: ["a"],
        visitedSteps: ["s1"],
        completedSteps: []
      },
      updatedAt: 1
    };

    const one = serializeDraftFile(draft);
    const two = serializeDraftFile(draft);
    expect(one).toBe(two);
  });

  it("parses valid draft and rejects missing identifiers", () => {
    const payload = serializeDraftFile({
      id: "d1",
      formId: "f1",
      formVersion: "1",
      runtime: { schemaVersion: "1", rendererVersion: "1.0.0" },
      locale: "fr-CA",
      values: {},
      state: { mode: "normal", touched: [], dirty: [], visitedSteps: [], completedSteps: [] },
      updatedAt: 1
    });

    const parsed = parseDraftFile(payload);
    expect(parsed.id).toBe("d1");

    expect(() => parseDraftFile(JSON.stringify({ id: "d2" }))).toThrow(/Invalid draft file/);
  });

  it("refuses a file that is no JSON object as an invalid draft file", () => {
    for (const payload of ["null", "42", '"draft"']) {
      expect(() => parseDraftFile(payload), payload).toThrow(/Invalid draft file/);
    }
  });

  it("orders keys by code unit, whatever the machine's collation", () => {
    const payload = serializeDraftFile({
      id: "d1",
      formId: "f1",
      formVersion: "1",
      runtime: { schemaVersion: "1", rendererVersion: "1.0.0" },
      locale: "en",
      values: { b: 1, B: 2, a: 3, _x: 4, "\u00e9": 5, z: { y: 1, Y: 2 } },
      state: { mode: "normal", touched: [], dirty: [], visitedSteps: [], completedSteps: [] },
      updatedAt: 1
    });

    const parsed = JSON.parse(payload) as { values: Record<string, unknown> & { z: Record<string, unknown> } };
    expect(Object.keys(parsed)).toEqual([
      "formId",
      "formVersion",
      "id",
      "locale",
      "runtime",
      "state",
      "updatedAt",
      "values"
    ]);
    expect(Object.keys(parsed.values)).toEqual(["B", "_x", "a", "b", "z", "\u00e9"]);
    expect(Object.keys(parsed.values.z)).toEqual(["Y", "y"]);
  });

  it("reads back a draft file written in the earlier collated order", () => {
    // How drafts were written before: keys sorted with `localeCompare`, so "a" before "B".
    const written =
      '{"formId":"f1","formVersion":"1","id":"d1","locale":"en",' +
      '"runtime":{"rendererVersion":"1.0.0","schemaVersion":"1"},' +
      '"state":{"completedSteps":[],"dirty":["a"],"mode":"normal","touched":["a"],"visitedSteps":[]},' +
      '"updatedAt":1,"values":{"_x":4,"a":3,"b":1,"B":2}}';

    const parsed = parseDraftFile(written);
    expect(parsed.values).toEqual({ B: 2, _x: 4, a: 3, b: 1 });
    expect(parsed.state.touched).toEqual(["a"]);
    expect(parseDraftFile(serializeDraftFile(parsed))).toEqual(parsed);
  });
});
