import {
  ComponentTree,
  isRecord,
  type ComponentNode,
  type FormDefinition,
  type ResolvedDataSourceItem
} from "@argusvane/datum-engine";

import type { OptionSnapshot } from "../types.js";
import type { SubmissionPdfRenderInput } from "./pdf-renderer.js";

/** The longest list sent whole; of a longer one, only the options the choice's own answers name. */
const WHOLE_LIST_ITEMS = 500;
/** The most text the options of one print hold in all: every choice carries its own copy of its list. */
const SNAPSHOT_CHARS = 1024 * 1024;
/** What an item weighs beside its texts: its keys and punctuation. */
const ITEM_CHARS = 40;

/** The options of a source as the PDF program takes them, and where each value first stands. */
interface SourceList {
  items: ResolvedDataSourceItem[];
  positions: Map<string, number>;
}

/** An item as the PDF program takes it: text for value and label (the value when it has no label or a blank one); undefined when it is none. */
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
    label: typeof item.label === "string" && item.label.trim() !== "" ? item.label : value,
    ...(typeof item.description === "string" ? { description: item.description } : {})
  };
}

function sourceList(rows: readonly unknown[]): SourceList {
  const items = rows.map(printable).filter((item): item is ResolvedDataSourceItem => item !== undefined);
  const positions = new Map<string, number>();
  items.forEach((item, index) => {
    if (!positions.has(item.value)) {
      positions.set(item.value, index);
    }
  });
  return { items, positions };
}

const charsOf = (items: readonly ResolvedDataSourceItem[]): number =>
  items.reduce(
    (total, item) => total + ITEM_CHARS + item.value.length + item.label.length + (item.description?.length ?? 0),
    0
  );

/** The texts an answer can pick an option with: a scalar's, those of a list, the keys of a checkboxes object. */
function addTexts(answer: unknown, texts: Set<string>): void {
  if (Array.isArray(answer)) {
    answer.forEach((entry) => addTexts(entry, texts));
  } else if (isRecord(answer)) {
    Object.keys(answer).forEach((key) => texts.add(key));
  } else if (answer !== undefined && answer !== null) {
    texts.add(String(answer));
  }
}

/** The answers' texts by the key they are stored under: the last segment of the path, so `bags[0].size` is `size`. */
function textsByKey(values: Record<string, unknown>): Map<string, Set<string>> {
  const byKey = new Map<string, Set<string>>();
  for (const [path, answer] of Object.entries(values)) {
    const key = path.slice(path.lastIndexOf(".") + 1).split("[", 1)[0]!;
    const texts = byKey.get(key) ?? new Set<string>();
    addTexts(answer, texts);
    byKey.set(key, texts);
  }
  return byKey;
}

/** The options of `list` the choice's own answers name, in the list's order. */
function pickedOf(node: ComponentNode, list: SourceList, answers: Map<string, Set<string>>): ResolvedDataSourceItem[] {
  const at = new Set<number>();
  const dataKey = isRecord(node.configuration) ? node.configuration.dataKey : undefined;
  for (const key of [node.id, dataKey]) {
    for (const text of (typeof key === "string" && answers.get(key)) || []) {
      const position = list.positions.get(text);
      if (position !== undefined) {
        at.add(position);
      }
    }
  }
  return [...at].sort((a, b) => a - b).map((position) => list.items[position]!);
}

/**
 * The option snapshot a judgement was made with, keyed as the PDF program reads it: by component
 * id where the validation run's is by source id. A choice whose source the snapshot lacks, or
 * holds as something other than a list, is left out, and its answer prints as stored.
 *
 * A list of up to {@link WHOLE_LIST_ITEMS} is sent whole; of a longer one only the options the
 * choice's answers in `values` name, which also keeps them from the engine's own cut of a long
 * list. All of them together stay within {@link SNAPSHOT_CHARS}: the options the answers name go
 * first, then whole lists in tree order while there is room. `cut` counts the choices that got
 * less than that. `optionSnapshot` is undefined when no choice has options to send.
 */
export function pdfOptionSnapshot(
  definition: FormDefinition,
  snapshot: OptionSnapshot | undefined,
  values: Record<string, unknown>
): { optionSnapshot: SubmissionPdfRenderInput["optionSnapshot"]; cut: number } {
  const lists = new Map<string, SourceList>();
  for (const [sourceId, rows] of Object.entries(snapshot ?? {}) as Array<[string, unknown]>) {
    if (Array.isArray(rows)) {
      lists.set(sourceId, sourceList(rows));
    }
  }
  if (lists.size === 0) {
    return { optionSnapshot: undefined, cut: 0 };
  }
  const answers = textsByKey(values);
  const sent = new Map<string, ResolvedDataSourceItem[]>();
  const whole: Array<{ id: string; list: SourceList; picked: number }> = [];
  const cut = new Set<string>();
  let room = SNAPSHOT_CHARS;
  for (const node of new ComponentTree(definition.root).descendantsOf(definition.root.id)) {
    const data = isRecord(node.configuration) ? node.configuration.data : undefined;
    const list = isRecord(data) && typeof data.sourceId === "string" ? lists.get(data.sourceId) : undefined;
    if (list === undefined) {
      continue;
    }
    const picked = pickedOf(node, list, answers);
    const chars = charsOf(picked);
    if (chars > room) {
      cut.add(node.id);
      continue;
    }
    room -= chars;
    sent.set(node.id, picked);
    if (list.items.length <= WHOLE_LIST_ITEMS) {
      whole.push({ id: node.id, list, picked: chars });
    }
  }
  for (const { id, list, picked } of whole) {
    const more = charsOf(list.items) - picked;
    if (more > room) {
      cut.add(id);
      continue;
    }
    room -= more;
    sent.set(id, list.items);
  }
  return { optionSnapshot: sent.size > 0 ? Object.fromEntries(sent) : undefined, cut: cut.size };
}
