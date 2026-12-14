// A frozen copy of the code the reference index replaced, kept as the differential tests' oracle.
import {
  renameAnswerPath,
  renameFormulaPath,
  renameInRuleSource,
  renamePlaceholderPaths,
  unparsedFormulaNaming,
  type ValuePathMoves
} from "./rename-legacy.js";
import {
  PDF_FIELD_COMPONENT_TYPE,
  PDF_REPEAT_COMPONENT_TYPE,
  PDF_SIGNATURE_COMPONENT_TYPE,
  PDF_TEXT_COMPONENT_TYPE,
  type PdfConfiguration,
  type PdfLayoutDocument,
  type PdfMappingBinding,
  type PdfTemplateLayout
} from "../../../../form-engine/core/schema/pdf-layout.js";
import { PDF_TABLE_COMPONENT_TYPE } from "../../../../form-engine/core/schema/pdf-layout-table.js";
import type { ComponentNode } from "../../../../form-engine/core/schema/types.js";
import { isRecord } from "../../../../form-engine/core/util/values.js";
import { pdfLayoutsOf } from "../../../../form-engine/builder/pdf-designer/layout-catalog.js";
/**
 * A form component renamed from `from` to `to`: every layout's `when` with the
 * paths that lead with `from` renamed (`renameInRuleSource`: a formula string over the parser's
 * spans), a template layout's field and area `expression`
 * sources the same way, and the ids of the layouts that changed. The configuration itself when
 * none did. PDF bindings follow too: a generated layout's `pdf-field` `componentId` and the
 * `collectionPath` of a `pdf-repeat` or `pdf-table`, a template layout's `component` and `path`
 * sources; and so do the `{{path}}` placeholders of a `pdf-text`'s text, a `pdf-signature`'s
 * caption and a template layout's `template` fills (`renamePlaceholderPaths`), and the paths of a
 * `pdf-text`'s `expression` tree. Nor is a `when`
 * or an expression that names no such path rewritten. A formula the
 * parser rejects is left as written; `unparsed` lists those that spell the old id, for the
 * rename to report.
 */
export function renamePdfLayoutConditions(
  configuration: PdfConfiguration,
  from: string,
  to: string,
  dataPath?: ValuePathMoves
): { configuration: PdfConfiguration; renamed: string[]; unparsed: PdfRenameUnparsed[] } {
  const renamed: string[] = [];
  const unparsed: PdfRenameUnparsed[] = [];
  const layouts = pdfLayoutsOf(configuration).map((layout) => {
    let next: PdfLayoutDocument = layout;
    if (layout.when !== undefined) {
      const when = renameInRuleSource(layout.when, from, to);
      if (when !== layout.when) {
        next = { ...next, when };
      }
      const text = unparsedFormulaNaming(layout.when, from);
      if (text !== undefined) {
        unparsed.push({ layoutId: layout.id, where: "when", formula: text });
      }
    }
    if (layout.kind === "generated") {
      const root = renameBindingsInTree(layout.root, from, to, dataPath);
      if (root !== layout.root) {
        next = { ...next, root } as PdfLayoutDocument;
      }
    }
    if (layout.kind === "template") {
      const fields = renameExpressionSources(layout.fields, from, to, dataPath, (index, text) =>
        unparsed.push({ layoutId: layout.id, where: `fields[${index}]`, formula: text })
      );
      const areas =
        layout.areas === undefined
          ? undefined
          : renameExpressionSources(layout.areas, from, to, dataPath, (index, text) =>
              unparsed.push({ layoutId: layout.id, where: `areas[${index}]`, formula: text })
            );
      if (fields !== layout.fields || (areas !== undefined && areas !== layout.areas)) {
        next = { ...(next as PdfTemplateLayout), fields, ...(areas === undefined ? {} : { areas }) };
      }
    }
    if (next !== layout) {
      renamed.push(layout.id);
    }
    return next;
  });
  return renamed.length === 0
    ? { configuration, renamed, unparsed }
    : { configuration: { ...configuration, layouts }, renamed, unparsed };
}

/** The configuration key a generated layout's node binds to the form by, per node type. */
const GENERATED_BINDING_KEYS: Readonly<Record<string, string>> = {
  [PDF_FIELD_COMPONENT_TYPE]: "componentId",
  [PDF_REPEAT_COMPONENT_TYPE]: "collectionPath",
  [PDF_TABLE_COMPONENT_TYPE]: "collectionPath"
};

/** The configuration key whose text takes `{{path}}` placeholders, per generated-layout node type. */
const GENERATED_PLACEHOLDER_KEYS: Readonly<Record<string, string>> = {
  [PDF_TEXT_COMPONENT_TYPE]: "text",
  [PDF_SIGNATURE_COMPONENT_TYPE]: "label"
};

/** The configuration key holding an expression tree that reads the form, per generated-layout node type. */
const GENERATED_EXPRESSION_KEYS: Readonly<Record<string, string>> = {
  [PDF_TEXT_COMPONENT_TYPE]: "expression"
};

/**
 * An expression tree (a `pdf-text`'s `expression`, as the inspector writes it) with every `path`
 * node that names `from` renamed, as a formula's paths are; the tree itself when none is.
 * Strings inside a tree are literals, operators and function names, never paths.
 */
function renameInExpressionTree(value: unknown, from: string, to: string): unknown {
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
  let changed = false as boolean;
  const entries = Object.entries(value).map(([key, item]) => {
    const renamed = renameInExpressionTree(item, from, to);
    changed ||= renamed !== item;
    return [key, renamed] as const;
  });
  return changed ? Object.fromEntries(entries) : value;
}

/** A text, or each text of a localized value, with its placeholders renamed; the value itself when none changes. */
function renamePlaceholdersIn(value: unknown, from: string, to: string, dataPath?: ValuePathMoves): unknown {
  if (typeof value === "string") {
    return renamePlaceholderPaths(value, from, to, dataPath);
  }
  if (!isRecord(value)) {
    return value;
  }
  let changed = false as boolean;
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
 * A binding value with `from` renamed to `to`: a component id exactly, a collection path or a
 * path source by the move of the data when the rename carries one (`dataPath`), else by its
 * leading name. A component id is no path, so the data's move never applies to it.
 */
function renameBinding(value: string, from: string, to: string, dataPath?: ValuePathMoves, key?: string): string {
  return key === "componentId" || key === "source.componentId"
    ? renameFormulaPath(value, from, to)
    : renameAnswerPath(value, from, to, dataPath);
}

/**
 * `root` with the form-bound keys of its nodes (see {@link GENERATED_BINDING_KEYS}) and the
 * placeholders of their text (see {@link GENERATED_PLACEHOLDER_KEYS}) renamed; the same node when
 * none changes.
 */
function renameBindingsInTree(root: ComponentNode, from: string, to: string, dataPath?: ValuePathMoves): ComponentNode {
  let changed = false;
  let configuration = root.configuration;
  const key = GENERATED_BINDING_KEYS[root.type];
  if (key !== undefined && isRecord(configuration) && typeof configuration[key] === "string") {
    const renamed = renameBinding(configuration[key] as string, from, to, dataPath, key);
    if (renamed !== configuration[key]) {
      configuration = { ...configuration, [key]: renamed };
      changed = true;
    }
  }
  const textKey = GENERATED_PLACEHOLDER_KEYS[root.type];
  if (textKey !== undefined && isRecord(configuration)) {
    const renamed = renamePlaceholdersIn(configuration[textKey], from, to, dataPath);
    if (renamed !== configuration[textKey]) {
      configuration = { ...configuration, [textKey]: renamed };
      changed = true;
    }
  }
  const expressionKey = GENERATED_EXPRESSION_KEYS[root.type];
  if (expressionKey !== undefined && isRecord(configuration)) {
    const renamed = renameInExpressionTree(configuration[expressionKey], from, to);
    if (renamed !== configuration[expressionKey]) {
      configuration = { ...configuration, [expressionKey]: renamed };
      changed = true;
    }
  }
  let children = root.children;
  if (children) {
    const next: Record<string, ComponentNode[]> = {};
    for (const [slot, list] of Object.entries(children)) {
      const mapped = list.map((child) => renameBindingsInTree(child, from, to, dataPath));
      if (mapped.some((child, at) => child !== list[at])) {
        changed = true;
      }
      next[slot] = mapped.some((child, at) => child !== list[at]) ? mapped : list;
    }
    children = changed ? next : children;
  }
  return changed
    ? { ...root, configuration: configuration as ComponentNode["configuration"], ...(children ? { children } : {}) }
    : root;
}

/** A formula in a layout the parser rejects while it spells the old id, left as written by {@link renamePdfLayoutConditions}. */
export interface PdfRenameUnparsed {
  layoutId: string;
  /** `when`, `fields[i]` or `areas[i]`. */
  where: string;
  formula: string;
}

/**
 * `bindings` with every `expression` source renamed through `renameInRuleSource`, a `component`
 * or `path` source by its id or its data's move, and the placeholders of a `template` fill as
 * value paths; the same array when none changes.
 */
function renameExpressionSources<T extends PdfMappingBinding>(
  bindings: T[],
  from: string,
  to: string,
  dataPath: ValuePathMoves | undefined,
  report: (index: number, text: string) => void
): T[] {
  let changed = false as boolean;
  const next = bindings.map((binding, index) => {
    const source = binding.source;
    if (isRecord(source) && source.kind === "template") {
      const text = renamePlaceholdersIn(source.text, from, to, dataPath);
      if (text === source.text) {
        return binding;
      }
      changed = true;
      return { ...binding, source: { ...source, text } };
    }
    if (isRecord(source) && source.kind === "component" && from !== to && source.componentId === from) {
      changed = true;
      return { ...binding, source: { ...source, componentId: to } };
    }
    if (
      isRecord(source) &&
      source.kind === "path" &&
      typeof source.path === "string" &&
      renameAnswerPath(source.path, from, to, dataPath) !== source.path
    ) {
      changed = true;
      return { ...binding, source: { ...source, path: renameAnswerPath(source.path, from, to, dataPath) } };
    }
    if (!isRecord(source) || source.kind !== "expression") {
      return binding;
    }
    const text = unparsedFormulaNaming(source.expression, from);
    if (text !== undefined) {
      report(index, text);
    }
    const expression = renameInRuleSource(source.expression, from, to);
    if (expression === source.expression) {
      return binding;
    }
    changed = true;
    return { ...binding, source: { ...source, expression } };
  });
  return changed ? next : bindings;
}
