/**
 * How the shell fits its space: the narrow and phone tiers from its width and the pointer, the
 * width handed to its parts, the contained layout, full window and the page's scroll it holds,
 * and the light or dark scheme. Functions over the builder element.
 */
import { watchBarFold } from "./bar-fold.js";
import { setRootStyles } from "../../../render/web-component/root-styles.js";
import { writeSchemeMemory, type BuilderScheme } from "./panel-memory.js";
import { fullWindowGlyph } from "./glyphs-and-keys.js";
import type { ShellInternals } from "./shell-internals.js";
import { drawnParts } from "./shell-dom.js";
import { syncFileActions } from "./file-actions.js";
import { setPhone, syncPhone } from "./phone-tier.js";
import { setPanel, foldInspector, inspectorDialogUp, panelDialogUp } from "./strip-panel-state.js";
import { syncCovered } from "./workspace-surfaces.js";

/**
 * Under this wrap width (px) the side column and the inspector become drawers over the canvas;
 * a wrap with no layout yet (jsdom, a detached element) is never narrow.
 */
export const NARROW_MAX = 900;

/**
 * Under this wrap width (px) the shell is a phone: one top row, a bottom bar, every
 * drawer a bottom sheet and a menu drawer for the rest. Inside Narrow, so its rules hold too.
 */
export const PHONE_MAX = 768;

/**
 * A phone turned on its side is wider than {@link PHONE_MAX} but still a phone: a viewport
 * shorter than this (px) with a coarse pointer keeps the phone layout.
 */
export const PHONE_SHORT_MAX = 500;

/**
 * Under this shell width, or height, the inspector's sheet opens tall:
 * 70% of a 568 px screen leaves the body a sliver. The author's own tap on the handle wins.
 */
export const PHONE_SMALL_WIDTH = 360;

export const PHONE_SMALL_HEIGHT = 600;

export function schemeToggleOffered(shell: ShellInternals): boolean {
  return !shell.hasAttribute("no-scheme-toggle");
}

/** The tokens, the menus' switches and the event, after `scheme` or `no-scheme-toggle` changes. */
export function syncScheme(shell: ShellInternals): void {
  if (!drawnParts(shell).wrapEl) {
    return;
  }
  shell.applyTheme();
  syncFileActions(shell);
  if (shell.menuOpen) {
    shell.renderMenu();
  }
  const scheme = shell.scheme;
  if (shell.schemeAnnounced !== undefined && shell.schemeAnnounced !== scheme) {
    shell.schemeAnnounced = scheme;
    shell.dispatchEvent(
      new CustomEvent<{ scheme: BuilderScheme }>("builder-scheme-change", {
        detail: { scheme },
        bubbles: true,
        composed: true
      })
    );
  }
}

/** Dark mode from a menu: the other scheme, remembered for this origin. */
export function toggleScheme(shell: ShellInternals): void {
  const next: BuilderScheme = shell.scheme === "dark" ? "light" : "dark";
  writeSchemeMemory(next);
  shell.rememberedScheme = next;
  shell.scheme = next;
}

/** The bar's button, the window's scroll and the event, after `full-window` changes. */
export function syncFullWindow(shell: ShellInternals): void {
  const on = shell.fullWindow;
  const button = shell.rootNode.querySelector<HTMLButtonElement>("[data-full-window]");
  if (button) {
    button.hidden = shell.hasAttribute("no-full-window") && !on;
    button.setAttribute("aria-pressed", String(on));
    const label = shell.words.text(on ? "shell.bar.leaveFullWindow" : "shell.bar.fullWindow");
    button.setAttribute("aria-label", label);
    button.dataset.tip = label;
    button.innerHTML = fullWindowGlyph(on);
  }
  syncDocumentLock(shell);
  if (on !== (shell.fullWindowAnnounced ?? false)) {
    shell.dispatchEvent(
      new CustomEvent<{ fullWindow: boolean }>("builder-full-window-change", {
        detail: { fullWindow: on },
        bubbles: true,
        composed: true
      })
    );
  }
  shell.fullWindowAnnounced = on;
}

/**
 * The page under the builder must not scroll behind it: in full window (a wheel at the end of
 * a panel's scroll), and under a phone's sheet in the contained layout (a swipe that misses
 * the sheet), where the page is a host's and scrolls. The page layout is
 * the page, so it never scrolls under its own sheet.
 *
 * The lock is the page's, shared by every builder on it: the first to take it saves the page's
 * own `overflow`, and only the last to let go puts it back, so two builders going full window
 * and leaving in any order end with the page as it was.
 */
export function syncDocumentLock(shell: ShellInternals): void {
  const want =
    shell.isConnected && (shell.fullWindow || (isContained(shell) && shell.phone && shell.sheetKind !== undefined));
  const locked = shell.lockedDocument;
  if (locked !== undefined && (!want || locked !== shell.ownerDocument)) {
    releaseDocumentLock(locked, shell);
    shell.lockedDocument = undefined;
  }
  if (want && shell.lockedDocument === undefined) {
    takeDocumentLock(shell.ownerDocument, shell);
    shell.lockedDocument = shell.ownerDocument;
  }
}

/** Per document: the builders holding its scroll locked, and its own `overflow` from before the first. */
const documentLocks = new WeakMap<Document, { holders: Set<object>; overflow: string }>();

function takeDocumentLock(doc: Document, holder: object): void {
  const lock = documentLocks.get(doc);
  if (lock) {
    lock.holders.add(holder);
    return;
  }
  documentLocks.set(doc, { holders: new Set([holder]), overflow: doc.documentElement.style.overflow });
  doc.documentElement.style.overflow = "hidden";
}

function releaseDocumentLock(doc: Document, holder: object): void {
  const lock = documentLocks.get(doc);
  if (!lock?.holders.delete(holder) || lock.holders.size > 0) {
    return;
  }
  documentLocks.delete(doc);
  doc.documentElement.style.overflow = lock.overflow;
}

/** Follows the wrap's width: a ResizeObserver where there is one, the window's resize otherwise (and in jsdom). */
export function watchWidth(shell: ShellInternals): void {
  shell.widthObserver?.disconnect();
  if (typeof ResizeObserver === "function") {
    shell.widthObserver = new ResizeObserver(() => {
      syncNarrow(shell);
    });
    shell.widthObserver.observe(shell.wrapEl);
  }
  window.addEventListener("resize", shell.onWindowResize);
  syncNarrow(shell);
  watchBarFold(shell);
}

/** Reads the wrap's width and moves between the wide and the narrow layout when it crosses the line. */
export function syncNarrow(shell: ShellInternals): void {
  const box = shell.wrapEl.getBoundingClientRect();
  const width = box.width;
  // A phone on its side is wider than a phone but no taller than one: a short coarse-pointer viewport stays a phone.
  const phone = width > 0 && (width < PHONE_MAX || shortCoarseViewport());
  const narrow = width > 0 && (width < NARROW_MAX || phone);
  const medium = !phone && width >= NARROW_MAX && width < 1280;
  const small = phone && (width < PHONE_SMALL_WIDTH || (box.height > 0 && box.height < PHONE_SMALL_HEIGHT));
  if (medium !== shell.medium) {
    shell.medium = medium;
    shell.yieldedProps = false;
  }
  if (narrow !== shell.narrow) {
    applyNarrow(shell, narrow);
  }
  // A touch screen has no keyboard to hint at: CSS reads data-pointer, and the token carries it into the panels' shadow roots.
  setPointer(shell, typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches);
  // Inside narrow: the drawers are already put away when a phone comes up.
  setPhone(shell, phone);
  syncCovered(shell);
  if (small !== shell.smallPhone) {
    shell.smallPhone = small;
    // The inspector's sheet is tall by default here: redraw the sheet that is up.
    syncPhone(shell);
  }
  // The shell's box, not the window, sizes what the popovers may take.
  if (width > 0) {
    shell.shellWidth = width;
    applyShellWidth(shell);
  }
  // A tight bar drops the document face's chips.
  shell.wrapEl.toggleAttribute("data-bar-tight", width > 0 && width < 1100);
}

/** Sets `data-pointer` on the shell and `--db-hint-display`, which the panels' hint rules read. */
export function setPointer(shell: ShellInternals, coarse: boolean): void {
  shell.coarsePointer = coarse;
  shell.wrapEl.setAttribute("data-pointer", coarse ? "coarse" : "fine");
  if (coarse) {
    shell.wrapEl.style.setProperty("--db-hint-display", "none");
  } else {
    shell.wrapEl.style.removeProperty("--db-hint-display");
  }
}

/** Whether the window is short and touched, the way a phone held sideways is (a desktop window never is). */
export function shortCoarseViewport(): boolean {
  if (typeof window.matchMedia !== "function" || !(window.innerHeight > 0) || window.innerHeight >= PHONE_SHORT_MAX) {
    return false;
  }
  return window.matchMedia("(pointer: coarse)").matches;
}

export function applyNarrow(shell: ShellInternals, narrow: boolean): void {
  if (narrow) {
    // Going narrow: keep what the author had, then put both drawers away for the canvas (one whose dialog is up stays).
    shell.wideState = { panel: shell.activePanel, propsCollapsed: shell.propertiesEl.collapsed };
    shell.narrow = true;
    shell.wrapEl.toggleAttribute("data-narrow", true);
    if (!panelDialogUp(shell)) {
      setPanel(shell, undefined);
    }
    if (!inspectorDialogUp(shell)) {
      foldInspector(shell, true);
    }
  } else {
    shell.narrow = false;
    shell.wrapEl.toggleAttribute("data-narrow", false);
    const wide = shell.wideState;
    shell.wideState = undefined;
    if (wide) {
      // The fold first: setPanel writes the record, and must see the inspector as it will be.
      const inspectorStays = inspectorDialogUp(shell);
      if (!inspectorStays) {
        foldInspector(shell, wide.propsCollapsed);
      }
      // At a medium width a side panel opening would fold the inspector.
      if (!panelDialogUp(shell) && !(shell.medium && inspectorStays)) {
        setPanel(shell, wide.panel);
      }
    }
  }
}

/** The shell's width on every overlay a mode put in the shadow root (they sit outside .wrap). */
export function applyShellWidth(shell: ShellInternals): void {
  if (shell.shellWidth <= 0) {
    return;
  }
  const value = `${shell.shellWidth}px`;
  shell.wrapEl.style.setProperty("--db-shell-w", value);
  // Every overlay in the root, a mode's that is not on the page included (a PDF preview dialog
  // put up from the Form workspace); one added later inherits it from a `:host` rule
  // in the shadow root, never an inline style on the host (a framework may own the host's style).
  setRootStyles(shell.rootNode, "shell-width", `:host { --db-shell-w: ${value}; }`, { varying: true });
  const overlays = new Set<HTMLElement>(shell.activeMode.overlays ?? []);
  for (const child of shell.rootNode.children) {
    if (child instanceof HTMLDialogElement) {
      overlays.add(child);
    }
  }
  for (const overlay of overlays) {
    overlay.style.setProperty("--db-shell-w", value);
  }
}

export function isContained(shell: ShellInternals): boolean {
  return shell.layout === "contained";
}

/** Mirrors {@link layout} onto the wrap, which the stylesheet keys its contained rules on. */
export function applyLayout(shell: ShellInternals): void {
  if (isContained(shell)) {
    shell.wrapEl.dataset.layout = "contained";
  } else {
    delete shell.wrapEl.dataset.layout;
  }
}
