import { describe, expect, it } from "vitest";

import { fillTemplate, inspectTemplate } from "../src/kernel/template.js";
import { ENV, fonts } from "./helpers.js";
import { FILL_OPTIONS } from "./pdfa-fixtures.js";

/** Bytes that start as a PDF does and hold no document: the reader loads them, and there is no page to fill. */
const BROKEN = {
  "a header and nothing else": "%PDF-1.7 broken",
  "a root that is no catalog": "%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<</Root 1 0 R>>\n",
  "a catalog with no pages": "%PDF-1.7\n1 0 obj\n<</Type/Catalog>>\nendobj\ntrailer\n<</Root 1 0 R>>\n%%EOF"
};

describe("a template that starts as a PDF and cannot be read", () => {
  it.each(Object.entries(BROKEN))("is the template error on a fill and an inspection: %s", async (_, text) => {
    const bytes = new TextEncoder().encode(text);
    const faces = await fonts();
    await expect(fillTemplate(bytes, {}, FILL_OPTIONS, faces, ENV)).rejects.toMatchObject({ code: "template" });
    await expect(inspectTemplate(bytes)).rejects.toMatchObject({ code: "template" });
  });
});
