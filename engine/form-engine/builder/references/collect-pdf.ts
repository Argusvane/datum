/**
 * The references the PDF layouts' block holds. Every layout may have a condition (`when`) and a
 * document language (`accessibility.lang`). A generated layout's tree binds to the form by node:
 * a field by component id, a repeat or a table by collection path, and a text block or a
 * signature caption writes `{{path}}` placeholders; a text block may compute its words from an
 * expression tree. A template layout's field mappings and drawn areas each take a source: a
 * component, a path, a template text or a formula. In document order: layout by layout, the
 * condition first, a generated tree node by node (a node before what it holds), a template's
 * fields before its areas.
 *
 * A layout's `kind` is kept on the site as stored: a generated tree is read for a layout whose
 * kind is `generated`, the mappings for any other.
 *
 * An open designer's tree holds the same references, committed and drafted, at the same places:
 * its followers walk it with {@link eachPdfTreeNode} and read each node's places from
 * {@link pdfNodeSites} and {@link pdfSourceSite}.
 */
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import { isRecord } from "../../core/util/values.js";
import type { PathSegment, Reference, ReferenceSite } from "./reference-types.js";

/** The configuration key a generated layout's node binds to the form by, per node type. */
export const PDF_BINDING_KEYS: Readonly<Record<string, "componentId" | "collectionPath">> = {
  "pdf-field": "componentId",
  "pdf-repeat": "collectionPath",
  "pdf-table": "collectionPath"
};

/** The configuration key whose text takes `{{path}}` placeholders, per generated-layout node type. */
export const PDF_TEMPLATE_TEXT_KEYS: Readonly<Record<string, string>> = {
  "pdf-text": "text",
  "pdf-signature": "label"
};

/** The configuration key holding an expression tree that reads the form, per generated-layout node type. */
export const PDF_EXPRESSION_KEYS: Readonly<Record<string, string>> = { "pdf-text": "expression" };

/** The place a template mapping's or area's source keeps its reference, per source kind: the kind of reference, and the source's key it is kept under. */
const PDF_SOURCE_SITES: Readonly<
  Record<
    string,
    { kind: "pdf-source-component" | "pdf-source-path" | "pdf-source-template" | "pdf-source-expression"; key: string }
  >
> = {
  component: { kind: "pdf-source-component", key: "componentId" },
  path: { kind: "pdf-source-path", key: "path" },
  template: { kind: "pdf-source-template", key: "text" },
  expression: { kind: "pdf-source-expression", key: "expression" }
};

/** Where a source of `kind` (`component`, `path`, `template`, `expression`) keeps its reference; none for another kind. An open template designer reads its drafts at the same place. */
export function pdfSourceSite(kind: unknown): (typeof PDF_SOURCE_SITES)[string] | undefined {
  return typeof kind === "string" && Object.prototype.hasOwnProperty.call(PDF_SOURCE_SITES, kind)
    ? PDF_SOURCE_SITES[kind]
    : undefined;
}

function sourceTarget(kind: (typeof PDF_SOURCE_SITES)[string]["kind"], value: unknown): Reference["target"] {
  if (kind === "pdf-source-component") {
    return { type: "component", id: value as string };
  }
  if (kind === "pdf-source-path") {
    return { type: "value-path", path: value as string };
  }
  if (kind === "pdf-source-template") {
    return { type: "template", text: value };
  }
  return { type: "formula", source: value };
}

/** Every reference of the layouts' block, appended to `out`. */
export function collectPdfReferences(configuration: PdfConfiguration | undefined, out: Reference[] = []): Reference[] {
  const declared = isRecord(configuration) ? (configuration.layouts as unknown) : undefined;
  if (!Array.isArray(declared)) {
    return out;
  }
  declared.forEach((layout: unknown, index) => {
    if (!isRecord(layout)) {
      return;
    }
    const layoutSite = { id: typeof layout.id === "string" ? layout.id : "", index, kind: layout.kind };
    const base: PathSegment[] = ["layouts", index];
    const site = (path: readonly PathSegment[], extra: Partial<ReferenceSite> = {}): ReferenceSite => ({
      document: "pdf",
      path,
      layout: layoutSite,
      ...extra
    });
    if (layout.when !== undefined) {
      out.push({
        kind: "pdf-when",
        site: site([...base, "when"], { property: "when" }),
        target: { type: "formula", source: layout.when }
      });
    }
    if (isRecord(layout.accessibility) && typeof layout.accessibility.lang === "string") {
      out.push({
        kind: "pdf-layout-lang",
        site: site([...base, "accessibility", "lang"], { property: "accessibility.lang" }),
        target: { type: "locale", code: layout.accessibility.lang }
      });
    }
    if (layout.kind === "generated") {
      if (isRecord(layout.root)) {
        eachPdfTreeNode(layout.root, [...base, "root"], (node, path) => generatedNode(node, path, site, out));
      }
      return;
    }
    for (const list of ["fields", "areas"] as const) {
      const bindings = layout[list];
      if (!Array.isArray(bindings)) {
        continue;
      }
      bindings.forEach((binding: unknown, at) => {
        if (!isRecord(binding) || !isRecord(binding.source)) {
          return;
        }
        let name: string | undefined;
        if (list === "fields") {
          if (typeof binding.pdfField === "string") {
            name = binding.pdfField;
          }
        } else if (typeof binding.label === "string") {
          name = binding.label;
        } else if (typeof binding.id === "string") {
          name = binding.id;
        }
        const path = [...base, list, at, "source"];
        const extra = { binding: { list, index: at, name } };
        const source = binding.source;
        const place = pdfSourceSite(source.kind);
        const value = place === undefined ? undefined : source[place.key];
        // A component or a path source names something only as a string; a template's text and a formula as they are.
        if (
          place !== undefined &&
          (typeof value === "string" || (place.kind !== "pdf-source-component" && place.kind !== "pdf-source-path"))
        ) {
          out.push({
            kind: place.kind,
            site: site([...path, place.key], { ...extra, property: `source.${place.key}` }),
            target: sourceTarget(place.kind, value)
          });
        }
      });
    }
  });
  return out;
}

/** A place a node of a generated layout's tree binds the form at: the kind of reference it holds there, and the configuration key it keeps it under. */
export interface PdfNodeSite {
  kind: "pdf-binding" | "pdf-text" | "pdf-expression";
  key: string;
}

const NODE_SITE_KEYS = [
  ["pdf-binding", PDF_BINDING_KEYS],
  ["pdf-text", PDF_TEMPLATE_TEXT_KEYS],
  ["pdf-expression", PDF_EXPRESSION_KEYS]
] as const;

/**
 * The places a node of `type` binds the form at, in the order the index reads them: its binding,
 * its text, its expression. Whether a node holds a reference there is the value's to say; an open
 * designer's tree reads its drafts at the same places.
 */
export function pdfNodeSites(type: unknown): PdfNodeSite[] {
  const sites: PdfNodeSite[] = [];
  for (const [kind, keys] of NODE_SITE_KEYS) {
    if (typeof type === "string" && Object.prototype.hasOwnProperty.call(keys, type)) {
      sites.push({ kind, key: keys[type]! });
    }
  }
  return sites;
}

/**
 * `visit` on each node of a layout's tree from `node` down (`path` leads to it): a node before
 * what it holds, slot by slot. A stored generated layout's tree and an open designer's are walked
 * alike.
 */
export function eachPdfTreeNode(
  node: Record<string, unknown>,
  path: readonly PathSegment[],
  visit: (node: Record<string, unknown>, path: readonly PathSegment[]) => void
): void {
  visit(node, path);
  if (isRecord(node.children)) {
    for (const [slot, group] of Object.entries(node.children)) {
      if (Array.isArray(group)) {
        group.forEach((child, index) => {
          if (isRecord(child)) {
            eachPdfTreeNode(child, [...path, "children", slot, index], visit);
          }
        });
      }
    }
  }
}

/** The references of one node of a generated layout (`path` leads to it). */
function generatedNode(
  node: Record<string, unknown>,
  path: readonly PathSegment[],
  site: (path: readonly PathSegment[], extra?: Partial<ReferenceSite>) => ReferenceSite,
  out: Reference[]
): void {
  const type = typeof node.type === "string" ? node.type : "";
  const configuration = isRecord(node.configuration) ? node.configuration : undefined;
  if (!configuration) {
    return;
  }
  for (const { kind, key } of pdfNodeSites(type)) {
    const value = configuration[key];
    const own = (): ReferenceSite =>
      site([...path, "configuration", key], {
        nodeId: typeof node.id === "string" ? node.id : "",
        nodeType: type,
        property: key
      });
    if (kind === "pdf-binding" && typeof value === "string") {
      out.push({
        kind,
        site: own(),
        target: key === "componentId" ? { type: "component", id: value } : { type: "value-path", path: value }
      });
    } else if (kind === "pdf-text" && (typeof value === "string" || isRecord(value))) {
      out.push({ kind, site: own(), target: { type: "template", text: value } });
    } else if (kind === "pdf-expression" && value !== undefined) {
      out.push({ kind, site: own(), target: { type: "expression", tree: value } });
    }
  }
}

/**
 * The collection path of the innermost repeat or table (`pdf-repeat`, `pdf-table`) on the way from
 * `root` along `path`: the rows a text there reads with `{{$row.<key>}}`. `undefined` outside
 * any. `root` is a configuration or a layout's tree, as `path` starts from it.
 */
export function pdfRowCollectionAt(root: unknown, path: readonly PathSegment[]): string | undefined {
  let collection: string | undefined;
  let cursor: unknown = root;
  const look = (value: unknown): void => {
    if (
      isRecord(value) &&
      typeof value.type === "string" &&
      PDF_BINDING_KEYS[value.type] === "collectionPath" &&
      isRecord(value.configuration) &&
      typeof value.configuration.collectionPath === "string"
    ) {
      collection = value.configuration.collectionPath;
    }
  };
  look(cursor);
  for (const segment of path) {
    if (Array.isArray(cursor)) {
      cursor = cursor[segment as number];
    } else {
      cursor = isRecord(cursor) ? cursor[segment as string] : undefined;
    }
    look(cursor);
  }
  return collection;
}

/**
 * {@link pdfRowCollectionAt} for the node `nodeId` of the generated layout `layoutId` in
 * `configuration`, as a translation of the node's text names it; `undefined` when there is no such
 * node or it sits in no repeat.
 */
export function pdfRowCollectionOfNode(
  configuration: PdfConfiguration | undefined,
  layoutId: string,
  nodeId: string
): string | undefined {
  const layouts = isRecord(configuration) && Array.isArray(configuration.layouts) ? configuration.layouts : [];
  for (const layout of layouts as unknown[]) {
    if (!isRecord(layout) || layout.id !== layoutId || layout.kind !== "generated" || !isRecord(layout.root)) {
      continue;
    }
    let found: string | undefined;
    eachPdfTreeNode(layout.root, [], (node, path) => {
      if (found === undefined && node.id === nodeId) {
        found = pdfRowCollectionAt(layout.root, path) ?? "";
      }
    });
    if (found !== undefined) {
      return found === "" ? undefined : found;
    }
  }
  return undefined;
}
