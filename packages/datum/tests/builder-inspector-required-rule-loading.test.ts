import { afterEach, describe, expect, it, vi } from "vitest";

/*
 * The line under Required needs the Logic workspace's model for its sentence, which the builder
 * loads on demand. Until it has landed the line says "Has a rule", with Edit; when it lands, the
 * line takes the sentence in place: the panel is not painted again, the tick and Edit are the same
 * elements, and focus stays where it was.
 */
const gate = vi.hoisted(() => {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open: () => open(), asked: 0 };
});
vi.mock("../../../engine/form-engine/builder/logic/logic-model.ts", async (importOriginal) => {
  gate.asked += 1;
  // Held until the test lets it land. A builder that asked for it at its first load would be held
  // here before any test runs, so it is let go with an error in time rather than waited on for ever.
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    gate.opened,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(new Error("The Logic code was not let land in time: was it asked for at the builder's first load?")),
        15_000
      );
    })
  ]);
  clearTimeout(timer);
  return importOriginal();
});

import "../src/builder.js";
import type { FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";
import { builderText } from "../../../engine/form-engine/builder/logic/builder-texts.js";

import { until } from "./helpers.js";

afterEach(() => {
  document.body.innerHTML = "";
});

function definition(): FormDefinition {
  return {
    id: "required-rule-loading",
    version: "1.0.0",
    schemaVersion: "1",
    root: {
      id: "root",
      type: "form",
      configuration: { title: "Contact" },
      children: {
        content: [
          {
            id: "contactMethod",
            type: "radio",
            configuration: {
              label: "Contact me by",
              options: [
                { value: "email", label: "Email" },
                { value: "phone", label: "Phone" }
              ]
            }
          },
          {
            id: "email",
            type: "text",
            configuration: { label: "Email address" },
            rules: { requiredWhen: 'contactMethod = "email"' }
          }
        ]
      }
    }
  };
}

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;
const says = (element: DatumFormBuilderElement): string | undefined =>
  inspector(element)
    .querySelector<HTMLElement>("[data-required-rule]:not([hidden]) [data-required-rule-says]")
    ?.textContent.replace(/\s+/g, " ")
    .trim();

describe("the line under Required before the Logic code has loaded", () => {
  it("says it has a rule, with Edit, and takes the sentence in place when the code lands", async () => {
    const element = document.createElement("datum-form-builder");
    element.definition = definition();
    document.body.append(element);
    await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
    element.builder!.controller.select("email");
    await until(() => says(element) === builderText("inspector.requiredRule.hasRule"));
    // The panel drew without waiting for it, and asked for it once.
    await until(() => gate.asked === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(gate.asked).toBe(1);
    expect(says(element)).toBe(builderText("inspector.requiredRule.hasRule"));
    const box = inspector(element).querySelector<HTMLInputElement>('input[data-prop="required"]')!;
    const edit = inspector(element).querySelector<HTMLButtonElement>("[data-required-rule-edit]")!;
    const body = inspector(element).querySelector(".inspector-body")!;
    edit.focus();
    expect(inspector(element).activeElement).toBe(edit);
    gate.open();
    await until(() => says(element) === "Require Email address when Contact me by is Email");
    // In place: the same body, tick and Edit, and Edit still in focus.
    expect(inspector(element).querySelector(".inspector-body")).toBe(body);
    expect(inspector(element).querySelector('input[data-prop="required"]')).toBe(box);
    expect(inspector(element).querySelector("[data-required-rule-edit]")).toBe(edit);
    expect(inspector(element).activeElement).toBe(edit);
    expect(box.getAttribute("aria-describedby")?.split(" ")).toContain(
      inspector(element).querySelector("[data-required-rule-says]")!.id
    );
    // A later full paint (another field, then this one again) draws the sentence too.
    element.builder!.controller.select("contactMethod");
    await until(
      () => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === "contactMethod"
    );
    element.builder!.controller.select("email");
    await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === "email");
    expect(says(element)).toBe("Require Email address when Contact me by is Email");
    // And the box the paint drew is described by the line first.
    expect(
      inspector(element)
        .querySelector<HTMLInputElement>('input[data-prop="required"]')!
        .getAttribute("aria-describedby")
        ?.split(" ")[0]
    ).toBe(inspector(element).querySelector("[data-required-rule-says]")!.id);
  });
});
