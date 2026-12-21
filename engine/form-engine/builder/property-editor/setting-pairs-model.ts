/**
 * Settings that go together and are short enough to share a row: Min length and Max length, Prefix
 * and Suffix, Keyboard and Spell check, and the like. Each keeps its own label, "?", help and
 * problem; the panel draws the two side by side when the row has room for two usable boxes, and one
 * under the other when it has not. This is data, by property path, so every place that draws a
 * section's rows (the inspector's tabs, a search's results, the Print workspace's card) pairs the
 * same two, and the inspector index names each one's partner.
 */
import type { InspectorField } from "./inspector-model.js";
import { longTextKind } from "./long-text-model.js";

/**
 * How wide a row must be for the pair to sit side by side, measured in the panel: `narrow` from
 * 15.5rem (a number or a short text, under a label of a word or two and its "?": "Maximum rows" and
 * its "?" take 118px), `wide` from 20rem (a select shows its choice whole only at about 150px,
 * "Decimal number" and "Browser default"; a label of three words, "Header band height", about 148px).
 */
export type SettingPairFit = "narrow" | "wide";

/** Two settings drawn side by side: `start` first, then `end`, as the type declares them. */
export interface SettingPair {
  start: string;
  end: string;
  fit: SettingPairFit;
}

/**
 * Every pair, by property path, on whichever type declares both. A pair is drawn only where its two
 * sit next to each other in one section, `start` first.
 */
export const SETTING_PAIRS: readonly SettingPair[] = [
  { start: "prefix", end: "suffix", fit: "narrow" },
  { start: "minLength", end: "maxLength", fit: "narrow" },
  { start: "min", end: "max", fit: "narrow" },
  { start: "inputmode", end: "spellcheck", fit: "wide" },
  { start: "minRows", end: "maxRows", fit: "narrow" },
  { start: "width", end: "height", fit: "narrow" },
  { start: "rows", end: "columns", fit: "narrow" },
  { start: "page.size", end: "page.orientation", fit: "narrow" },
  { start: "page.header.height", end: "page.footer.height", fit: "wide" },
  { start: "anchor.x", end: "anchor.y", fit: "narrow" },
  { start: "anchor.width", end: "anchor.height", fit: "narrow" },
  { start: "rect.x", end: "rect.y", fit: "narrow" },
  { start: "rect.width", end: "rect.height", fit: "narrow" }
];

/** What deciding a pair reads of a setting. */
export type PairedSetting = Pick<InspectorField, "propertyPath" | "control">;

/**
 * Whether a setting's box is short enough to share a row: a number, a select, or a one-line text a
 * person writes no sentence in. A text that grows with its sentences (`long-text-model.ts`) is not.
 */
export function isShortBox(setting: PairedSetting): boolean {
  return (
    setting.control === "number" ||
    setting.control === "select" ||
    (setting.control === "localized-text" && longTextKind(setting.propertyPath) === undefined)
  );
}

/** The pair whose first setting is at `path`, if one is. */
function pairStartedAt(path: string): SettingPair | undefined {
  return SETTING_PAIRS.find((pair) => pair.start === path);
}

/** A row's worth of what a section draws: one item, or two side by side with the pair they make. */
export type SettingRun<T> = { items: readonly [T] } | { items: readonly [T, T]; pair: SettingPair };

/**
 * `items` in order, each alone or beside the next: two are paired when the first starts a pair
 * ({@link SETTING_PAIRS}), the next is its end, and both boxes are short. `settingOf` says which
 * setting an item draws, and nothing for an item that is no setting or is drawn some other way.
 */
export function sideBySide<T>(
  items: readonly T[],
  settingOf: (item: T) => PairedSetting | undefined
): Array<SettingRun<T>> {
  const runs: Array<SettingRun<T>> = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    const next = items[index + 1];
    const first = settingOf(item);
    const second = next === undefined ? undefined : settingOf(next);
    const pair = first === undefined ? undefined : pairStartedAt(first.propertyPath);
    if (pair && second && pair.end === second.propertyPath && isShortBox(first!) && isShortBox(second)) {
      runs.push({ items: [item, next!], pair });
      index += 1;
    } else {
      runs.push({ items: [item] });
    }
  }
  return runs;
}

/** The pair two settings make, if `start` starts it and `end` ends it. */
export function pairOf(start: string, end: string): SettingPair | undefined {
  const pair = pairStartedAt(start);
  return pair?.end === end ? pair : undefined;
}
