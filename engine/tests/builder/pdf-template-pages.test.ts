// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTemplatePageViewer } from "../../form-engine/builder/pdf-designer/template-pages.js";
import type { PdfAreaRect } from "../../form-engine/builder/pdf-designer/template-mode.js";
import type { PdfTemplateArea } from "../../form-engine/core/schema/pdf-layout.js";
import type { PdfTemplateInfo } from "../../form-engine/render/pdf/pdf-abi.js";
import type { PdfPageRasterizer } from "../../form-engine/render/pdf/pdf-pages.js";

const LETTER = { pages: [{ index: 1, width: 612, height: 792 }], fields: [] } as unknown as PdfTemplateInfo;

/** jsdom has no PointerEvent: a mouse event with the pointer fields the viewer reads. */
function pointer(type: string, target: Element, x: number, y: number): void {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 });
  Object.defineProperty(event, "pointerId", { value: 1 });
  target.dispatchEvent(event);
}

/** A viewer showing one Letter page with `rect` as its selected area, and the rectangles it reported. */
function rig(rect: PdfAreaRect) {
  const changes: PdfAreaRect[] = [];
  const viewer = createTemplatePageViewer({
    escape: (value: string) => value,
    onSelect: () => undefined,
    onAreaCreate: () => undefined,
    onAreaChange: (_id, next) => changes.push(next),
    onAreaRemove: () => undefined,
    onFieldClick: () => undefined
  });
  document.body.append(viewer.element);
  viewer.setDocument(LETTER, undefined);
  const area = { id: "note", page: 1, rect } as PdfTemplateArea;
  viewer.setAreas([area], "note");
  const overlay = viewer.element.querySelector<SVGSVGElement>("svg.dpd-page__overlay")!;
  // The overlay's box is the page at the viewer's scale; jsdom puts it at the origin.
  const scale = Number(overlay.getAttribute("width")) / 612;
  /** Drags `handle` (or the box, `"move"`) by `dx`, `dy` page points. */
  const drag = (handle: string, dx: number, dy: number): void => {
    const target =
      handle === "move"
        ? overlay.querySelector("[data-area='note'] .dpd-area__box")!
        : overlay.querySelector(`[data-area='note'] [data-handle='${handle}']`)!;
    const startX = handle === "move" || !handle.includes("e") ? rect.x : rect.x + rect.width;
    const startY = rect.y;
    pointer("pointerdown", target, startX * scale, startY * scale);
    pointer("pointermove", overlay, (startX + dx) * scale, (startY + dy) * scale);
    pointer("pointerup", overlay, (startX + dx) * scale, (startY + dy) * scale);
  };
  return { viewer, changes, drag };
}

describe("createTemplatePageViewer drags", () => {
  it("stops a resized edge at the page's edge and leaves the opposite edge where it was", () => {
    const east = rig({ x: 500, y: 100, width: 50, height: 20 });
    east.drag("e", 200, 0);
    expect(east.changes.at(-1)).toEqual({ x: 500, y: 100, width: 112, height: 20 });
    east.viewer.dispose();

    const west = rig({ x: 10, y: 100, width: 50, height: 20 });
    west.drag("w", -30, 0);
    expect(west.changes.at(-1)).toEqual({ x: 0, y: 100, width: 60, height: 20 });
    west.viewer.dispose();

    const north = rig({ x: 100, y: 10, width: 50, height: 20 });
    north.drag("n", 0, -30);
    expect(north.changes.at(-1)).toEqual({ x: 100, y: 0, width: 50, height: 30 });
    north.viewer.dispose();
  });

  it("still slides a moved box back onto the page whole", () => {
    const moved = rig({ x: 500, y: 100, width: 50, height: 20 });
    moved.drag("move", 200, 0);
    expect(moved.changes.at(-1)).toEqual({ x: 562, y: 100, width: 50, height: 20 });
    moved.viewer.dispose();
  });
});

/**
 * A viewer of one Letter page whose rasteriser renders when the test says: each `render` call
 * waits in `renders` until its `resolve` hands back `picture()`.
 */
function pictureRig(picture: () => HTMLCanvasElement | Blob) {
  const renders: Array<{ scale: number; resolve: () => void }> = [];
  const rasterizer: PdfPageRasterizer = {
    open: async () => ({
      pageCount: 1,
      pageSize: () => ({ width: 612, height: 792 }),
      render: (_index, { scale }) =>
        new Promise((resolve) => renders.push({ scale, resolve: () => resolve(picture()) })),
      close: () => undefined
    })
  };
  const viewer = createTemplatePageViewer({
    rasterizer: async () => rasterizer,
    escape: (value: string) => value,
    onSelect: () => undefined,
    onAreaCreate: () => undefined,
    onAreaChange: () => undefined,
    onAreaRemove: () => undefined,
    onFieldClick: () => undefined
  });
  document.body.append(viewer.element);
  viewer.setDocument(LETTER, new Uint8Array([37, 80, 68, 70]));
  const pictureEl = (): HTMLElement | null => viewer.element.querySelector<HTMLElement>(".dpd-page__picture");
  const overlayWidth = (): string => viewer.element.querySelector("svg.dpd-page__overlay")!.getAttribute("width")!;
  return { viewer, renders, pictureEl, overlayWidth };
}

/** jsdom has no object URLs: the viewer's are stubbed, and put back as they were after each test. */
const urlStatics = URL as unknown as {
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
};
const urlDescriptors = {
  createObjectURL: Object.getOwnPropertyDescriptor(URL, "createObjectURL"),
  revokeObjectURL: Object.getOwnPropertyDescriptor(URL, "revokeObjectURL")
};

afterEach(() => {
  for (const [name, descriptor] of Object.entries(urlDescriptors)) {
    if (descriptor) {
      Object.defineProperty(URL, name, descriptor);
    } else {
      delete (urlStatics as Record<string, unknown>)[name];
    }
  }
  document.body.innerHTML = "";
});

describe("createTemplatePageViewer pictures", () => {
  it("renders a page still waiting for its first picture again when the zoom changes under it", async () => {
    const { viewer, renders, pictureEl, overlayWidth } = pictureRig(() => document.createElement("canvas"));
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    const first = renders[0]!.scale;
    viewer.zoom(2);
    // The picture at the old scale is thrown away; the page has none, so it asks again at the new one.
    renders[0]!.resolve();
    await vi.waitFor(() => expect(renders).toHaveLength(2));
    expect(renders[1]!.scale).toBeCloseTo(first * 2);
    expect(pictureEl()).toBeNull();
    renders[1]!.resolve();
    await vi.waitFor(() => expect(pictureEl()).not.toBeNull());
    // Drawn at the zoomed size, the overlay's.
    expect(parseFloat(pictureEl()!.style.width)).toBeCloseTo(Number(overlayWidth()), 1);
    viewer.dispose();
  });

  it("lets go of a replaced picture's object URL, once", async () => {
    let made = 0;
    urlStatics.createObjectURL = () => `blob:stub-${(made += 1)}`;
    const revoke = vi.fn();
    urlStatics.revokeObjectURL = revoke;
    const { viewer, renders, pictureEl } = pictureRig(() => new Blob(["png"], { type: "image/png" }));
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    renders[0]!.resolve();
    await vi.waitFor(() => expect(pictureEl()?.getAttribute("src")).toBe("blob:stub-1"));

    // A zoom redraws the page that has a picture; the new one replaces the first.
    viewer.zoom(2);
    await vi.waitFor(() => expect(renders).toHaveLength(2));
    renders[1]!.resolve();
    await vi.waitFor(() => expect(pictureEl()?.getAttribute("src")).toBe("blob:stub-2"));
    expect(revoke.mock.calls).toEqual([["blob:stub-1"]]);

    // Closing releases the one still shown, and not the first a second time.
    viewer.dispose();
    expect(revoke.mock.calls).toEqual([["blob:stub-1"], ["blob:stub-2"]]);
  });
});
