import { describe, expect, it } from "vitest";
import { componentName } from "../../form-engine/builder/component-name.js";
import {
  addressOf,
  sourceHash,
  type FormTranslations,
  type TranslationCatalog
} from "../../form-engine/core/localization/translations.js";

const entry = (text: string, source: string) => ({ text, source: sourceHash(source) });

describe("componentName", () => {
  it("reads the keys in the order given, the first that names the component winning", () => {
    const node = { id: "q1", configuration: { title: "Title", label: "Label" } };
    expect(componentName(node, { keys: ["label", "title"] })).toBe("Label");
    expect(componentName(node, { keys: ["title", "label"] })).toBe("Title");
    expect(componentName(node, { keys: ["legend", "title"] })).toBe("Title");
  });

  it("passes over a blank or non-string value to the next key", () => {
    const node = { id: "q1", configuration: { label: "   ", title: { default: "Record" }, legend: "Legend" } };
    expect(componentName(node, { keys: ["label", "title", "legend"] })).toBe("Legend");
    expect(componentName({ id: "q1", configuration: { label: 7 } }, { keys: ["label"] })).toBeUndefined();
  });

  it("returns undefined when nothing names the component, whatever the configuration is", () => {
    expect(componentName({ id: "q1", configuration: {} }, { keys: ["label", "title"] })).toBeUndefined();
    expect(componentName({ id: "q1", configuration: undefined }, { keys: ["label"] })).toBeUndefined();
    expect(componentName({ id: "q1", configuration: ["label"] }, { keys: ["label"] })).toBeUndefined();
  });

  it("returns the text untrimmed", () => {
    expect(componentName({ id: "q1", configuration: { label: "  Name  " } }, { keys: ["label"] })).toBe("  Name  ");
  });

  const translations: FormTranslations = {
    fr: { components: { q1: { label: entry("Nom", "Name") } }, form: { title: entry("Formulaire", "Form") } }
  };

  it("returns the authored text without a locale, even when a translation exists", () => {
    const node = { id: "q1", configuration: { label: "Name" } };
    expect(componentName(node, { keys: ["label"], sources: { translations } })).toBe("Name");
  });

  it("words the name for a locale through the form's translations", () => {
    const node = { id: "q1", configuration: { label: "Name" } };
    expect(componentName(node, { keys: ["label"], locale: "fr", sources: { translations } })).toBe("Nom");
    expect(componentName(node, { keys: ["label"], locale: "de", sources: { translations } })).toBe("Name");
    expect(componentName(node, { keys: ["label"], locale: "fr" })).toBe("Name");
  });

  it("words the name for a locale through the host's catalog", () => {
    const catalog: TranslationCatalog = { de: { components: { q1: { label: "Vorname" } } } };
    const node = { id: "q1", configuration: { label: "Name" } };
    expect(componentName(node, { keys: ["label"], locale: "de", sources: { catalog } })).toBe("Vorname");
  });

  it("does not take a blank translation as the name", () => {
    const blank: FormTranslations = { fr: { components: { q1: { label: entry("  ", "Name") } } } };
    const node = { id: "q1", configuration: { label: "Name", title: "Title" } };
    expect(componentName(node, { keys: ["label", "title"], locale: "fr", sources: { translations: blank } })).toBe(
      "Name"
    );
  });

  it("words a key at the address `addressOf` gives: the form root's title is the form's own", () => {
    const root = { id: "form", configuration: { title: "Form" } };
    expect(componentName(root, { keys: ["label", "title"], locale: "fr", sources: { translations } })).toBe("Form");
    expect(
      componentName(root, {
        keys: ["label", "title"],
        locale: "fr",
        sources: { translations },
        addressOf: (key) => addressOf.form(key)
      })
    ).toBe("Formulaire");
  });
});
