/** What the PDF layout's drawing reads of a layout node: its configuration, tolerantly, and the row it is drawn in. */
import { readFileUploadConfiguration } from "../../core/schema/file-upload.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { PdfBlock } from "./pdf-document.js";
import { asRecord, isRecord } from "../../core/util/values.js";

/** The scope a repeating region gives the nodes inside it. */
export interface RowScope {
  collectionPath: string;
  /** The row's position among the rows drawn, from 0: what `rowIndex()` and the field names count. */
  rowIndex: number;
  /** The entry's own index, `i` in `collectionPath[i]`: what its per-entry state is keyed by. */
  entryIndex: number;
  rowCount: number;
  rowValues: Record<string, unknown>;
  ancestorValues: Record<string, unknown>;
}

export function readConfig(node: ComponentNode): Record<string, unknown> {
  return asRecord(node.configuration);
}

/** A text a layout authors: a string in the form's default language. */
export function readText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function readNumber(value: unknown, fallback: number, min = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min ? value : fallback;
}

/**
 * The storage a component keeps its uploads in: a file field's `configuration.storage`, and the
 * same read for any other component (a plugin's type that attaches files), so a component that
 * names none keeps them inline (`base64`), as a file field does. The collector attaches only an
 * envelope of that storage: a host storage's reference never reaches the resolver through a
 * component that did not name it.
 */
export function fileStorageOf(node: ComponentNode | undefined): string {
  return readFileUploadConfiguration(node?.configuration).storage;
}

/** A hex colour (`#rgb` to `#rrggbbaa`), else `undefined`: the one colour the PDF reads, and the canvas draws. */
export function readColor(value: unknown): string | undefined {
  return typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value) ? value : undefined;
}

/** Puts a node's own `style.spacingBefore` and `style.spacingAfter` on its block's style, where it sets them. */
export function readSpacing(setting: unknown, style: NonNullable<PdfBlock["style"]>): void {
  if (!isRecord(setting)) {
    return;
  }
  const before = readNumber(setting.spacingBefore, -1);
  const after = readNumber(setting.spacingAfter, -1);
  if (before >= 0) {
    style.spacingBefore = before;
  }
  if (after >= 0) {
    style.spacingAfter = after;
  }
}
