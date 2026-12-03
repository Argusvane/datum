/**
 * The one compile point for a PDF's formulas: the form tree, the `pdf` block and a layout handed
 * over, compiled into copies under the form's formula policy, with the warnings that policy asks for.
 */
import type { FormulaErrorPolicy } from "../../core/expressions/expression.js";
import { kernelCompileDefinition, kernelFormulaPolicy } from "../../core/expressions/compile.js";
import { kernelParseFormula } from "../../core/expressions/formula.js";
import type { FormulaProblem } from "../../core/expressions/formula-types.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { pdfFormulaSignatures, type PdfConfiguration, type PdfLayoutDocument } from "../../core/schema/pdf-layout.js";
import { normalizeDataGrids } from "../../core/schema/data-grid.js";
import { withBaseTypes } from "../../registry/kinds.js";
import type { PdfFormulaFunctions } from "./pdf-layout-selection.js";
import { PdfKernelError } from "./pdf-abi.js";
import type { PdfWarning } from "./pdf-document.js";

/** The compiled copies of what a PDF reads, with the warnings the policy asks for. */
export interface CompiledPdfDefinition {
  root: ComponentNode;
  pdf: PdfConfiguration | undefined;
  layout: PdfLayoutDocument | undefined;
  warnings: PdfWarning[];
}

/** The component a problem sits on, from a `where` of the form `rules:<id>:<key>`. */
function problemComponentId(problem: FormulaProblem): string | undefined {
  const match = /^rules:(.+):[^:]+$/.exec(problem.where);
  return match ? match[1] : undefined;
}

function problemMessage(problem: FormulaProblem): string {
  return `${problem.where}: ${problem.message}${problem.text !== undefined ? ` (in "${problem.text}")` : ""}`;
}

/**
 * The one compile point for a PDF (formulas): the form tree, the `pdf` block and a
 * layout handed over are compiled into copies whose formula strings are trees, through the
 * same parser the sandbox runs, with the plugin functions' names beside the built-ins. The
 * author's objects are never changed. The policy then applies: `fail` (the default, over
 * the form's `configuration.formulaErrors`) throws `PdfKernelError` with the `formula_invalid`
 * code; `warn`, the explicit opt-in, reports `formula.invalid` once per problem. A rule the parser
 * rejected, or one written as a tree, is absent from the copies under every policy. With
 * `recompile` the form tree and the `pdf` block are a compiled copy already (a runtime's, the
 * program's), whose trees pass through; the layout handed over is always read as authored.
 */
export function compilePdfDefinition(
  root: ComponentNode,
  pdf: PdfConfiguration | undefined,
  layout: PdfLayoutDocument | undefined,
  options: {
    formulaErrors?: FormulaErrorPolicy | undefined;
    functions?: PdfFormulaFunctions | undefined;
    /** `"allow"` lets a literal `matches` pattern of a catastrophic shape compile; default `"refuse"`. */
    riskyPatterns?: "refuse" | "allow" | undefined;
    /** The definition's `kinds` map: a component of a type it names is read as its base engine type. */
    kinds?: Readonly<Record<string, string>> | undefined;
    /** The form tree and the `pdf` block are a compiled copy: a tree in them is a compiled rule, not an authored one. */
    recompile?: boolean | undefined;
  } = {}
): CompiledPdfDefinition {
  const signatures = pdfFormulaSignatures(options.functions ? Object.keys(options.functions) : undefined);
  // A data grid written as columns is rewritten into children and a collection binding before
  // anything reads the tree: this is the one compile point both a browser host and
  // the server's program come through, so the PDF sees the shape the kernel and the form do.
  root = normalizeDataGrids(root);
  // A plugin's or a binding's type the definition's `kinds` map names is read as its base from
  // here on: every rendition, value format and unknown-component check below switches on types,
  // and prints a `gcds-date` as the date it is. A tree the map renames nothing in is kept as is.
  root = withBaseTypes(root, options.kinds);
  const compiled = kernelCompileDefinition(
    root,
    undefined,
    pdf,
    kernelParseFormula,
    signatures,
    options.riskyPatterns,
    options.recompile === true
  );
  const problems = [...compiled.problems];
  let compiledLayout = layout;
  if (layout) {
    const one = kernelCompileDefinition(
      root,
      undefined,
      { layouts: [layout] },
      kernelParseFormula,
      signatures,
      options.riskyPatterns
    );
    compiledLayout = (one.definition.pdf as { layouts: PdfLayoutDocument[] }).layouts[0];
    problems.push(...one.problems.filter((problem) => !problem.where.startsWith("rules:")));
  }
  const policy = kernelFormulaPolicy(root.configuration, options.formulaErrors);
  if (problems.length > 0 && policy === "fail") {
    const first = problems[0]!;
    throw new PdfKernelError(
      "formula_invalid",
      `${problems.length === 1 ? "A formula" : `${problems.length} formulas`} could not be read${problems.length === 1 ? "" : "; the first"}: ${problemMessage(first)}`
    );
  }
  const warnings: PdfWarning[] =
    policy === "warn"
      ? problems.map((problem) => {
          const componentId = problemComponentId(problem);
          return {
            code: "formula.invalid",
            message: problemMessage(problem),
            ...(componentId !== undefined ? { componentId } : {})
          };
        })
      : [];
  return {
    root: compiled.definition.root,
    pdf: compiled.definition.pdf as PdfConfiguration | undefined,
    layout: compiledLayout,
    warnings
  };
}
