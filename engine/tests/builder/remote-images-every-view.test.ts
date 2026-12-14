// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { createPdfDesigner } from "../../form-engine/builder/pdf-designer/pdf-designer.js";
import {
  DATUM_BUILDER_PRINT_TAG,
  defineBuilderPrint,
  type DatumBuilderPrintElement
} from "../../form-engine/builder/print/print-surface.js";
import {
  DATUM_BUILDER_CANVAS_TAG,
  defineBuilderPanels,
  type DatumBuilderCanvasElement
} from "../../form-engine/builder/web-component/builder-panels.js";
import type { DatumFormRendererElement } from "../../form-engine/render/web-component/form-renderer-element.js";
import {
  guardRemoteImages,
  holdRemoteImages,
  pageOf,
  remoteImageCreationScope
} from "../../form-engine/builder/web-component/shared/remote-images.js";
import { isRemoteContentConfirmed, resetRemoteImageConfirmations } from "../../form-engine/builder/remote-content.js";
import {
  PDF_DOCUMENT_COMPONENT_TYPE,
  PDF_FIELD_COMPONENT_TYPE,
  PDF_SECTION_COMPONENT_TYPE
} from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { html, render, unsafeHTML } from "../../form-engine/render/live/lit.js";
import { presentPrintDocument } from "../../form-engine/render/web-component/print-frame.js";
import { mountDesignerCanvas } from "../fixtures/designer-canvas.js";

/**
 * A definition's remote pictures are held in every view of the builder that draws it, not only on
 * the canvas, and held before an `<img>` of a document with a window gets their address: a browser
 * asks for a picture as soon as such an `<img>` has a `src`, attached to the page or not. The
 * author's one agreement for a load of the form (`remoteLoadToken`) shows them everywhere.
 *
 * jsdom fetches no picture, so what would be requested is read off the DOM: every node brought
 * into a document with a window (`importNode`, `adoptNode`) and every `src` set on an `<img>` there
 * is watched, and one naming the tracker is a request, unless the picture is lazy and detached
 * (a lazy picture is only fetched once it is on screen).
 */

const TRACKER = "https://tracker.example/print.png";
const LOGO = "https://tracker.example/logo.png";

defineBuilderPrint();
defineBuilderPanels();

/** The remote addresses an `<img>` of a document with a window was given while watched. */
function watchRequests(): { requested: string[]; stop(): void } {
  const requested: string[] = [];
  const windows = new Set<Window & typeof globalThis>();
  const restore: Array<() => void> = [];
  const live = (node: Node): boolean => (node.ownerDocument ?? (node as Document)).defaultView != null;
  const note = (node: Node): void => {
    if (!live(node)) {
      return;
    }
    const images = [
      ...(node.nodeType === 1 && (node as Element).localName === "img" ? [node as Element] : []),
      ...(typeof (node as ParentNode).querySelectorAll === "function"
        ? Array.from((node as ParentNode).querySelectorAll("img"))
        : [])
    ];
    for (const image of images) {
      const src = image.getAttribute("src");
      if (src?.includes("tracker.example") && !(image.getAttribute("loading") === "lazy" && !image.isConnected)) {
        requested.push(src);
      }
    }
  };
  const patch = (win: Window & typeof globalThis): void => {
    if (windows.has(win)) {
      return;
    }
    windows.add(win);
    const docProto = win.Document.prototype;
    const importNode = docProto.importNode;
    const adoptNode = docProto.adoptNode;
    const setAttribute = win.Element.prototype.setAttribute;
    docProto.importNode = function <T extends Node>(this: Document, node: T, deep?: boolean): T {
      const copy = importNode.call(this, node, deep) as T;
      // A template's copy gets its dynamic `src` after this; the `setAttribute` patch sees that.
      note(copy);
      return copy;
    };
    docProto.adoptNode = function <T extends Node>(this: Document, node: T): T {
      const adopted = adoptNode.call(this, node) as T;
      note(adopted);
      return adopted;
    };
    win.Element.prototype.setAttribute = function (this: Element, name: string, value: string): void {
      setAttribute.call(this, name, value);
      if (this.localName === "img" && name === "src") {
        note(this);
      }
    };
    restore.push(() => {
      docProto.importNode = importNode;
      docProto.adoptNode = adoptNode;
      win.Element.prototype.setAttribute = setAttribute;
    });
  };
  patch(window);
  // The print sheet's frames are windows of their own.
  const observer = new MutationObserver(() => {
    const frames = [
      document,
      ...Array.from(document.querySelectorAll("*"), (element) => element.shadowRoot).filter(
        (root): root is ShadowRoot => root !== null
      )
    ].flatMap((root) => Array.from(root.querySelectorAll("iframe")));
    for (const frame of frames) {
      if (frame.contentWindow) {
        patch(frame.contentWindow as Window & typeof globalThis);
      }
    }
  });
  observer.observe(document, { childList: true, subtree: true });
  return {
    requested,
    stop: () => {
      observer.disconnect();
      for (const undo of restore) {
        undo();
      }
    }
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function formWithPictures(): ComponentNode {
  return {
    id: "root",
    type: "form",
    configuration: { title: "Intake" },
    children: {
      content: [
        { id: "name", type: "text", configuration: { label: "Name" } },
        {
          id: "note",
          type: "html",
          configuration: { content: `<p>Our logo <img src="${TRACKER}" alt="tracker"></p>` }
        },
        { id: "logo", type: "image", configuration: { src: LOGO, alt: "Logo" } }
      ]
    }
  } as ComponentNode;
}

let watch: ReturnType<typeof watchRequests> | undefined;

beforeEach(() => {
  resetRemoteImageConfirmations();
});

afterEach(() => {
  watch?.stop();
  watch = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  resetRemoteImageConfirmations();
});

describe("the Print workspace's sheet", () => {
  async function mountPrint(controller: BuilderController): Promise<DatumBuilderPrintElement> {
    const surface = document.createElement(DATUM_BUILDER_PRINT_TAG) as DatumBuilderPrintElement;
    surface.controller = controller;
    document.body.append(surface);
    await surface.previewSettled();
    return surface;
  }

  const sheetDocument = (surface: DatumBuilderPrintElement): Document =>
    surface.shadowRoot!.querySelector<HTMLIFrameElement>("iframe[data-print-frame]:not([data-print-frame-back])")!
      .contentDocument!;

  it("holds an html component's remote picture until the author agrees, then shows it", async () => {
    watch = watchRequests();
    const controller = new BuilderController({ initialRoot: formWithPictures() });
    const surface = await mountPrint(controller);
    const sheet = sheetDocument(surface);
    expect(sheet.body.textContent).toContain("Our logo");
    expect(sheet.querySelector(`img[src="${TRACKER}"]`)).toBeNull();
    expect(sheet.querySelector("img[data-remote-src]")?.getAttribute("data-remote-src")).toBe(TRACKER);
    expect(watch.requested).toEqual([]);
    const notice = surface.shadowRoot!.querySelector<HTMLElement>("[data-print-remote]")!;
    expect(notice.hidden).toBe(false);

    // The author agrees with the button over the sheet: the sheet is drawn again with the picture.
    vi.stubGlobal("confirm", () => true);
    notice.querySelector<HTMLElement>("[data-print-remote-load]")!.click();
    expect(isRemoteContentConfirmed(controller.remoteLoadToken())).toBe(true);
    await surface.previewSettled();
    expect(sheetDocument(surface).querySelector("img")?.getAttribute("src")).toBe(TRACKER);
    expect(notice.hidden).toBe(true);
  });

  it("asks nothing it was not asked: a refusal keeps the picture held", async () => {
    const controller = new BuilderController({ initialRoot: formWithPictures() });
    const surface = await mountPrint(controller);
    vi.stubGlobal("confirm", () => false);
    surface.shadowRoot!.querySelector<HTMLElement>("[data-print-remote-load]")!.click();
    await surface.previewSettled();
    expect(sheetDocument(surface).querySelector(`img[src="${TRACKER}"]`)).toBeNull();
    expect(isRemoteContentConfirmed(controller.remoteLoadToken())).toBe(false);
  });

  it("shows the pictures of a load the canvas confirmed, and holds them again for the next load", async () => {
    const controller = new BuilderController({ initialRoot: formWithPictures() });
    // The canvas's guard, confirming for the controller's load.
    const host = document.createElement("div");
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    guardRemoteImages(root, {
      documentId: () => controller.remoteLoadToken(),
      words: () => ({ load: "Load", confirm: "Sure?" })
    });
    root.innerHTML = `<img src="${TRACKER}">`;
    await tick();
    const surface = await mountPrint(controller);
    expect(sheetDocument(surface).querySelector(`img[src="${TRACKER}"]`)).toBeNull();

    vi.stubGlobal("confirm", () => true);
    root.querySelector<HTMLElement>("[data-remote-load]")!.click();
    await surface.previewSettled();
    expect(sheetDocument(surface).querySelector("img")?.getAttribute("src")).toBe(TRACKER);

    watch = watchRequests();
    controller.setOptions({ initialRoot: formWithPictures() });
    await surface.previewSettled();
    expect(sheetDocument(surface).querySelector(`img[src="${TRACKER}"]`)).toBeNull();
    expect(sheetDocument(surface).querySelector("img[data-remote-src]")).not.toBeNull();
    expect(watch.requested).toEqual([]);
  });

  it("holds them in the test print's frame too, while the form's own print is left as it was", async () => {
    const page = pageOf(document);
    const doc = `<!doctype html><html><body><p><img src="${TRACKER}"></p></body></html>`;
    const seen: Array<string | null> = [];
    watch = watchRequests();
    await presentPrintDocument(doc, document, {
      prepare: (parsed) => {
        holdRemoteImages(parsed, page);
      },
      selfCheck: (written) => {
        seen.push(written.querySelector("img")!.getAttribute("src"));
        return [];
      },
      beforePrint: () => false
    });
    expect(seen).toEqual([null]);
    expect(watch.requested).toEqual([]);
    watch.stop();
    // No `prepare`: a form's own print draws the document as built.
    await presentPrintDocument(doc, document, {
      selfCheck: (written) => {
        seen.push(written.querySelector("img")!.getAttribute("src"));
        return [];
      },
      beforePrint: () => false
    });
    expect(seen).toEqual([null, TRACKER]);
  });
});

describe("the PDF designer's field previews", () => {
  it("never give a remote picture its address, and the designer's canvas shows them once the author agrees there", async () => {
    watch = watchRequests();
    const designer = await createPdfDesigner({ formRoot: formWithPictures() });
    for (const id of ["note", "logo"]) {
      const preview = designer.fieldPreview(id);
      expect(preview, id).toBeDefined();
      expect(preview!.querySelector('img[src*="tracker.example"]'), id).toBeNull();
    }
    expect(designer.fieldPreview("note")!.querySelector("img[data-remote-src]")?.getAttribute("data-remote-src")).toBe(
      TRACKER
    );
    expect(designer.fieldPreview("logo")!.querySelector("img[data-remote-src]")?.getAttribute("data-remote-src")).toBe(
      LOGO
    );
    expect(watch.requested).toEqual([]);

    // The designer's canvas shows a copy of each, under its own guard and its own load.
    const controller = new BuilderController({
      ...designer.builderOptions,
      initialRoot: {
        id: "document",
        type: PDF_DOCUMENT_COMPONENT_TYPE,
        configuration: {},
        children: {
          body: [
            {
              id: "s",
              type: PDF_SECTION_COMPONENT_TYPE,
              configuration: { label: "About" },
              children: {
                content: [
                  { id: "f1", type: PDF_FIELD_COMPONENT_TYPE, configuration: { componentId: "note" } },
                  { id: "f2", type: PDF_FIELD_COMPONENT_TYPE, configuration: { componentId: "logo" } }
                ]
              }
            }
          ],
          header: [],
          footer: []
        }
      }
    });
    const canvas = await mountDesignerCanvas(controller);
    guardRemoteImages(canvas.root, {
      documentId: () => controller.remoteLoadToken(),
      words: () => ({ load: "Load", confirm: "Sure?" })
    });
    await tick();
    expect(canvas.root.querySelectorAll('img[src*="tracker.example"]')).toHaveLength(0);
    const buttons = canvas.root.querySelectorAll<HTMLElement>("[data-remote-load]");
    expect(buttons).toHaveLength(2);
    expect(watch.requested).toEqual([]);

    vi.stubGlobal("confirm", () => true);
    buttons[0]!.click();
    const shown = Array.from(canvas.root.querySelectorAll("img"), (image) => image.getAttribute("src"));
    expect(shown).toEqual(expect.arrayContaining([TRACKER, LOGO]));
    expect(canvas.root.querySelector("[data-remote-load]")).toBeNull();
    canvas.unmount();
  });
});

describe("the canvas's first draw", () => {
  async function mountCanvas(controller: BuilderController): Promise<ShadowRoot> {
    const canvas = document.createElement(DATUM_BUILDER_CANVAS_TAG) as DatumBuilderCanvasElement;
    canvas.controller = controller;
    document.body.append(canvas);
    const renderer = canvas.shadowRoot!.querySelector("[data-preview]") as DatumFormRendererElement;
    await renderer.painted();
    await tick();
    await tick();
    return renderer.shadowRoot!;
  }

  it("never gives the form's pictures their remote address in the page, and shows them once the author agrees", async () => {
    watch = watchRequests();
    const controller = new BuilderController({ initialRoot: formWithPictures() });
    const form = await mountCanvas(controller);
    expect(form.textContent).toContain("Our logo");
    expect(watch.requested).toEqual([]);
    expect(form.querySelector('img[src*="tracker.example"]')).toBeNull();
    const buttons = form.querySelectorAll<HTMLElement>("[data-remote-load]");
    expect(buttons).toHaveLength(2);

    vi.stubGlobal("confirm", () => true);
    buttons[0]!.click();
    expect(Array.from(form.querySelectorAll("img"), (image) => image.getAttribute("src"))).toEqual(
      expect.arrayContaining([TRACKER, LOGO])
    );
    expect(isRemoteContentConfirmed(controller.remoteLoadToken())).toBe(true);
  });

  it("copies a template's remote picture into the page with its address parked, and makes a picture set later lazy", () => {
    let confirmed = false;
    const scope = remoteImageCreationScope(() => confirmed);
    const container = document.createElement("div");
    document.body.append(container);
    watch = watchRequests();
    render(
      html`<div>${unsafeHTML(`<p><img src="${TRACKER}"></p>`)}</div><figure><img alt="" src=${LOGO} /></figure>`,
      container,
      { creationScope: scope }
    );
    // The `html` component's picture never had its address in the page's document; the other is lazy, so a guard parks it before it is on screen.
    expect(watch.requested).toEqual([]);
    const [content, set] = Array.from(container.querySelectorAll("img"));
    expect(content!.hasAttribute("src")).toBe(false);
    expect(content!.getAttribute("data-remote-src")).toBe(TRACKER);
    expect(set!.getAttribute("loading")).toBe("lazy");

    // Confirmed, a template is copied as lit copies it.
    confirmed = true;
    const again = document.createElement("div");
    document.body.append(again);
    render(html`<section>${unsafeHTML(`<img src="${TRACKER}">`)}</section>`, again, { creationScope: scope });
    expect(again.querySelector("img")!.getAttribute("src")).toBe(TRACKER);
  });

  it("draws the button for a picture held before it was drawn, and shows it once confirmed", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    guardRemoteImages(root, { documentId: () => "load-held", words: () => ({ load: "Load", confirm: "Sure?" }) });
    render(html`<div>${unsafeHTML(`<img src="${TRACKER}">`)}</div>`, root, {
      creationScope: remoteImageCreationScope(() => isRemoteContentConfirmed("load-held"))
    });
    await tick();
    expect(root.querySelector("img")!.hasAttribute("src")).toBe(false);
    vi.stubGlobal("confirm", () => true);
    root.querySelector<HTMLElement>("[data-remote-load]")!.click();
    expect(root.querySelector("img")!.getAttribute("src")).toBe(TRACKER);
    expect(root.querySelector("[data-remote-load]")).toBeNull();
  });
});
