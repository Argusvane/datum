/**
 * Where the builder's modal dialogs sit: over the builder's own box, not the window.
 *
 * Every prompt and editor the builder raises is a `<dialog>` opened with `showModal()`, because
 * the top layer is the one place nothing on the page can stack above or clip, and a modal dialog
 * is the one thing nothing can be clicked past. The top layer is laid out against the window,
 * though, so a builder embedded in a page would centre its prompt in the middle of the window
 * (away from the field being edited, when the builder sits lower on the page) and dim a page that
 * is not its own.
 *
 * So the dialog stays modal and in the top layer, and is told where the builder is: the visible
 * part of the shell's box, as its four insets from the window's edges (one property, in the order
 * `inset` takes them) and a size, written as custom properties on the dialog. The dialog styles read them (`MODAL_INSET`, `MODAL_W`, `MODAL_H`) with
 * the window as the fallback, and the backdrop is clipped to the same box (`MODAL_BACKDROP_CLIP`),
 * so only the builder dims. A builder that fills the window (the page layout, Full window) gets
 * the insets of the window, so the dialog fills it. The box is followed while the dialog is
 * open, since the page can still be scrolled under a modal dialog.
 *
 * On a phone the on-screen keyboard covers the bottom of the window without making it shorter
 * (keyboard-inset-model.ts): while it is up over a builder on its phone tier, the box is cut to the
 * part of the window above it, so a dialog, and the box being typed in, stay in view. With no
 * keyboard, and at every other width, nothing changes.
 */
import { keyboardBand } from "../shell/keyboard-inset-model.js";
import { readViewport } from "../shell/keyboard-inset.js";
import { isRendered } from "./rendered.js";

/** The shell element whose box the dialogs keep to. */
const FRAME_TAG = "datum-builder";
/** The shell's visible box inside its shadow root (the host may be taller than what is drawn). */
const FRAME_BOX = '[data-shell="wrap"]';
/**
 * Less of the builder in view than this and a dialog would not fit in it: the window is used
 * instead, as it is where there is no layout to measure (a test DOM).
 */
const MIN_BOX = { width: 280, height: 220 };

const PROPERTIES = ["--db-modal-inset", "--db-modal-w", "--db-modal-h"] as const;

/** The dialog's `inset`: the builder's box, or the window where none was measured. */
export const MODAL_INSET = "var(--db-modal-inset, 0px)";
/** The width a dialog sizes itself against: the builder's box, or the window's. */
export const MODAL_W = "var(--db-modal-w, 100vw)";
/** The height a dialog sizes itself against: the builder's box, or the window's. */
export const MODAL_H = "var(--db-modal-h, 100vh)";
/**
 * The backdrop's declaration that keeps the scrim to the builder's box. The backdrop inherits
 * the properties from its dialog; an engine that does not hand them over falls back to the
 * whole window, which is the scrim as it was.
 */
export const MODAL_BACKDROP_CLIP = `clip-path: inset(${MODAL_INSET});`;

export interface ModalBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function viewportBox(): ModalBox {
  const root = document.documentElement;
  return {
    left: 0,
    top: 0,
    width: root.clientWidth || window.innerWidth || 0,
    height: root.clientHeight || window.innerHeight || 0
  };
}

/**
 * The window's part above an on-screen keyboard, the whole width, for a dialog of a builder on its
 * phone tier (as its sheets are); `undefined` with no keyboard, and at every other width.
 */
function aboveKeyboard(node: Node): ModalBox | undefined {
  if (!frameOf(node)?.hasAttribute("data-phone")) {
    return undefined;
  }
  const facts = readViewport();
  const band = facts ? keyboardBand(facts) : undefined;
  if (!band) {
    return undefined;
  }
  const view = viewportBox();
  const top = Math.max(band.top, 0);
  const bottom = Math.min(band.bottom, view.height);
  return { left: 0, top, width: view.width, height: Math.max(0, bottom - top) };
}

/** The builder shell a node belongs to, through however many shadow roots; the outermost host where there is no shell (a designer on its own). */
function frameOf(node: Node): Element | undefined {
  let outermost: Element | undefined;
  // A shadow root is told by its host, not by `instanceof`: the panels also run where there is no ShadowRoot global.
  for (
    let host = (node.getRootNode() as Partial<ShadowRoot>).host;
    host;
    host = (host.getRootNode() as Partial<ShadowRoot>).host
  ) {
    outermost = host;
    if (host.localName === FRAME_TAG) {
      break;
    }
  }
  if (!outermost) {
    return undefined;
  }
  return outermost.shadowRoot?.querySelector(FRAME_BOX) ?? outermost;
}

/** The part of the builder's box that is in view, or `undefined` when too little of it is (or nothing can be measured). */
function visibleFrameBox(node: Node): ModalBox | undefined {
  const frame = frameOf(node);
  if (!frame || typeof frame.getBoundingClientRect !== "function" || typeof document === "undefined") {
    return undefined;
  }
  const rect = frame.getBoundingClientRect();
  const view = aboveKeyboard(node) ?? viewportBox();
  const left = Math.max(rect.left, view.left);
  const top = Math.max(rect.top, view.top);
  const right = Math.min(rect.right, view.left + view.width);
  const bottom = Math.min(rect.bottom, view.top + view.height);
  const box = { left, top, width: right - left, height: bottom - top };
  return box.width >= MIN_BOX.width && box.height >= MIN_BOX.height ? box : undefined;
}

/**
 * The box a builder dialog is kept to, in window coordinates: the visible part of its builder,
 * or the window (above the keyboard while one is up). For code that places a dialog itself (a
 * drag keeps it inside this).
 */
export function modalBox(dialog: Element): ModalBox {
  return visibleFrameBox(dialog) ?? aboveKeyboard(dialog) ?? viewportBox();
}

/** Writes the builder's box onto the dialog for its styles to read; clears it where the window is the box. */
export function placeModal(dialog: HTMLElement): void {
  const box = visibleFrameBox(dialog) ?? aboveKeyboard(dialog);
  if (!box) {
    for (const property of PROPERTIES) {
      dialog.style.removeProperty(property);
    }
    return;
  }
  const view = viewportBox();
  const px = (value: number): string => `${Math.max(0, Math.round(value * 100) / 100)}px`;
  // One value, in the order `inset` takes its four: top, right, bottom, left.
  dialog.style.setProperty(
    "--db-modal-inset",
    [box.top, view.width - box.left - box.width, view.height - box.top - box.height, box.left].map(px).join(" ")
  );
  dialog.style.setProperty("--db-modal-w", px(box.width));
  dialog.style.setProperty("--db-modal-h", px(box.height));
}

const followed = new WeakSet<HTMLElement>();

/**
 * Places the dialog over its builder and keeps it there while it is open: the page scrolls under
 * a modal dialog, and the window can be resized. The following ends when the dialog closes or
 * leaves the document (a repaint replaces the element; the new one is followed when it is shown).
 */
export function followModalBox(dialog: HTMLElement): void {
  placeModal(dialog);
  if (followed.has(dialog) || typeof window === "undefined") {
    return;
  }
  followed.add(dialog);
  let queued = false;
  const isOpen = (): boolean => dialog.isConnected && dialog.hasAttribute("open");
  // The on-screen keyboard moves the visual viewport only: the window raises neither event for it.
  const visual = window.visualViewport;
  const stop = (): void => {
    followed.delete(dialog);
    window.removeEventListener("scroll", onMove, true);
    window.removeEventListener("resize", onMove);
    visual?.removeEventListener("resize", onMove);
    visual?.removeEventListener("scroll", onMove);
    dialog.removeEventListener("close", stop);
  };
  const update = (): void => {
    queued = false;
    if (!isOpen()) {
      stop();
      return;
    }
    const before = dialog.style.getPropertyValue("--db-modal-inset");
    placeModal(dialog);
    // Cut to what is above a keyboard: the box being typed in is brought back into the dialog's view.
    if (dialog.style.getPropertyValue("--db-modal-inset") !== before && aboveKeyboard(dialog)) {
      const active = (dialog.getRootNode() as Partial<DocumentOrShadowRoot>).activeElement as
        Partial<HTMLElement> | null | undefined;
      if (active && dialog.contains(active as Node)) {
        active.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }
    }
  };
  function onMove(): void {
    if (queued) {
      return;
    }
    queued = true;
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(update);
    } else {
      update();
    }
  }
  // Capture: a scroll does not bubble, and the builder may sit in a scroller that is not the window.
  window.addEventListener("scroll", onMove, { capture: true, passive: true });
  window.addEventListener("resize", onMove);
  visual?.addEventListener("resize", onMove);
  visual?.addEventListener("scroll", onMove);
  dialog.addEventListener("close", stop);
}

/** The dialogs {@link showBuilderModal} opened and that may still be up; dropped as they close or leave the page. */
const shown = new Set<HTMLDialogElement>();

/**
 * Whether a builder modal is up and drawn (a prompt, an editor, the palette, a Move to… dialog).
 * Work that waited for its code asks this before it opens a dialog of its own, so it does not
 * open over a question that is still to be answered. A dialog that is not drawn (its panel is on
 * another workspace) is not counted: nothing on screen is waiting on it.
 */
export function builderModalUp(): boolean {
  let up = false;
  for (const dialog of shown) {
    if (!dialog.isConnected || !dialog.hasAttribute("open")) {
      shown.delete(dialog);
    } else if (isRendered(dialog)) {
      up = true;
    }
  }
  return up;
}

/**
 * `dialog.showModal()` for a builder dialog: modal and in the top layer as ever, over the
 * builder's box. Returns whether this call opened the dialog; `false` when it was open already,
 * and then nothing is done.
 *
 * Where there is no `showModal` (the test DOM, jsdom, has none) or it throws (a dialog the browser
 * will not make modal, such as one not in the document), the `open` attribute stands in: the
 * dialog shows, in its place rather than over the page, and is answered the same way. It never
 * throws, so a caller keeps only its own focus rule and cancel handling.
 */
export function showBuilderModal(dialog: HTMLDialogElement): boolean {
  if (dialog.open) {
    return false;
  }
  shown.add(dialog);
  if (typeof dialog.showModal === "function") {
    try {
      dialog.showModal();
      followModalBox(dialog);
      return true;
    } catch {
      // Not made modal: shown in place below.
    }
  }
  dialog.setAttribute("open", "");
  return true;
}

/**
 * Raises the prompt a fresh paint drew under `root` (`dialog[data-prompt]`, the unsaved-edits
 * question and its like), focus on the answer it offers first. The dialog this call opened;
 * `undefined` when nothing is asked, or the prompt was up already.
 */
export function raisePrompt(root: ParentNode): HTMLDialogElement | undefined {
  const dialog = root.querySelector<HTMLDialogElement>("dialog[data-prompt]");
  if (!dialog || !showBuilderModal(dialog)) {
    return undefined;
  }
  dialog.querySelector<HTMLElement>("[autofocus]:not([disabled])")?.focus();
  return dialog;
}
