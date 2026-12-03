import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { modesReady, sampleDefinition, until } from "./helpers.js";

/*
 * The builder under a Content-Security-Policy whose style-src has no 'unsafe-inline': such a page
 * refuses every <style> element a script writes. Where its roots can adopt constructed sheets
 * (every current browser, and jsdom), the builder writes none: its shell, its panels and its
 * workspaces all adopt their rules. The real browser check is `npm run integrity:browser`, which
 * draws the builder under that policy and fails on any violation.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

/** Every shadow root under `root`, `root` included, however deep. */
function shadowRoots(root: ShadowRoot): ShadowRoot[] {
  const found = [root];
  for (const element of root.querySelectorAll("*")) {
    if (element.shadowRoot) {
      found.push(...shadowRoots(element.shadowRoot));
    }
  }
  return found;
}

/** The `<style>` elements in the element's roots, each named by its root's host. */
function styleElements(element: DatumFormBuilderElement): string[] {
  return shadowRoots(element.shadowRoot!).flatMap((root) =>
    Array.from(root.querySelectorAll("style"), () => root.host.localName)
  );
}

function withEverything(): FormDefinition {
  const definition = sampleDefinition();
  definition.localization = {
    defaultLocale: "en",
    supportedLocales: [
      { code: "en", label: "English" },
      { code: "fr", label: "Français" }
    ]
  };
  definition.journey = {
    journeys: [{ id: "apply", name: "Apply", pages: [{ id: "p1", components: ["fullName"] }] }]
  } as NonNullable<FormDefinition["journey"]>;
  return definition;
}

describe("the builder under a style-src without 'unsafe-inline'", () => {
  it("writes no <style> element in any of its roots: every workspace and panel adopts its rules", async () => {
    const element = document.createElement("datum-form-builder") as DatumFormBuilderElement;
    element.definition = withEverything();
    document.body.append(element);
    await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
    await modesReady(element);
    const builder = element.builder!;
    expect(styleElements(element)).toEqual([]);
    const shell = builder.shadowRoot!;
    expect(shell.adoptedStyleSheets.length).toBeGreaterThan(0);
    for (const workspace of ["logic", "data", "languages", "journeys", "pdf", "print", "form"] as const) {
      builder.setWorkspace(workspace);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect({ workspace, styles: styleElements(element) }).toEqual({ workspace, styles: [] });
    }
    for (const panel of ["components", "outline", "variables", "tests", "chrome", "form"] as const) {
      builder.panel = panel;
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect({ panel, styles: styleElements(element) }).toEqual({ panel, styles: [] });
    }
    builder.controller.select("fullName");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(styleElements(element)).toEqual([]);
  });
});
