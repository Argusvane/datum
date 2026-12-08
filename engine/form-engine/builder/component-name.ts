import type { ComponentNode } from "../core/schema/types.js";
import { addressOf, resolveText, type TextAddress, type TextSources } from "../core/localization/translations.js";
import { asRecord } from "../core/util/values.js";

/** How {@link componentName} reads a component's name: which keys, in which language, worded through what. */
export interface ComponentNameOptions {
  /** The configuration keys read, in order; the first that names the component wins. */
  keys: readonly string[];
  /** The language to word the name in. Absent: the text as authored (the form's default language). */
  locale?: string | undefined;
  /** The form's translations and the host's catalog the name is worded through, when `locale` is given. */
  sources?: TextSources | undefined;
  /** Where a key's translations live. Absent: the component's own (`addressOf.component(node.id, key)`). */
  addressOf?: ((key: string) => TextAddress) | undefined;
}

/**
 * What the author calls a component: the first of `keys` in its configuration that names it,
 * `undefined` when none does. A key names it when its value is a string that is not blank after
 * trimming. Without `locale` that string is returned as authored; with one it is worded for
 * `locale` through `sources` (the form's translations, then the host's catalog), and a wording
 * that is blank passes on to the next key. The text comes back untrimmed; what stands in for a
 * missing name (the id, an empty string) is the caller's.
 *
 * A key's translations sit at the component's own address unless `addressOf` says otherwise:
 * the form root's `label` and `title` are the form's own texts, worded at `addressOf.form(key)`.
 */
export function componentName(
  node: Pick<ComponentNode, "id" | "configuration">,
  options: ComponentNameOptions
): string | undefined {
  const configuration = asRecord(node.configuration);
  for (const key of options.keys) {
    const value = configuration[key];
    if (typeof value !== "string" || value.trim() === "") {
      continue;
    }
    if (options.locale === undefined) {
      return value;
    }
    const address = options.addressOf ? options.addressOf(key) : addressOf.component(node.id, key);
    const text = resolveText(value, address, options.locale, options.sources ?? {});
    if (text.trim() !== "") {
      return text;
    }
  }
  return undefined;
}
