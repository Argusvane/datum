import { describe, expect, it } from "vitest";

import { languagesBuilder } from "../fixtures/agent-builder-languages-fakes.js";
import { okOf, refusalOf } from "../fixtures/agent-builder.js";

/**
 * A host that hides the Languages workspace (`hidden-workspaces="languages"`) leaves the person
 * no place to change the form's languages, yet the `languages` tool added, renamed and removed
 * them. Its changing actions are now refused `feature-off { hidden: true }`, as a hidden journeys
 * or PDF designer is; `translate` still writes while the page's `translations` feature is on, as
 * it does with the languages feature off. Reads are unchanged.
 */

const HIDDEN = { available: ["form", "logic", "data"] as Array<"form" | "logic" | "data"> };

describe("languages while the host hides the Languages workspace", () => {
  it.each([
    [{ action: "add", code: "de" }],
    [{ action: "relabel", code: "fr-CA", label: "Français" }],
    [{ action: "set_default", code: "fr-CA" }]
  ])("refuses %j as feature-off, hidden, and changes nothing", async (input) => {
    const set = languagesBuilder({ stub: HIDDEN });
    const before = JSON.stringify(set.controller.localization());
    expect(refusalOf(await set.builder.execute("languages", input))).toMatchObject({
      code: "feature-off",
      message: "The host hides the languages workspace.",
      details: { feature: "languages", hidden: true }
    });
    expect(JSON.stringify(set.controller.localization())).toBe(before);
  });

  it("refuses remove_part of a language the same way", async () => {
    const set = languagesBuilder({ stub: HIDDEN });
    const code = set.controller.localization()?.supportedLocales?.at(-1)?.code as string;
    expect(refusalOf(await set.builder.execute("remove_part", { kind: "language", id: code }))).toMatchObject({
      code: "feature-off",
      details: { feature: "languages", hidden: true }
    });
    expect(set.controller.localization()?.supportedLocales?.some((entry) => entry.code === code)).toBe(true);
  });

  it("refuses translate without the translations feature, and still reads", async () => {
    const set = languagesBuilder({ stub: HIDDEN, featureOn: { translations: false } });
    okOf(await set.builder.execute("languages", { action: "list" }));
    const texts = okOf<{ texts: Array<{ textId: string }> }>(
      await set.builder.execute("languages", { action: "texts" })
    );
    const textId = texts.texts[0]?.textId as string;
    const code = set.controller.localization()?.supportedLocales?.at(-1)?.code as string;
    expect(
      refusalOf(
        await set.builder.execute("languages", {
          action: "translate",
          translations: [{ textId, language: code, text: "x" }]
        })
      )
    ).toMatchObject({
      code: "feature-off",
      details: { feature: "languages", hidden: true }
    });
  });

  it("adds a language when the workspace is shown", async () => {
    const set = languagesBuilder();
    okOf(await set.builder.execute("languages", { action: "add", code: "de" }));
  });
});
