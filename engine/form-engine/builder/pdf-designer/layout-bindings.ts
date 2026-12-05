/**
 * The form fields a PDF layout reads that the form no longer has.
 * A layout binds to the form by component id and by data path: a generated layout's fields,
 * repeats and tables, a populated form's field mappings and drawn areas, and the `{{path}}`
 * placeholders of a text block, a signature caption or a template fill. Deleting a component
 * on the Form side leaves those bindings standing and printing blank, and nothing said so; the
 * PDF layouts overview lists what is returned here as the layout's problems.
 *
 * Pure and static, over the definition as it stands: the overview repaints on every form change,
 * so a deleted field shows at once and an Undo that brings it back clears the problem. A source
 * is looked at the way the designer reads it (`missingFromSource` in the template designer): a
 * `component` by its id, a `path` or a formula by the leading name of each path it reads. A
 * generated layout's field names a component as the renderer resolves it: by its id or its value
 * path outside any collection, exactly. A
 * placeholder is looked at as a path: a bare one always names a field, whatever its leading name
 * spells (`{{page}}`, `{{row.qty}}`), and one that names no field but spells a name the PDF
 * supplies without its `$` carries that name as a suggestion (`{{$page}}`). A `$` name (`{{$page}}`,
 * `{{$row.qty}}`, `{{$host.role}}`) reads nothing of the form, but for `{{$ancestor.<collection>.<key>}}`,
 * which reads an enclosing entry by its collection path. The bindings are the reference index's
 * (`collectPdfReferences`), in the order the layouts and their bindings come.
 */
import { isScopedExpressionPath } from "../../core/expressions/condition-shape.js";
import { kernelRuleExpression } from "../../core/expressions/compile.js";
import { kernelParseFormula } from "../../core/expressions/formula.js";
import { formulaFunctionSignatures } from "../../core/expressions/function-table.js";
import { journeyLeadingSegment } from "../../core/journey/journey-shared.js";
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { rendererSpellingOf, scanPlaceholders } from "../../core/text/placeholders.js";
import { buildDataPaths, collectionPathOf, dataKeyOf } from "../../core/tree/data-scope.js";
import { placeholderFieldPath } from "../formula/rename.js";
import { extractDependencies } from "../../rules/dependencies/dependency-extractor.js";
import { collectPdfReferences } from "../references/collect-pdf.js";
import { textsOf } from "../references/removal.js";

/** One binding of a layout whose field the form does not have. */
export interface MissingBinding {
  layoutId: string;
  /** The name the layout reads that the form lacks: a component id, or the leading name of a path. */
  name: string;
  /** For a placeholder: its path as written (`page`, `row.qty`). */
  placeholder?: string;
  /**
   * For a placeholder that spells a name the PDF supplies without its `$` (`page`, `row.qty`): that
   * name (`$page`, `$row.qty`), which it may mean.
   */
  suggestion?: string;
}

const SIGNATURES = /* @__PURE__ */ formulaFunctionSignatures();

/** The value paths a formula source reads; none for one that does not parse (it prints blank on its own, and the designer says so). */
function formulaPaths(expression: unknown): string[] {
  const tree = kernelRuleExpression(expression, kernelParseFormula, SIGNATURES);
  return tree === undefined ? [] : [...extractDependencies(tree)];
}

/**
 * The bindings of every layout in `configuration` that name something `formRoot` does not hold,
 * once per layout and name, in the order the layouts and their bindings come.
 */
export function missingLayoutBindings(
  formRoot: ComponentNode,
  configuration: PdfConfiguration | undefined
): MissingBinding[] {
  const ids = new Set<string>();
  // The names a path may lead with: an id, a data key, or where a section keeps its entries.
  const names = new Set<string>();
  // What a field's component id resolves by besides an id: a value path outside any collection.
  const valuePaths = new Set([...buildDataPaths(formRoot).values()].filter((path) => !path.includes("[]")));
  const visit = (node: ComponentNode): void => {
    ids.add(node.id);
    names.add(node.id);
    names.add(dataKeyOf(node));
    const collection = collectionPathOf(node);
    if (collection !== undefined) {
      names.add(journeyLeadingSegment(collection));
    }
    for (const group of Object.values(node.children ?? {})) {
      group.forEach(visit);
    }
  };
  visit(formRoot);

  const out: MissingBinding[] = [];
  const seen = new Set<string>();
  // Once per layout and name: a layout is told apart by its place, as two may share an id.
  const lack = (layout: { id: string; index: number }, name: string, placeholder?: string): void => {
    const suggestion = placeholder === undefined ? undefined : rendererSpellingOf(placeholder);
    const key = JSON.stringify([layout.index, name, suggestion ?? null]);
    if (name !== "" && !seen.has(key)) {
      seen.add(key);
      out.push({
        layoutId: layout.id,
        name,
        ...(suggestion !== undefined ? { placeholder: placeholder!, suggestion } : {})
      });
    }
  };
  // `row.` and the host and ancestor scopes name no field of this form.
  const checkPath = (layout: { id: string; index: number }, path: unknown): void => {
    if (typeof path !== "string") {
      return;
    }
    const leading = journeyLeadingSegment(path);
    if (leading !== "" && !isScopedExpressionPath(path) && !names.has(leading)) {
      lack(layout, leading);
    }
  };
  // A placeholder reads the form by value path, as a path source does, and no scope word shadows
  // a bare one's leading name; a `$` name is the PDF's own, but for an enclosing entry's.
  const checkPlaceholders = (layout: { id: string; index: number }, text: unknown): void => {
    for (const value of textsOf(text)) {
      for (const piece of scanPlaceholders(value)) {
        const field = "path" in piece ? placeholderFieldPath(piece.path) : undefined;
        if (field === undefined) {
          continue;
        }
        const leading = journeyLeadingSegment(field);
        if (leading !== "" && !names.has(leading)) {
          lack(layout, leading, field === (piece as { path: string }).path ? field : undefined);
        }
      }
    }
  };
  for (const reference of collectPdfReferences(configuration)) {
    const layout = reference.site.layout!;
    const { target } = reference;
    switch (reference.kind) {
      case "pdf-binding":
        // A field binds by id or value path, exactly, a repeat or a table by path; an empty binding is no binding yet.
        if (target.type === "component" && target.id !== "" && !ids.has(target.id) && !valuePaths.has(target.id)) {
          lack(layout, target.id);
        } else if (target.type === "value-path" && target.path !== "") {
          checkPath(layout, target.path);
        }
        break;
      case "pdf-source-component":
        if (target.type === "component" && !ids.has(target.id)) {
          lack(layout, target.id);
        }
        break;
      case "pdf-source-path":
        checkPath(layout, target.type === "value-path" ? target.path : undefined);
        break;
      case "pdf-text":
      case "pdf-source-template":
        checkPlaceholders(layout, target.type === "template" ? target.text : undefined);
        break;
      case "pdf-expression":
        // A text block's expression reads the form as a formula source does.
        formulaPaths(target.type === "expression" ? target.tree : undefined).forEach((path) => checkPath(layout, path));
        break;
      case "pdf-source-expression":
        formulaPaths(target.type === "formula" ? target.source : undefined).forEach((path) => checkPath(layout, path));
        break;
      default:
        // A layout's condition is the conditions' findings' to judge; its language is no binding.
        break;
    }
  }
  return out;
}
