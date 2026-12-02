/**
 * How the PDF layouts' references follow a component's rename and a move of the form's data. Each
 * kind is rewritten where the index found it: a layout's condition and a template's formula
 * sources over the parser's spans (`renameInRuleSource`), a field's component id exactly or as the
 * leading name of the path it is, a repeat's or a table's collection path and a template's path
 * source by the data's move when the rename carries one, else by the leading name, the
 * placeholders of a text by the same rule as a path, and a text block's expression tree by its
 * `path` nodes. A formula the parser rejects is left as written and reported.
 */
import { renameAnswerPath, renameFormulaPath, renameInRuleSource, renamePlaceholderPaths, unparsedFormulaNaming, type ValuePathMoves } from "../formula/rename.js";
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import { isRecord } from "../../core/util/values.js";
import { collectPdfReferences } from "./collect-pdf.js";
import { applyDocumentEdits, type DocumentEdit } from "./document-edits.js";
import type { Reference } from "./reference-types.js";

/** A formula in a layout the parser rejects while it spells the old id, left as written. */
export interface PdfRenameUnparsed {
  layoutId: string;
  /** `when`, `fields[i]` or `areas[i]`. */
  where: string;
  formula: string;
}

/**
 * An expression tree (a `pdf-text`'s `expression`, as the inspector writes it) with every `path`
 * node that names `from` renamed, as a formula's paths are; the tree itself when none is.
 * Strings inside a tree are literals, operators and function names, never paths.
 */
export function renameInExpressionTree(value: unknown, from: string, to: string): unknown {
  if (from === "" || from === to) {
    return value;
  }
  if (Array.isArray(value)) {
    const next = value.map((item) => renameInExpressionTree(item, from, to));
    return next.some((item, at) => item !== value[at]) ? next : value;
  }
  if (!isRecord(value)) {
    return value;
  }
  if (value.kind === "path" && typeof value.path === "string") {
    const path = renameFormulaPath(value.path, from, to);
    return path === value.path ? value : { ...value, path };
  }
  let changed = false;
  const entries = Object.entries(value).map(([key, item]) => {
    const renamed = renameInExpressionTree(item, from, to);
    changed ||= renamed !== item;
    return [key, renamed] as const;
  });
  return changed ? Object.fromEntries(entries) : value;
}

/** A text, or each text of a localized value, with its placeholders renamed; the value itself when none changes. */
export function renamePlaceholdersIn(value: unknown, from: string, to: string, dataPath?: ValuePathMoves): unknown {
  if (typeof value === "string") {
    return renamePlaceholderPaths(value, from, to, dataPath);
  }
  if (!isRecord(value)) {
    return value;
  }
  let changed = false;
  const next = Object.fromEntries(
    Object.entries(value).map(([locale, text]) => {
      const renamed = typeof text === "string" ? renamePlaceholderPaths(text, from, to, dataPath) : text;
      changed ||= renamed !== text;
      return [locale, renamed];
    })
  );
  return changed ? next : value;
}

/**
 * A binding value with `from` renamed to `to`: a field's component id (`key` `componentId`) as
 * the leading name of a path, a collection path or a path source by the move of the data when
 * the rename carries one (`dataPath`), else by its leading name. A component id is no path, so
 * the data's move never applies to it.
 */
export function renameBinding(value: string, from: string, to: string, dataPath?: ValuePathMoves, key?: string): string {
  return key === "componentId" ? renameFormulaPath(value, from, to) : renameAnswerPath(value, from, to, dataPath);
}

/**
 * A template source's component id with `from` renamed to `to`. The catalog follows it only when
 * it is `from` exactly (`exact`); an open template designer has always followed it as the leading
 * name of a path (`leading`), as a field's binding is. The two are kept apart on purpose.
 */
export function renameComponentSource(id: string, from: string, to: string, match: "exact" | "leading"): string {
  return match === "leading" ? renameFormulaPath(id, from, to) : from !== to && id === from ? to : id;
}

/**
 * What one reference of a layout holds once `from` is renamed `to` (and the data moved as
 * `dataPath` says): the value itself when nothing in it changes. `report` hears a formula that
 * spells `from` but does not parse.
 */
function renamedValue(reference: Reference, from: string, to: string, dataPath: ValuePathMoves | undefined, report: (formula: string) => void): unknown {
  const { target } = reference;
  switch (target.type) {
    case "formula": {
      const formula = unparsedFormulaNaming(target.source, from);
      if (formula !== undefined) {
        report(formula);
      }
      return renameInRuleSource(target.source, from, to);
    }
    case "component":
      // A field's binding follows the id as a path does; a template's component source only an exact match.
      return reference.kind === "pdf-binding" ? renameBinding(target.id, from, to, dataPath, "componentId") : renameComponentSource(target.id, from, to, "exact");
    case "value-path":
      return renameBinding(target.path, from, to, dataPath, reference.site.property);
    case "template":
      return renamePlaceholdersIn(target.text, from, to, dataPath);
    case "expression":
      return renameInExpressionTree(target.tree, from, to);
    default:
      return undefined;
  }
}

/**
 * The layouts' block with the component `from` renamed to `to`, and the data moved as `dataPath`
 * says (with no id renamed when `from` is empty): every layout's condition, a generated layout's
 * bindings, texts and expressions, and a template layout's sources. The ids of the layouts that
 * changed, in order, and the formulas that spell `from` but do not parse (the condition's, then
 * the fields', then the areas'). The block itself when no layout changed.
 */
export function renamePdfReferences(
  configuration: PdfConfiguration,
  from: string,
  to: string,
  dataPath?: ValuePathMoves
): { configuration: PdfConfiguration; renamed: string[]; unparsed: PdfRenameUnparsed[] } {
  const renamed: string[] = [];
  const changed = new Set<number>();
  const unparsed: PdfRenameUnparsed[] = [];
  const edits: DocumentEdit[] = [];
  for (const reference of collectPdfReferences(configuration)) {
    const layout = reference.site.layout!;
    // A template's sources are followed in a layout whose kind is `template`; a layout's language is no field of the form.
    if (reference.kind === "pdf-layout-lang" || (reference.site.binding !== undefined && layout.kind !== "template")) {
      continue;
    }
    const where = reference.site.binding === undefined ? "when" : `${reference.site.binding.list}[${reference.site.binding.index}]`;
    const current = reference.target.type === "component" ? reference.target.id : reference.target.type === "value-path" ? reference.target.path : reference.target.type === "template" ? reference.target.text : reference.target.type === "expression" ? reference.target.tree : reference.target.type === "formula" ? reference.target.source : undefined;
    const next = renamedValue(reference, from, to, dataPath, (formula) => unparsed.push({ layoutId: layout.id, where, formula }));
    if (next !== current) {
      edits.push({ path: reference.site.path, op: "set", value: next });
      if (!changed.has(layout.index)) {
        changed.add(layout.index);
        renamed.push(layout.id);
      }
    }
  }
  return renamed.length === 0 ? { configuration, renamed, unparsed } : { configuration: applyDocumentEdits(configuration, edits), renamed, unparsed };
}

/**
 * The layouts' block with every layout's document language (`accessibility.lang`) that was
 * `from` now `to`: a code the form declares, written as plain text outside any translation, so a
 * language renamed in the form reaches it. The block itself when no layout names `from`.
 */
export function renamePdfLayoutLanguage<T>(configuration: T, from: string, to: string): T {
  const edits: DocumentEdit[] = [];
  for (const reference of collectPdfReferences(configuration as PdfConfiguration)) {
    if (reference.kind === "pdf-layout-lang" && reference.target.type === "locale" && reference.target.code === from) {
      edits.push({ path: reference.site.path, op: "set", value: to });
    }
  }
  return applyDocumentEdits(configuration, edits);
}
