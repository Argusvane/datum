import {
  addressKey,
  type TextAddress,
  type TranslationEntry,
  type TranslationPrefix
} from "../core/localization/translations.js";

/** How many pruned subtrees a mode holds against an Undo (see {@link PrunedTranslations}). */
export const PRUNED_KEPT = 200;

/** One translation entry pruned from the map: the language it was in, where it lived, the entry as it was. */
export interface PrunedTranslation {
  locale: string;
  address: TextAddress;
  entry: TranslationEntry;
}

/** Whether `address` is the prefix itself or below it. */
export function underPrefix(address: TextAddress, prefix: TranslationPrefix): boolean {
  const path = prefix.path ?? [];
  return (
    address.kind === prefix.kind &&
    address.owner === prefix.owner &&
    path.every((segment, at) => address.path[at] === segment)
  );
}

/**
 * Translations pruned with what the author removed, by the prefix they lived under, kept against
 * an Undo. Only holding, taking and letting go are here: how what is taken is written back is
 * each mode's own.
 *
 * An Undo that never comes must not grow the session without end, so past the cap the oldest
 * prefix is let go. Holding a prefix already held makes it the newest: the newest prune is the
 * one an Undo reaches next, so it is the last to go.
 */
export class PrunedTranslations {
  private readonly held = new Map<string, PrunedTranslation[]>();
  private readonly cap: number;

  /** `cap` is how many prefixes are held at most. */
  public constructor(cap: number) {
    this.cap = cap;
  }

  /** Holds `items` under `prefix` (in place of what it held), as the newest; past the cap the oldest prefix is let go. */
  public hold(prefix: TranslationPrefix, items: PrunedTranslation[]): void {
    const key = addressKey(prefix);
    this.held.delete(key);
    this.held.set(key, items);
    if (this.held.size > this.cap) {
      this.held.delete(this.held.keys().next().value as string);
    }
  }

  /** What is held under exactly `prefix`, no longer held. */
  public take(prefix: TranslationPrefix): PrunedTranslation[] {
    const key = addressKey(prefix);
    const items = this.held.get(key) ?? [];
    this.held.delete(key);
    return items;
  }

  /**
   * The held entries `returning` picks, oldest prefix first, no longer held; a prefix left with
   * none is let go, the others keep their place.
   */
  public takeWhere(returning: (item: PrunedTranslation) => boolean): PrunedTranslation[] {
    const taken: PrunedTranslation[] = [];
    for (const [key, items] of [...this.held]) {
      const back = items.filter(returning);
      if (back.length === 0) {
        continue;
      }
      taken.push(...back);
      const rest = items.filter((item) => !back.includes(item));
      if (rest.length === 0) {
        this.held.delete(key);
      } else {
        this.held.set(key, rest);
      }
    }
    return taken;
  }

  /** Lets go of every prefix that holds an entry `under` picks. */
  public forget(under: (item: PrunedTranslation) => boolean): void {
    for (const [key, items] of [...this.held]) {
      if (items.some(under)) {
        this.held.delete(key);
      }
    }
  }

  /** Lets go of everything held. */
  public clear(): void {
    this.held.clear();
  }

  /** How many prefixes are held. */
  public get size(): number {
    return this.held.size;
  }
}
