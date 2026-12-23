import { ComponentTree, isRecord, type FormDefinition, type ResolvedDataSourceItem } from "@argusvane/datum-engine";

import type { OptionSnapshot } from "../types.js";
import type { SubmissionPdfRenderInput } from "./pdf-renderer.js";

/** An item as the PDF program takes it: text for value and label (the value when it has none); undefined when it is none. */
function printable(item: unknown): ResolvedDataSourceItem | undefined {
  if (!isRecord(item)) {
    return undefined;
  }
  // The kernel compares a number as its text, so a number prints its label too.
  const value = typeof item.value === "number" ? String(item.value) : item.value;
  if (typeof value !== "string") {
    return undefined;
  }
  return {
    value,
    label: typeof item.label === "string" ? item.label : value,
    ...(typeof item.description === "string" ? { description: item.description } : {})
  };
}

/**
 * The option snapshot a judgement was made with, keyed as the PDF program reads it: by component
 * id where the validation run's is by source id. A choice whose source the snapshot lacks, or
 * holds as something other than a list, is left out, and its answer prints as stored. Undefined
 * when no choice has options to send.
 */
export function pdfOptionSnapshot(
  definition: FormDefinition,
  snapshot: OptionSnapshot | undefined
): SubmissionPdfRenderInput["optionSnapshot"] {
  if (snapshot === undefined) {
    return undefined;
  }
  const lists = new Map<string, ResolvedDataSourceItem[]>();
  for (const [sourceId, items] of Object.entries(snapshot) as Array<[string, unknown]>) {
    if (Array.isArray(items)) {
      lists.set(
        sourceId,
        items.map(printable).filter((item): item is ResolvedDataSourceItem => item !== undefined)
      );
    }
  }
  const byComponent: Array<[string, ResolvedDataSourceItem[]]> = [];
  for (const node of new ComponentTree(definition.root).descendantsOf(definition.root.id)) {
    const data = isRecord(node.configuration) ? node.configuration.data : undefined;
    const list = isRecord(data) && typeof data.sourceId === "string" ? lists.get(data.sourceId) : undefined;
    if (list !== undefined) {
      byComponent.push([node.id, list]);
    }
  }
  return byComponent.length > 0 ? Object.fromEntries(byComponent) : undefined;
}
