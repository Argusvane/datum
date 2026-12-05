// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../form-engine/core/schema/types.js";
import { EagerJourneyRenderKit } from "../form-engine/render/core/journey-render-kit-eager.js";
import { buildPrintDocument, buildPrintModel, type PrintModel } from "../form-engine/render/print/index.js";
import type { FormRuntime } from "../form-engine/runtime/browser/form-runtime.js";
import { runtimeOf } from "./live-chrome-harness.js";

/*
 * A print header or footer slot that names a password prints the mask, as the field's own box
 * does: the secret never reaches the page's margin boxes. A slot naming any other field still
 * prints its answer.
 */

function definition(children: ComponentNode[], print: Record<string, unknown>): FormDefinition {
  return {
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: { title: "T", print }, children: { content: children } }
  } as FormDefinition;
}

async function printOf(runtime: FormRuntime): Promise<{ model: PrintModel; html: string }> {
  const model = await buildPrintModel(runtime, { render: { journeyKit: EagerJourneyRenderKit }, today: "2026-03-15" });
  return { model, html: buildPrintDocument(model) };
}

describe("a print slot naming a password", () => {
  it("prints the mask for a top-level password, and the answer of a text field", async () => {
    const runtime = runtimeOf(
      definition(
        [
          { id: "name", type: "text", configuration: { label: "Name" } },
          { id: "pin", type: "password", configuration: { label: "PIN" } }
        ],
        { header: { start: "{{name}} / {{pin}}" }, footer: { end: "{{pin}}" } }
      )
    );
    runtime.setValue("name", "Ada");
    runtime.setValue("pin", "hunter2");
    const { model, html } = await printOf(runtime);
    expect(model.page.header.start).toEqual([{ text: "Ada / ••••••••" }]);
    expect(model.page.footer.end).toEqual([{ text: "••••••••" }]);
    expect(html).not.toContain("hunter2");
    expect(html).toContain("Ada");
  });

  it("prints the mask for a password named by its value path in a data container", async () => {
    const account: ComponentNode = {
      id: "account",
      type: "container",
      configuration: { dataKey: "account" },
      children: { content: [{ id: "account_pin", type: "password", configuration: { label: "PIN", dataKey: "pin" } }] }
    };
    const runtime = runtimeOf(definition([account], { footer: { start: "{{account.pin}}" } }));
    runtime.setValue("account.pin", "hunter2");
    const { model, html } = await printOf(runtime);
    expect(model.page.footer.start).toEqual([{ text: "••••••••" }]);
    expect(html).not.toContain("hunter2");
  });

  it("prints the mask for a password in a repeating section entry", async () => {
    const items: ComponentNode = {
      id: "items",
      type: "repeatingSection",
      configuration: { label: "Items" },
      collection: { itemFields: ["ref", "pin"] },
      children: {
        content: [
          { id: "ref", type: "text", configuration: { label: "Reference" } },
          { id: "pin", type: "password", configuration: { label: "PIN" } }
        ]
      }
    };
    const runtime = runtimeOf(definition([items], { header: { start: "{{items[0].ref}} {{items[0].pin}}" } }));
    runtime.setValue("items[0].ref", "R-1");
    runtime.setValue("items[0].pin", "hunter2");
    const { model, html } = await printOf(runtime);
    expect(model.page.header.start).toEqual([{ text: "R-1 ••••••••" }]);
    expect(html).not.toContain("hunter2");
  });
});
