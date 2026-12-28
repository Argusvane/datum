import { describe, expect, it } from "vitest";

import { DatumFormElement } from "../src/form-element.js";
import { FORM_ATTRIBUTES } from "../src/form/attributes.js";

/** The first three set no property and are the element's own; `confirmation` is read from the attribute when it is asked for. */
const OWN = ["allow-origins", "debug", "draft-store", "confirmation"];

describe("the attribute table of <datum-form>", () => {
  it("has an entry for each observed attribute the element does not handle itself, and no other", () => {
    expect([...Object.keys(FORM_ATTRIBUTES), ...OWN].sort()).toEqual([...DatumFormElement.observedAttributes].sort());
  });
});
