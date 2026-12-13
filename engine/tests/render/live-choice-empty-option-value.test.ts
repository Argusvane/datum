// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import type { LiveBinding } from "../../form-engine/render/live/contract.js";
import { datumChoiceComponents } from "../../form-engine/render/live/datum/choice-fields.js";
import { definitionOf, runtimeOf, settled, unmountAll, wrapper } from "../live-chrome-harness.js";
import { mountDatum } from "../live-datum-kit.js";

/*
 * An option whose value is "" is never drawn chosen on an unanswered radio or select: the person
 * would see a choice made that the form does not hold. An answered field still draws its option.
 */

afterEach(unmountAll);

const binding: LiveBinding = { id: "datum", label: "Datum", components: { ...datumChoiceComponents() } };

const options = [
  { value: "", label: "None of these" },
  { value: "a", label: "A" }
];

async function mountChoice(type: "radio" | "select") {
  const definition = definitionOf([{ id: "pick", type, configuration: { label: "Pick", options } }]);
  const runtime = runtimeOf(definition);
  const m = await mountDatum(definition, { runtime, binding, datum: binding });
  await settled(m.form);
  return { runtime, m, field: wrapper(m.root, "pick") };
}

describe('an option valued ""', () => {
  it("is not drawn checked on an unanswered radio", async () => {
    const { runtime, m, field } = await mountChoice("radio");
    const radios = () => Array.from(field.querySelectorAll<HTMLInputElement>("input[type=radio]"));
    expect(radios().filter((radio) => radio.checked)).toEqual([]);

    runtime.setValue("pick", "a");
    await settled(m.form);
    expect(
      radios()
        .filter((radio) => radio.checked)
        .map((radio) => radio.value)
    ).toEqual(["a"]);
  });

  it("is not drawn selected on an unanswered select, which shows its empty choice", async () => {
    const { runtime, m, field } = await mountChoice("select");
    const select = field.querySelector("select")!;
    const authored = Array.from(select.options).find((option) => option.text === "None of these")!;
    expect(authored.selected).toBe(false);
    expect(select.selectedIndex).toBe(0);
    expect(select.options[0]?.text).not.toBe("None of these");

    runtime.setValue("pick", "a");
    await settled(m.form);
    expect(select.value).toBe("a");
    expect(authored.selected).toBe(false);
  });
});
