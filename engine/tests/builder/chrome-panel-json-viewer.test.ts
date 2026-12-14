// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  DATUM_BUILDER_CHROME_PANEL_TAG,
  defineBuilderChromePanel,
  type DatumBuilderChromePanelElement
} from "../../form-engine/builder/chrome/builder-chrome-panel.js";
import type { JsonViewer } from "../../form-engine/builder/web-component/shared/json-viewer.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * The Header & footer panel's View JSON mounts a read-only editor (a lazily loaded CodeMirror
 * chunk) over the `<pre>` it draws. The editor holds window and document listeners, so the
 * panel destroys it when it leaves the document and when a paint draws no JSON; back in the
 * document, the panel paints and mounts it again. The loader is replaced by one that mounts a
 * stand-in at once, whose `destroy` the tests watch.
 */

const mounted: Array<{ viewer: JsonViewer; destroy: ReturnType<typeof vi.fn> }> = [];

vi.mock("../../form-engine/builder/web-component/shared/json-viewer-loader.js", () => ({
  mountJsonViewerAfter: (source: HTMLElement, _options: unknown, done: (viewer: JsonViewer) => void) => {
    const destroy = vi.fn();
    const viewer = { scrollTop: 0, destroy } as unknown as JsonViewer;
    mounted.push({ viewer, destroy });
    source.hidden = true;
    done(viewer);
  }
}));

defineBuilderChromePanel();

afterEach(() => {
  mounted.length = 0;
  document.body.innerHTML = "";
});

const form = (): ComponentNode =>
  ({
    id: "root",
    type: "form",
    configuration: { chrome: { header: [{ id: "welcome", type: "heading", text: "Apply" }] } },
    children: { content: [] }
  }) as unknown as ComponentNode;

/** A panel on the page with its JSON view open. */
function openJson(): DatumBuilderChromePanelElement {
  const panel = document.createElement(DATUM_BUILDER_CHROME_PANEL_TAG) as DatumBuilderChromePanelElement;
  panel.controller = new BuilderController({ initialRoot: form() });
  document.body.append(panel);
  panel.shadowRoot!.querySelector<HTMLElement>('[data-chrome-tab="json"]')!.click();
  expect(panel.shadowRoot!.querySelector("[data-json-view]")).not.toBeNull();
  expect(mounted).toHaveLength(1);
  return panel;
}

describe("the Header & footer panel's JSON editor", () => {
  it("is destroyed when the panel leaves the document, and mounted again when it returns", () => {
    const panel = openJson();
    panel.remove();
    expect(mounted[0]!.destroy).toHaveBeenCalledTimes(1);

    document.body.append(panel);
    expect(panel.shadowRoot!.querySelector("[data-json-view]")).not.toBeNull();
    expect(mounted).toHaveLength(2);
    expect(mounted[1]!.destroy).not.toHaveBeenCalled();
  });

  it("is destroyed when the controller goes", () => {
    const panel = openJson();
    panel.controller = undefined;
    expect(panel.shadowRoot!.querySelector("[data-json-view]")).toBeNull();
    expect(mounted[0]!.destroy).toHaveBeenCalledTimes(1);
  });

  it("is destroyed when the panel is handed another mode's document", () => {
    const panel = openJson();
    panel.primary = false;
    expect(panel.shadowRoot!.querySelector("[data-json-view]")).toBeNull();
    expect(mounted[0]!.destroy).toHaveBeenCalledTimes(1);
  });
});
