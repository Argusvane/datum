// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { attrSelector, cssAttrValue } from "../../form-engine/builder/web-component/shared/selectors.js";
import {
  defineLanguagesSurface,
  DATUM_BUILDER_LANGUAGES_TAG,
  type DatumBuilderLanguagesElement
} from "../../form-engine/builder/languages/languages-surface.js";
import { languagesController } from "../fixtures/builder-languages.js";

defineLanguagesSurface();

afterEach(() => {
  document.body.innerHTML = "";
});

describe("cssAttrValue", () => {
  it("backslash-escapes a double quote and a backslash", () => {
    expect(cssAttrValue('a"b\\c')).toBe('a\\"b\\\\c');
  });

  it("writes a line feed, a carriage return and a tab as hex escapes followed by a space", () => {
    expect(cssAttrValue("a\nb")).toBe("a\\a b");
    expect(cssAttrValue("a\rb")).toBe("a\\d b");
    expect(cssAttrValue("a\tb")).toBe("a\\9 b");
    expect(cssAttrValue("a\u007fb")).toBe("a\\7f b");
  });

  it("leaves every other character as it is", () => {
    expect(cssAttrValue("page:1/é ü 0.2:-1")).toBe("page:1/é ü 0.2:-1");
  });
});

describe("attrSelector", () => {
  it("finds an element whose attribute holds a quote, a backslash and a line feed", () => {
    const value = 'a"b\\c\nd';
    const element = document.createElement("span");
    element.setAttribute("data-key", value);
    const decoy = document.createElement("span");
    decoy.setAttribute("data-key", 'a"b\\c d');
    document.body.append(decoy, element);
    expect(attrSelector("data-key", value)).toBe('[data-key="a\\"b\\\\c\\a d"]');
    expect(document.querySelector(attrSelector("data-key", value))).toBe(element);
  });
});

describe("a Languages row whose key holds a line break", () => {
  it("Apply puts focus back on the cell typed into", () => {
    const controller = languagesController();
    controller.setProperty("kind", "options.1.value", "no\nnot now");
    const surface = document.createElement(DATUM_BUILDER_LANGUAGES_TAG) as DatumBuilderLanguagesElement;
    surface.controller = controller;
    document.body.append(surface);
    const root = surface.shadowRoot!;
    const cell = [...root.querySelectorAll<HTMLInputElement>("input[data-languages-cell]")].find(
      (input) =>
        input.dataset.languagesCell === "components/kind/options/no\nnot now/label" &&
        input.dataset.languagesLocale === "fr"
    );
    expect(cell).toBeDefined();
    cell!.focus();
    cell!.value = "Non";
    cell!.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    root.querySelector<HTMLElement>("[data-languages-apply]")!.click();
    const settled = root.querySelector(
      `input${attrSelector("data-languages-cell", "components/kind/options/no\nnot now/label")}`
    );
    expect(settled).not.toBeNull();
    expect(root.activeElement).toBe(settled);
  });
});
