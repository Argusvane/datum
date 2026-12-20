import { describe, expect, it } from "vitest";

import type { TranslatableText } from "../../form-engine/builder/controller/builder-controller.js";
import {
  languagesRowKind,
  languagesTexts,
  rowKey,
  type LanguagesRow
} from "../../form-engine/builder/languages/languages-model.js";
import {
  addressOf,
  writeTranslation,
  type FormTranslations,
  type TextAddress
} from "../../form-engine/core/localization/translations.js";

/**
 * Which rows of the Languages grid are long, so their cells are boxes that grow with the text:
 * the settings a person writes a sentence in (wrapping text) and HTML (source text), any text
 * with a line break, and any whose default wording is over 40 characters. The test is on stored
 * and default text only, so a row never changes kind while a cell is typed in.
 */

const LOCALIZATION = { supportedLocales: [{ code: "en" }, { code: "fr" }], defaultLocale: "en" };

function text(propertyPath: string, wording: string, address?: TextAddress): TranslatableText {
  return {
    componentId: "name",
    componentLabel: "Full name",
    propertyPath,
    label: propertyPath,
    default: wording,
    address: address ?? addressOf.component("name", propertyPath)
  };
}

function rowsOf(texts: TranslatableText[], translations?: FormTranslations): LanguagesRow[] {
  return languagesTexts({ texts, translations, localization: LOCALIZATION }).rows;
}

const kindOf = (rows: LanguagesRow[], path: string): LanguagesRow["textKind"] =>
  rows.find((row) => row.propertyPath === path)?.textKind;

describe("the long rows of the Languages grid", () => {
  it("are the settings written in sentences, as wrapping text, and an HTML block's content, as source text", () => {
    const rows = rowsOf([
      text("description", "As on your ID"),
      text("tooltip", "Hover"),
      text("print.note", "Note"),
      text("emptyText", "None"),
      text("patternMessage", "Digits only"),
      text("alt", "A logo"),
      text("content", "<p>Hi</p>"),
      text("label", "Full name"),
      text("placeholder", "Jane"),
      text("messages.required", "Enter your name")
    ]);
    expect(Object.fromEntries(rows.map((row) => [row.propertyPath, row.textKind ?? "one line"]))).toEqual({
      description: "wrap",
      tooltip: "wrap",
      "print.note": "wrap",
      emptyText: "wrap",
      patternMessage: "wrap",
      alt: "wrap",
      content: "source",
      label: "one line",
      placeholder: "one line",
      "messages.required": "one line"
    });
  });

  it("count a header or footer HTML part as source text, nested in a group too, and leave its other texts one line", () => {
    const part = (path: string, property: string): TranslatableText =>
      text(path, "<b>Hi</b>", { kind: "chrome", owner: path, path: [property] });
    const rows = rowsOf([
      part("chrome.header.0.html", "html"),
      part("chrome.footer.1.parts.0.html", "html"),
      part("chrome.header.2.text", "text"),
      part("chrome.header.3.label", "label")
    ]);
    expect(rows.map((row) => row.textKind ?? "one line")).toEqual(["source", "source", "one line", "one line"]);
  });

  it("count a text whose default or a stored translation holds a line break, as wrapping text", () => {
    const inDefault = text("label", "First line\nSecond line");
    const translated = text("placeholder", "Short");
    const translations = writeTranslation({}, "fr", translated.address, "Court\nencore", "Short");
    const rows = rowsOf([inDefault, translated, text("suffix", "kg")], translations);
    expect(kindOf(rows, "label")).toBe("wrap");
    expect(kindOf(rows, "placeholder")).toBe("wrap");
    expect(kindOf(rows, "suffix")).toBeUndefined();
  });

  it("count a default over 40 characters, and not one of exactly 40", () => {
    const forty = "x".repeat(40);
    const rows = rowsOf([text("label", forty), text("placeholder", `${forty}y`)]);
    expect(kindOf(rows, "label")).toBeUndefined();
    expect(kindOf(rows, "placeholder")).toBe("wrap");
  });

  it("count the engine's own words by their English, since they have no property path", () => {
    const long = { address: addressOf.formText("sample.long"), key: "sample.long", table: "form" as const };
    const rows = languagesTexts({
      texts: [],
      translations: undefined,
      localization: LOCALIZATION,
      engineTexts: [
        { ...long, default: "This text is a good deal longer than forty characters." },
        { address: addressOf.formText("sample.short"), key: "sample.short", table: "form", default: "Next" }
      ]
    }).rows;
    expect(rows.map((row) => [rowKey(row.address), row.textKind ?? "one line"])).toEqual([
      ["texts/form/sample.long", "wrap"],
      ["texts/form/sample.short", "one line"]
    ]);
  });

  it("keep a source kind for HTML with a line break, and a wrapping kind for a long description", () => {
    expect(languagesRowKind({ propertyPath: "content", default: "<p>\n</p>", cells: {} })).toBe("source");
    expect(languagesRowKind({ propertyPath: "description", default: "y".repeat(60), cells: {} })).toBe("wrap");
    expect(languagesRowKind({ default: "", cells: { fr: { stale: false, text: "a\nb" } } })).toBe("wrap");
    expect(
      languagesRowKind({ default: "", cells: { fr: { stale: false, overriddenBy: "catalog", catalogText: "a\nb" } } })
    ).toBe("wrap");
    expect(languagesRowKind({ default: "Short", cells: { fr: { stale: false, text: "Court" } } })).toBeUndefined();
  });
});
