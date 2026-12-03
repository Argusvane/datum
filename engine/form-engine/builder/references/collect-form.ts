/**
 * The references the form's own tree holds: every rule of every component (whatever its key), the
 * row fields a repeating section lists by id, and the `{{path}}` placeholders of the printed
 * form's header and footer. In tree order, the root first, a component's rules before its
 * children, the children slot by slot.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { isRecord } from "../../core/util/values.js";
import type { PathSegment, Reference } from "./reference-types.js";

/** The print header and footer slots, in the order the form's settings list them. */
export const PRINT_SLOTS: ReadonlyArray<{ band: "header" | "footer"; slot: "start" | "end" }> = [
  { band: "header", slot: "start" },
  { band: "header", slot: "end" },
  { band: "footer", slot: "start" },
  { band: "footer", slot: "end" }
];

/** The component at `path` (a reference's site in the form, or the path to a component) under `root`. */
export function formNodeAt(root: ComponentNode, path: readonly PathSegment[]): ComponentNode {
  let node = root;
  for (let at = 0; at + 2 < path.length && path[at] === "children"; at += 3) {
    node = node.children![path[at + 1] as string]![path[at + 2] as number]!;
  }
  return node;
}

/** Every reference of the form's tree under `root`, appended to `out`. */
export function collectFormReferences(root: ComponentNode, out: Reference[] = []): Reference[] {
  const print =
    isRecord(root.configuration) && isRecord(root.configuration.print) ? root.configuration.print : undefined;
  if (print) {
    for (const { band, slot } of PRINT_SLOTS) {
      const region = print[band];
      const text = isRecord(region) ? region[slot] : undefined;
      if (typeof text === "string") {
        out.push({
          kind: "print-slot",
          site: {
            document: "form",
            path: ["configuration", "print", band, slot],
            nodeId: root.id,
            property: `print.${band}.${slot}`
          },
          target: { type: "template", text }
        });
      }
    }
  }
  const visit = (node: ComponentNode, path: readonly PathSegment[]): void => {
    if (isRecord(node.rules)) {
      for (const [rule, source] of Object.entries(node.rules)) {
        out.push({
          kind: "rule",
          site: { document: "form", path: [...path, "rules", rule], nodeId: node.id, property: rule },
          target: { type: "formula", source }
        });
      }
    }
    const fields = node.collection?.itemFields;
    if (Array.isArray(fields)) {
      fields.forEach((id, index) => {
        if (typeof id === "string") {
          out.push({
            kind: "row-field",
            site: { document: "form", path: [...path, "collection", "itemFields", index], nodeId: node.id },
            target: { type: "component", id }
          });
        }
      });
    }
    for (const [slot, group] of Object.entries(node.children ?? {})) {
      if (Array.isArray(group)) {
        group.forEach((child, index) => visit(child, [...path, "children", slot, index]));
      }
    }
  };
  visit(root, []);
  return out;
}
