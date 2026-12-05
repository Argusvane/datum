import { describe, expect, it } from "vitest";

import type { ComponentNode } from "../form-engine/core/schema/types.js";
import { FormStateStore } from "../form-engine/core/state/form-state.js";
import type { DataSourceResolver } from "../form-engine/render/core/component-options.js";
import { buildRenderOutput } from "../form-engine/render/core/render-orchestrator.js";
import type { ReadonlyRenderModel } from "../form-engine/render/readonly/readonly-renderer.js";

/*
 * The read-only render model words a password as the mask, as print and Check answers do: its
 * `displayValue` never carries the secret. An unanswered password stays empty.
 */

const resolver: DataSourceResolver = { resolveDataSource: async () => undefined };

const root: ComponentNode = {
  id: "form",
  type: "form",
  configuration: {},
  children: { content: [{ id: "pin", type: "password", configuration: { label: "PIN" } }] }
};

async function displayValueOf(values: Record<string, unknown>): Promise<string | undefined> {
  const state = { ...new FormStateStore("en").snapshot(), values };
  const output = (await buildRenderOutput({ mode: "readonly", root, state, resolver })) as ReadonlyRenderModel;
  return output.components.find((component) => component.id === "pin")?.displayValue;
}

describe("a password in the read-only render model", () => {
  it("words an answer as the mask", async () => {
    expect(await displayValueOf({ pin: "hunter2" })).toBe("••••••••");
  });

  it("leaves an unanswered password empty", async () => {
    expect(await displayValueOf({})).toBe("");
    expect(await displayValueOf({ pin: "" })).toBe("");
  });
});
