// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { sanitizeStaticHtml } from "../../form-engine/core/schema/static-html.js";
import { EagerJourneyRenderKit } from "../../form-engine/render/core/journey-render-kit-eager.js";
import { buildPrintDocument, buildPrintModel } from "../../form-engine/render/print/index.js";
import { runtimeOf } from "../live-chrome-harness.js";

/*
 * Definition text (title, labels, descriptions, affixes, options, slot texts, a notice) and answers
 * reach the print document as text only, and an html block reaches it through the static-html
 * sanitizer: no element that runs script, no handler, no script URL, nothing that closes the style
 * sheet or the block's wrapper early.
 */

function form(children: ComponentNode[], configuration: Record<string, unknown>): FormDefinition {
  return {
    id: "f",
    version: "1",
    schemaVersion: "1",
    localization: { defaultLocale: "en", supportedLocales: [{ code: "en", label: "English" }] },
    root: { id: "root", type: "form", configuration, children: { content: children } }
  } as unknown as FormDefinition;
}

const EVIL = `"'><script>alert(1)</script></style></title><img src=x onerror=alert(1)>\\"\n</STYLE>`;

const HTML_PAYLOADS = [
  `<img src=x onerror=alert(1)>`,
  `<a href="java&#x09;script:alert(1)">x</a>`,
  `<a href="&#106;avascript:alert(1)">x</a>`,
  `<a href="javascript&colon;alert(1)">x</a>`,
  `<a href=" javascript:alert(1)">x</a>`,
  `<a href="JaVaScRiPt:alert(1)">x</a>`,
  `<a href="vbscript:msgbox(1)">x</a>`,
  `<a href="data:text/html,<script>alert(1)</script>">x</a>`,
  `<img src="data:text/html;base64,PHNjcmlwdD4=">`,
  `<svg><script>alert(1)</script></svg>`,
  `<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>`,
  `<noscript><p title="</noscript><img src=x onerror=alert(1)>">`,
  `<!--><img src=x onerror=alert(1)>-->`,
  `<!--!><img src=x onerror=alert(1)>-->`,
  `<p title="a > b" onclick="x">t</p>`,
  `<p/onclick=alert(1)>x`,
  `<a aria-x"onmouseover=alert(1) href=https://a>x</a>`,
  `<scr<script>ipt>alert(1)</script>`,
  `<style>@import 'x';</style><p>ok</p>`,
  `<textarea><img src=x onerror=alert(1)></textarea>`,
  `<xmp><img src=x onerror=alert(1)></xmp>`,
  `<a href="https://x" target=_blank rel="opener">x</a>`,
  `<iframe srcdoc="<script>alert(1)</script>"></iframe>`,
  `<base href="javascript:alert(1)//">`,
  `<meta http-equiv="refresh" content="0;url=javascript:alert(1)">`,
  `<form action="javascript:alert(1)"><button>x</button></form>`,
  `<div style="background:url(javascript:alert(1))">x</div>`,
  `<a href="&#0000106&#0000097&#0000118&#0000097&#0000115&#0000099&#0000114&#0000105&#0000112&#0000116&#0000058alert(1)">x</a>`,
  `<a href="jav&#x0A;ascript:alert(1)">x</a>`,
  `<a href="\u0001javascript:alert(1)">x</a>`,
  `<img src="//evil" srcset="javascript:alert(1)">`,
  `<a href="javascript&#58alert(1)">x</a>`,
  `<a href="java&NewLine;script:alert(1)">x</a>`,
  `</div></div></body><img src=x onerror=alert(1)>`
];

/** What a parsed document holds that could run script or load a script URL. */
function checkDocument(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const problems: string[] = [];
  if (
    doc.querySelectorAll("script, iframe, object, embed, base, form, style:not(head style), meta:not(head meta)")
      .length > 0
  ) {
    problems.push("dangerous element in body");
  }
  for (const element of Array.from(doc.querySelectorAll("*"))) {
    for (const attribute of Array.from(element.attributes)) {
      if (/^on/i.test(attribute.name) || attribute.name === "srcdoc" || attribute.name === "srcset") {
        problems.push(`handler ${attribute.name} on ${element.localName}`);
      }
      const url = Array.from(attribute.value)
        .filter((character) => character.charCodeAt(0) > 0x1f)
        .join("");
      if ((attribute.name === "href" || attribute.name === "src") && /^\s*(javascript|vbscript|data:text)/i.test(url)) {
        problems.push(`url ${attribute.value}`);
      }
    }
  }
  return problems;
}

describe("the print document keeps definition text and answers inert", () => {
  it("answers, labels, title and slot texts never become markup", async () => {
    const fields: ComponentNode[] = [
      { id: "name", type: "text", configuration: { label: EVIL, description: EVIL, prefix: EVIL, suffix: EVIL } },
      {
        id: "pick",
        type: "radio",
        configuration: { label: EVIL, options: [{ value: "a", label: EVIL, description: EVIL }] }
      }
    ];
    const runtime = runtimeOf(
      form(fields, { title: EVIL, print: { header: { start: `${EVIL}{{name}}` }, footer: { end: "{{name}}" } } })
    );
    runtime.setValue("name", EVIL);
    runtime.setValue("pick", EVIL);
    for (const rendition of ["answers", "filled", "blank"] as const) {
      const model = await buildPrintModel(runtime, {
        render: { journeyKit: EagerJourneyRenderKit },
        today: "2026-03-15",
        rendition,
        notice: { kind: "info", title: EVIL, message: EVIL, details: [{ label: EVIL, value: EVIL }] } as never
      });
      const html = buildPrintDocument(model);
      expect(checkDocument(html)).toEqual([]);
      // Nothing closes the style sheet early.
      const doc = new DOMParser().parseFromString(html, "text/html");
      expect(doc.head.querySelectorAll("style").length).toBeGreaterThan(0);
      for (const style of Array.from(doc.head.querySelectorAll("style"))) {
        expect(style.textContent).not.toMatch(/<\/style/i);
      }
    }
  });

  it("html content blocks stay inert in the print document", async () => {
    const fields: ComponentNode[] = HTML_PAYLOADS.map((content, index) => ({
      id: `h${index}`,
      type: "html",
      configuration: { content }
    }));
    fields.push({ id: "after", type: "text", configuration: { label: "After" } });
    const runtime = runtimeOf(form(fields, { title: "T" }));
    const model = await buildPrintModel(runtime, {
      render: { journeyKit: EagerJourneyRenderKit },
      today: "2026-03-15"
    });
    const html = buildPrintDocument(model);
    expect(checkDocument(html)).toEqual([]);
    for (const payload of HTML_PAYLOADS) {
      expect(checkDocument(`<!doctype html><body><div>${sanitizeStaticHtml(payload)}</div>`), payload).toEqual([]);
    }
    // Every block stays inside its own wrapper: the field after them is a top-level node.
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector('.datum-print > [data-component-id="after"]')).not.toBeNull();
    expect(doc.querySelectorAll(".dp-content").length).toBeGreaterThan(20);
    expect(doc.querySelector('a[href^="https://x"]')?.getAttribute("rel")).toBe("noopener noreferrer");
  });
});
