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
export const PDF_TEMPLATE_TEXT_KEYS: Readonly<Record<string, string>> = { "pdf-text": "text", "pdf-signature": "label" };

/** The configuration key holding an expression tree that reads the form, per generated-layout node type. */
export const PDF_EXPRESSION_KEYS: Readonly<Record<string, string>> = { "pdf-text": "expression" };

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
    const site = (path: readonly PathSegment[], extra: Partial<ReferenceSite> = {}): ReferenceSite => ({ document: "pdf", path, layout: layoutSite, ...extra });
    if (layout.when !== undefined) {
      out.push({ kind: "pdf-when", site: site([...base, "when"], { property: "when" }), target: { type: "formula", source: layout.when } });
    }
    if (isRecord(layout.accessibility) && typeof layout.accessibility.lang === "string") {
      out.push({ kind: "pdf-layout-lang", site: site([...base, "accessibility", "lang"], { property: "accessibility.lang" }), target: { type: "locale", code: layout.accessibility.lang } });
    }
    if (layout.kind === "generated") {
      if (isRecord(layout.root)) {
        generatedNode(layout.root, [...base, "root"], site, out);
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
        const name = list === "fields" ? (typeof binding.pdfField === "string" ? binding.pdfField : undefined) : typeof binding.label === "string" ? binding.label : typeof binding.id === "string" ? binding.id : undefined;
        const path = [...base, list, at, "source"];
        const extra = { binding: { list, index: at, name } };
        const source = binding.source;
        switch (source.kind) {
          case "component":
            if (typeof source.componentId === "string") {
              out.push({ kind: "pdf-source-component", site: site([...path, "componentId"], { ...extra, property: "source.componentId" }), target: { type: "component", id: source.componentId } });
            }
            break;
          case "path":
            if (typeof source.path === "string") {
              out.push({ kind: "pdf-source-path", site: site([...path, "path"], { ...extra, property: "source.path" }), target: { type: "value-path", path: source.path } });
            }
            break;
          case "template":
            out.push({ kind: "pdf-source-template", site: site([...path, "text"], { ...extra, property: "source.text" }), target: { type: "template", text: source.text } });
            break;
          case "expression":
            out.push({ kind: "pdf-source-expression", site: site([...path, "expression"], { ...extra, property: "source.expression" }), target: { type: "formula", source: source.expression } });
            break;
          default:
            break;
        }
      });
    }
  });
  return out;
}

/** The references of one node of a generated layout (`path` leads to it), and of what it holds. */
function generatedNode(node: Record<string, unknown>, path: readonly PathSegment[], site: (path: readonly PathSegment[], extra?: Partial<ReferenceSite>) => ReferenceSite, out: Reference[]): void {
  const type = typeof node.type === "string" ? node.type : "";
  const configuration = isRecord(node.configuration) ? node.configuration : undefined;
  const own = (key: string): ReferenceSite => site([...path, "configuration", key], { nodeId: typeof node.id === "string" ? node.id : "", nodeType: type, property: key });
  if (configuration) {
    const bindingKey = Object.prototype.hasOwnProperty.call(PDF_BINDING_KEYS, type) ? PDF_BINDING_KEYS[type] : undefined;
    const bound = bindingKey === undefined ? undefined : configuration[bindingKey];
    if (bindingKey !== undefined && typeof bound === "string") {
      out.push({ kind: "pdf-binding", site: own(bindingKey), target: bindingKey === "componentId" ? { type: "component", id: bound } : { type: "value-path", path: bound } });
    }
    const textKey = Object.prototype.hasOwnProperty.call(PDF_TEMPLATE_TEXT_KEYS, type) ? PDF_TEMPLATE_TEXT_KEYS[type] : undefined;
    const text = textKey === undefined ? undefined : configuration[textKey];
    if (textKey !== undefined && (typeof text === "string" || isRecord(text))) {
      out.push({ kind: "pdf-text", site: own(textKey), target: { type: "template", text } });
    }
    const expressionKey = Object.prototype.hasOwnProperty.call(PDF_EXPRESSION_KEYS, type) ? PDF_EXPRESSION_KEYS[type] : undefined;
    if (expressionKey !== undefined && configuration[expressionKey] !== undefined) {
      out.push({ kind: "pdf-expression", site: own(expressionKey), target: { type: "expression", tree: configuration[expressionKey] } });
    }
  }
  if (isRecord(node.children)) {
    for (const [slot, group] of Object.entries(node.children)) {
      if (Array.isArray(group)) {
        group.forEach((child, index) => {
          if (isRecord(child)) {
            generatedNode(child, [...path, "children", slot, index], site, out);
          }
        });
      }
    }
  }
}
