// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { htmlBlockIdPrefix, MAX_ID_REFERENCES, sanitizeStaticHtml } from "../../form-engine/core/schema/static-html.js";
import { buildRuntimeRenderOutput } from "../../form-engine/render/core/runtime-render-bridge.js";
import { runtimeOf } from "../live-chrome-harness.js";

/*
 * An html block's id prefix (static-html.ts, component-model.ts): the instance's id, so each row
 * of a repeating section mints its own ids; spelt out where it leaves the id grammar, so a space
 * or `:` in a hand-written id cannot split a token into a bare field id; bounded in length, with
 * a bounded number of ids per reference list, so the prefix cannot multiply the output; and only
 * known `aria-*` attributes kept, so a misspelt alias a browser reads as a reference is dropped.
 */
const formOf = (children: ComponentNode[]): FormDefinition =>
  ({
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content: children } }
  }) as FormDefinition;

describe("an html block's id prefix", () => {
  it("spells characters outside the id grammar, so no token splits or ends early", () => {
    expect(htmlBlockIdPrefix("email x")).toBe("email.20.x");
    expect(htmlBlockIdPrefix("a:b")).toBe("a.3a.b");
    expect(htmlBlockIdPrefix("note-items_0_")).toBe("note-items_0_");
    const out = sanitizeStaticHtml('<section aria-labelledby="y" aria-owns="z">R</section>', {
      idPrefix: htmlBlockIdPrefix("email x")
    });
    expect(out).toBe('<section aria-labelledby="email.20.x:y" aria-owns="email.20.x:z">R</section>');
    // A raw prefix handed to the sanitizer is held to the same rule.
    expect(sanitizeStaticHtml('<p id="y">R</p>', { idPrefix: "email x" })).toBe('<p id="email.20.x:y">R</p>');
  });

  it("cuts a long prefix to its start and a hash, keeping two long prefixes apart", () => {
    const long = "a" + "b".repeat(127);
    const one = sanitizeStaticHtml('<p id="y">R</p>', { idPrefix: long });
    const two = sanitizeStaticHtml('<p id="y">R</p>', { idPrefix: long.slice(0, -1) + "c" });
    const prefix = /id="([^"]*):y"/.exec(one)![1]!;
    expect(prefix.length).toBeLessThanOrEqual(48);
    expect(prefix.startsWith(long.slice(0, 32))).toBe(true);
    expect(one).not.toBe(two);
    // Short prefixes are written as they are.
    expect(sanitizeStaticHtml('<p id="y">R</p>', { idPrefix: "intro" })).toBe('<p id="intro:y">R</p>');
  });

  it("keeps at most MAX_ID_REFERENCES ids per reference attribute", () => {
    const content = `<p aria-owns="${"a ".repeat(100_000)}" headers="${"b ".repeat(1000)}">x</p>`;
    const out = sanitizeStaticHtml(content, { idPrefix: "a" + "b".repeat(127) });
    expect(out.length).toBeLessThan(content.length);
    const owns = /aria-owns="([^"]*)"/.exec(out)![1]!.split(" ");
    expect(owns).toHaveLength(MAX_ID_REFERENCES);
  });

  it("renders a block with a very long id and a long reference list without blowing up", async () => {
    const runtime = runtimeOf(
      formOf([
        {
          id: "a".repeat(20_000),
          type: "html",
          configuration: { content: `<p aria-owns="${"a ".repeat(50_000)}">x</p>` }
        } as ComponentNode
      ])
    );
    const output = await buildRuntimeRenderOutput(runtime as never, "interactive");
    const html = output.components.find((model) => model.type === "html")!.staticHtml!;
    expect(html.length).toBeLessThan(5000);
  });

  it("gives each row of a repeating section its own ids", async () => {
    const grid = {
      id: "items",
      type: "repeatingSection",
      configuration: { label: "Items" },
      collection: { itemFields: ["qty"] },
      children: {
        content: [
          { id: "qty", type: "text", configuration: { label: "Qty" } },
          {
            id: "note",
            type: "html",
            configuration: { content: '<p id="help">Per row help</p><span aria-describedby="help">x</span>' }
          }
        ]
      }
    };
    const runtime = runtimeOf(formOf([grid as unknown as ComponentNode]));
    runtime.setValue("items[0].qty", "1");
    runtime.addRow("items");
    runtime.setValue("items[1].qty", "2");
    const output = await buildRuntimeRenderOutput(runtime as never, "interactive");
    const section = output.components.find((model) => model.id === "items")!;
    const htmls = section.rows!.entries.map((entry) => entry.find((model) => model.id === "note")!.staticHtml!);
    expect(htmls).toHaveLength(2);
    const ids = htmls.map((html) => /<p id="([^"]+)"/.exec(html)![1]);
    expect(ids[0]).not.toBe(ids[1]);
    for (const [index, html] of htmls.entries()) {
      expect(html).toContain(`aria-describedby="${ids[index]}"`);
    }
  });
});

describe("the aria-* attributes an html block keeps", () => {
  it("drops unknown and misspelt names, and prefixes aria-actions", () => {
    const out = sanitizeStaticHtml(
      '<section aria-labeledby="email" aria-made-up="x">x</section><div aria-actions="email" aria-label="L" aria-hidden="true">y</div>',
      { idPrefix: "intro" }
    );
    expect(out).toBe('<section>x</section><div aria-actions="intro:email" aria-label="L" aria-hidden="true">y</div>');
  });
});
