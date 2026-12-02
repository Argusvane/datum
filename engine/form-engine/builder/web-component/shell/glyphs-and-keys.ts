/**
 * The shell's own small drawings and the platform's key name: the glyph slot the shell repaints
 * when its icon set changes, the file menu's Save and the full-window button's glyphs, and
 * whether the command key is ⌘. Pure, so every part of the shell draws them the same.
 */
import { renderIcon, type IconSet } from "../../../render/icons/icon-set.js";
import type { DatumIconName } from "../../../render/icons/icon-names.js";

/** A glyph slot the shell repaints in place when its icon set changes. */
export function glyphSlot(icons: IconSet, name: DatumIconName): string {
  return `<span class="glyph" data-glyph="${name}">${renderIcon(icons, name)}</span>`;
}

/** Save's glyph in the file menu: a tray with an arrow into it. */
export function saveGlyph(): string {
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v12M7 10l5 5 5-5M4 17v3h16v-3"></path></svg>`;
}

export function isApplePlatform(): boolean {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  return /Mac|iPhone|iPad/.test(nav?.platform ?? nav?.userAgent ?? "");
}

/** The full-window button's glyph: arrows out to the corners, or back in while full window. */
export function fullWindowGlyph(on: boolean): string {
  const path = on ? "M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" : "M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7";
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}"></path></svg>`;
}
