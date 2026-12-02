import { kernelStructureIsTabId } from "../../core/expressions/definition-structure.js";
import type { ComponentNode } from "../../core/schema/types.js";

// The tabs a container declares, apart from the other configured slots (tab-slots.ts): the
// form's own drawing reads tabs and nothing else, and the other readers bring in the PDF
// layout schema, which a page that only draws a form does not load.

export const TABS_COMPONENT_TYPE = "tabs";

/**
 * A tab's declared id and caption. Authored as `configuration.tabs`; a tab's id is also the
 * child slot its content lives in, which is what makes reordering or renaming a tab a
 * configuration edit rather than a tree surgery.
 */
export interface TabDescriptor {
  id: string;
  /** In the form's default language; translated at `components › <container id> › tabs › <tab id> › label`. */
  label: string | undefined;
}

/**
 * The tabs a `tabs` container declares, in authored order. A tab whose id the structure check
 * refuses (`kernelStructureIsTabId`: not an id, or a name every object has such as `toString`)
 * is left out, and so is a second tab with an id already read: every reader keys the slots by
 * these ids, and a name a plain object answers would find the prototype's member in place of a
 * slot. The tab's content stays in the tree, where the builder still lists its slot.
 */
export function readTabDescriptors(node: ComponentNode): TabDescriptor[] {
  const configuration = node.configuration;
  const raw =
    configuration && typeof configuration === "object" && !Array.isArray(configuration)
      ? (configuration as Record<string, unknown>).tabs
      : undefined;
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: TabDescriptor[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const id = (entry as { id?: unknown }).id;
    if (typeof id !== "string" || !kernelStructureIsTabId(id) || out.some((tab) => tab.id === id)) {
      continue;
    }
    const label = (entry as { label?: unknown }).label;
    out.push({ id, label: typeof label === "string" ? label : undefined });
  }
  return out;
}
