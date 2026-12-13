// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { chromeFeature } from "../../form-engine/render/live/chrome.js";
import type { LiveBinding } from "../../form-engine/render/live/contract.js";
import { datumHtml } from "../../form-engine/render/live/datum/content.js";
import { datumTextComponents } from "../../form-engine/render/live/datum/text-fields.js";
import { runtimeOf, settled, unmountAll, wrapper } from "../live-chrome-harness.js";
import { mountDatum } from "../live-datum-kit.js";

/*
 * An html block shares its shadow root with the form's fields, so an author's id is written with
 * the block's own prefix (`<componentId>:<id>`, a chrome part's `chrome.<partId>:<id>`): an
 * author's `<h2 id="email">` cannot take the `email` field's id, and with it the field's label,
 * error link and `getElementById` lookups. What in the block names one of its ids (an in-page
 * `href="#…"`, a cell's `headers`, an id-naming `aria-*`) is prefixed the same way, so it still
 * meets its target and never a field.
 */

afterEach(unmountAll);

const binding: LiveBinding = { id: "datum", label: "Datum", components: { ...datumTextComponents(), html: datumHtml } };

const email: ComponentNode = { id: "email", type: "text", configuration: { label: "Email", required: true } };

function definitionOf(children: ComponentNode[], configuration: Record<string, unknown> = {}): FormDefinition {
  return {
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration, children: { content: children } }
  };
}

async function mountedForm(definition: FormDefinition) {
  const m = await mountDatum(definition, {
    runtime: runtimeOf(definition),
    binding,
    datum: binding,
    features: [chromeFeature()]
  });
  await settled(m.form);
  return m;
}

/** The field's own input, and the elements its id and its label resolve to. */
function controlOf(root: ShadowRoot): { input: HTMLInputElement; byId: HTMLElement | null; labelled: Element | null } {
  const field = wrapper(root, "email");
  return {
    input: field.querySelector("input")!,
    byId: root.getElementById("email"),
    labelled: field.querySelector("label")!.control
  };
}

describe("an html block's ids", () => {
  it("are prefixed with the block's id, so the field keeps its own id and label", async () => {
    const m = await mountedForm(
      definitionOf([
        {
          id: "intro",
          type: "html",
          configuration: {
            content:
              '<h2 id="email">Your email</h2><p><a href="#email">Jump</a> <a href="https://example.org/#email">Out</a></p>' +
              '<table><tr><th id="h1">Head</th></tr><tr><td headers="h1 h2">Cell</td></tr></table>'
          }
        },
        email
      ])
    );
    const { input, byId, labelled } = controlOf(m.root);
    expect(input.id).toBe("email");
    expect(byId).toBe(input);
    expect(labelled).toBe(input);

    const heading = m.root.querySelector("h2")!;
    expect(heading.id).toBe("intro:email");
    const [inPage, outward] = Array.from(m.root.querySelectorAll("p a"));
    expect(inPage?.getAttribute("href")).toBe("#intro:email");
    expect(outward?.getAttribute("href")).toBe("https://example.org/#email");
    expect(m.root.querySelector("th")?.id).toBe("intro:h1");
    expect(m.root.querySelector("td")?.getAttribute("headers")).toBe("intro:h1 intro:h2");
  });

  it("are prefixed with chrome.<partId> in a chrome html part", async () => {
    const m = await mountedForm(
      definitionOf([email], {
        chrome: { header: [{ id: "notice", type: "html", html: '<p id="email">Read this first</p>' }] }
      })
    );
    const { input, byId, labelled } = controlOf(m.root);
    expect(byId).toBe(input);
    expect(labelled).toBe(input);
    expect(m.root.querySelector(".datum-form__header p")?.id).toBe("chrome.notice:email");
  });

  it("spell out a part id's characters outside the id grammar, so the prefix holds no ':'", async () => {
    const m = await mountedForm(
      definitionOf([email], {
        chrome: { header: [{ id: "a b:c", type: "html", html: '<p id="email">Read this first</p>' }] }
      })
    );
    expect(m.root.querySelector(".datum-form__header p")?.id).toBe("chrome.a.20.b.3a.c:email");
  });

  it("prefix the ids an aria reference names, so it meets the block's own id and never the field", async () => {
    const m = await mountedForm(
      definitionOf(
        [
          {
            id: "intro",
            type: "html",
            configuration: {
              content:
                '<table aria-describedby="note"><tr><td>1</td></tr></table><p id="note">Totals in CAD</p>' +
                '<span aria-owns="email" aria-labelledby="email note">x</span>'
            }
          },
          email
        ],
        {
          chrome: {
            header: [
              {
                id: "notice",
                type: "html",
                html: '<section aria-labelledby="email"><h2 id="email">Before you start</h2><p aria-owns="email">x</p></section>'
              }
            ]
          }
        }
      )
    );
    const { input, byId } = controlOf(m.root);
    expect(byId).toBe(input);

    const table = m.root.querySelector("table")!;
    expect(m.root.getElementById(table.getAttribute("aria-describedby")!)?.textContent).toBe("Totals in CAD");
    const span = m.root.querySelector("span[aria-owns]")!;
    expect(span.getAttribute("aria-owns")).toBe("intro:email");
    expect(span.getAttribute("aria-labelledby")).toBe("intro:email intro:note");

    const region = m.root.querySelector(".datum-form__header section")!;
    expect(region.getAttribute("aria-labelledby")).toBe("chrome.notice:email");
    expect(m.root.getElementById(region.getAttribute("aria-labelledby")!)?.tagName).toBe("H2");
    expect(region.querySelector("p")?.getAttribute("aria-owns")).toBe("chrome.notice:email");
  });
});
