/**
 * A definition as the runtime holds it, compiled before a `FormRuntime` is built over it, and the
 * formula functions a plugin declares, as the parser checks a call.
 */
import type { FormDefinition } from "../../core/schema/types.js";
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import { type JourneyConfiguration } from "../../core/schema/journey.js";
import { assertAcyclicComponentTree } from "../../core/tree/component-tree.js";
import { normalizeDataGrids } from "../../core/schema/data-grid.js";
import type { FormPlugin } from "../../core/schema/contracts.js";
import type { FormulaFunctionSignature, FormulaProblem } from "../../core/expressions/formula-types.js";
import {
  kernelCompileDefinition,
  kernelComponentTooDeep,
  kernelComponentTreeFault,
  kernelMaxComponentDepth
} from "../../core/expressions/compile.js";
import { kernelParseFormula } from "../../core/expressions/formula.js";
import { formulaFunctionSignatures } from "../../core/expressions/function-table.js";

/**
 * The name and arity of each formula function a plugin declares (`FormPlugin.formulaFunctions`),
 * as the parser checks a call: what `FormulaFunctionRegistry.signatures()` answers once the
 * plugins are installed, read from the declarations alone.
 */
export function pluginFormulaSignatures(plugins: readonly FormPlugin[]): FormulaFunctionSignature[] {
  const signatures: FormulaFunctionSignature[] = [];
  for (const plugin of plugins) {
    for (const contribution of plugin.formulaFunctions ?? []) {
      const required = contribution.params.filter((param) => !param.endsWith("?")).length;
      signatures.push(
        contribution.variadic
          ? { name: contribution.name, min: contribution.min ?? 0, max: Infinity }
          : { name: contribution.name, min: contribution.min ?? required, max: contribution.params.length }
      );
    }
  }
  return signatures;
}

/**
 * A definition compiled for a runtime: every formula replaced by its tree, in a copy, with
 * the problems found (`kernelCompileDefinition`). The parser checks calls against the
 * built-in functions plus whatever `functions` adds: signatures already worked out, or the
 * plugins whose declarations hold them.
 */
export function compileFormDefinition(
  definition: FormDefinition,
  functions: {
    signatures?: readonly FormulaFunctionSignature[];
    plugins?: readonly FormPlugin[];
    /** `"allow"` lets a literal `matches` pattern of a catastrophic shape compile; default `"refuse"`. */
    riskyPatterns?: "refuse" | "allow" | undefined;
  } = {}
): { definition: FormDefinition; problems: FormulaProblem[]; warnings: FormulaProblem[] } {
  const signatures = [
    ...formulaFunctionSignatures(),
    ...(functions.signatures ?? []),
    ...pluginFormulaSignatures(functions.plugins ?? [])
  ];
  // A definition that is its own ancestor is refused here, with a message, before the kernel's walk.
  assertAcyclicComponentTree(definition.root);
  // A data grid with no collection binding is bound at its id before anything walks the tree:
  // the kernel does the same at the top of its run, so both sides read its rows at one path.
  const root = normalizeDataGrids(definition.root);
  // The form's tree nested past the limit is refused with a message too, the count the sandbox
  // and the server hosts use (root = level 1). A journey page's own
  // nodes are left to the sandbox and `check` (the browser may draw them deeper).
  const deep = kernelComponentTooDeep(root, undefined);
  if (deep !== undefined) {
    throw new Error(
      `Components nest more than ${kernelMaxComponentDepth()} levels deep (at ${deep}): the validator reads at most ${kernelMaxComponentDepth()}.`
    );
  }
  // Then what no walk survives, refused as the sandbox refuses it: a node that is no component
  // record, a slot that is no list, or an id on its own ancestor chain (every walk up the
  // parents of such a tree would come back to where it began).
  const fault = kernelComponentTreeFault(root);
  if (fault !== undefined) {
    throw new Error(
      fault.code === "definition.idCycle"
        ? `A component shares an id with one of its own ancestors (at ${fault.where}): a form tree cannot hold that.`
        : `A component or a children slot is not of the shape a form tree has (at ${fault.where}).`
    );
  }
  const compiled = kernelCompileDefinition(
    root,
    definition.journey,
    definition.pdf,
    kernelParseFormula,
    signatures,
    functions.riskyPatterns
  );
  // The compiled tree is the author's tree and nothing else: the browser and the sandbox kernel
  // validate the same stored definition. A keyboard (`inputmode: "email"`) is a device hint and
  // derives no pattern here; the inspector's Email preset writes one.
  const copy: FormDefinition = { ...definition, root: compiled.definition.root };
  if (definition.journey !== undefined) {
    copy.journey = compiled.definition.journey as JourneyConfiguration;
  }
  if (definition.pdf !== undefined) {
    copy.pdf = compiled.definition.pdf as PdfConfiguration;
  }
  return { definition: copy, problems: compiled.problems, warnings: compiled.warnings ?? [] };
}
