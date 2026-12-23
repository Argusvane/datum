/**
 * The model-building layer inside the program: a form, a layout and the answers
 * to a `PdfRenderModel`, using the engine's own `buildPdfRenderModel`. It exists so a host with
 * no TypeScript engine — a JVM embedding QuickJS — sends the `document` operation and gets
 * bytes, the engine's semantics included.
 *
 * Effective visibility is recomputed here from the tree's rules when the host does not send
 * it, through the same resolver the runtime uses (`RulesSemanticStateResolver`), folded with
 * `computeEffectiveNodeState` exactly as `RuntimeOrchestrator.recompute` does — without the
 * orchestrator itself, which stamps events with the clock the sandbox does not have. A node
 * inside a repeating section whose rules read its entry is read once per entry as well, through
 * the shared fold's per-entry reading (`computePdfRuleStates`), so a cell prints in the rows it
 * shows in, as the browser's PDF draws it.
 */
import {
  ComponentTree,
  computeEffectiveNodeState,
  buildCollectionOwners,
  buildComponentIdsByPath,
  buildValuePaths,
  valuesByComponentId,
  type ComponentNode,
  type EffectiveNodeState,
  type FormState,
  type KernelFoldRow,
  type SemanticNodeState
} from "@argusvane/datum-engine/core";
import { RulesSemanticStateResolver, type SemanticResolutionContext } from "@argusvane/datum-engine/runtime";
import {
  buildPdfRenderModel,
  compilePdfDefinition,
  computePdfRuleStates,
  pdfRuleStateInputs,
  type DataSourceResolver,
  type PdfRuleStates,
  type PdfDocumentInputs,
  type PdfFormulaFunctions,
  type PdfRenderModel,
  type PdfRenditionResolver
} from "@argusvane/datum-engine/render";

function stateFrom(inputs: PdfDocumentInputs): FormState {
  return {
    values: { ...inputs.values },
    touched: new Set(),
    dirty: new Set(),
    validation: { valid: true },
    submission: { status: "idle", attempts: 0 },
    navigation: { mode: "normal", visitedSteps: new Set(), completedSteps: new Set() },
    locale: inputs.locale
  };
}

function snapshotResolver(snapshot: PdfDocumentInputs["optionSnapshot"]): DataSourceResolver {
  return {
    resolveDataSource: async ({ componentId }) => {
      // Own keys only: a component named `toString` has no options here, and must not read Object.prototype's.
      const own = snapshot !== undefined && Object.prototype.hasOwnProperty.call(snapshot, componentId);
      return own && snapshot[componentId] ? { items: snapshot[componentId] } : undefined;
    }
  };
}

/** The effective states of a form's nodes, with the per-entry reading of the nodes inside a section. */
interface ComputedStates {
  effective: Map<string, EffectiveNodeState>;
  rules: PdfRuleStates;
}

/**
 * Effective state per component, from the tree's rules over the values. `today` is the day
 * `today()` reads and `functions` the plugin functions a rule may call;
 * both ride on the resolution context for the resolver's rule contexts. The tree is read as
 * given: a caller compiles its formula strings first (`buildFromInputs` does).
 */
export function computeEffectiveStates(
  root: ComponentNode,
  values: Record<string, unknown>,
  locale: string,
  hostContext: Record<string, unknown> = {},
  today?: string,
  functions?: PdfFormulaFunctions
): Map<string, EffectiveNodeState> {
  return computeStates(root, values, locale, hostContext, today, functions, false).effective;
}

/**
 * {@link computeEffectiveStates}, and with `withRules` each component's requiredness (its
 * `requiredWhen` read as the fold reads it) and each entry's states and requiredness of the
 * nodes inside a section whose rules are read per entry (`computePdfRuleStates`, the shared fold's
 * per-entry reading): `row.` reads the entry's answers, `rowIndex()` / `rowCount()` its place,
 * `component` the node's answer in it, as in the browser's runtime and the validation program.
 */
function computeStates(
  root: ComponentNode,
  values: Record<string, unknown>,
  locale: string,
  hostContext: Record<string, unknown>,
  today: string | undefined,
  functions: PdfFormulaFunctions | undefined,
  withRules: boolean
): ComputedStates {
  const tree = new ComponentTree(root);
  const valuePaths = buildValuePaths(root);
  const resolver = new RulesSemanticStateResolver();
  const idValues = valuesByComponentId(values, buildComponentIdsByPath(root), buildCollectionOwners(root));
  const ancestorValuesFor = (componentId: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const ancestor of tree.ancestorsOf(componentId)) {
      out[ancestor.id] = values[valuePaths.get(ancestor.id) ?? ancestor.id];
    }
    return out;
  };
  const context: SemanticResolutionContext = {
    // A rule names fields by component id, wherever a container or a data key stores their
    // answers, and a section by id as the list of its entries — the re-keying
    // `RuntimeOrchestrator` makes for the browser.
    values: idValues,
    locale,
    hostContext,
    ...(today !== undefined ? { today } : {}),
    ...(functions ? { functions } : {}),
    valueOf: (componentId) => values[valuePaths.get(componentId) ?? componentId],
    ancestorValuesFor,
    // What `component` reads in an entry: the node's answer at its key there.
    valueAt: (path) => (Object.prototype.hasOwnProperty.call(values, path) ? values[path] : undefined)
  };
  const nodes: ComponentNode[] = [];
  const walk = (node: ComponentNode): void => {
    nodes.push(node);
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        walk(child);
      }
    }
  };
  walk(root);
  const semantic = new Map<string, SemanticNodeState>();
  for (const node of nodes) {
    semantic.set(node.id, resolver.resolve(node, context));
  }
  const effective = new Map<string, EffectiveNodeState>();
  for (const node of nodes) {
    const own = semantic.get(node.id)!;
    const chain = tree
      .ancestorsOf(node.id)
      .map((ancestor) => semantic.get(ancestor.id))
      .filter((entry): entry is SemanticNodeState => entry !== undefined);
    effective.set(node.id, computeEffectiveNodeState(own, chain));
  }
  if (!withRules) {
    return { effective, rules: {} };
  }
  const componentValueOf = (node: ComponentNode, row: KernelFoldRow | undefined): unknown => {
    if (row === undefined) {
      return context.valueOf(node.id);
    }
    return row.key !== undefined ? context.valueAt?.(row.key) : undefined;
  };
  const rules = computePdfRuleStates({
    root,
    values,
    idValues,
    semantic: Object.fromEntries(semantic) as Record<string, SemanticNodeState>,
    resolve: (node, row) => resolver.resolve(node, { ...context, row }),
    ruleContext: (node, row) => ({
      values: idValues,
      hostContext,
      // `component`: the node's own answer, or in an entry its answer there.
      componentValue: componentValueOf(node, row),
      ...(row !== undefined ? { rowValues: row.values, rowIndex: row.index, rowCount: row.count } : {}),
      ancestorValues: ancestorValuesFor(node.id),
      ...(today !== undefined ? { today } : {}),
      ...(functions ? { functions } : {})
    })
  });
  return { effective, rules };
}

/**
 * The render model for a `document` or `build` request. The formulas are compiled first, in
 * copies (the request is already the program's own copy), under the request's `formulaErrors`
 * over the form's: the effective states are computed over the compiled tree, so a string rule
 * hides a field as a tree would, and the render model reads the compiled layouts. `functions`
 * is the program's registry of plugin functions (`__datum_pdf_register`).
 */
export async function buildFromInputs(
  inputs: PdfDocumentInputs,
  renditions?: PdfRenditionResolver,
  functions?: PdfFormulaFunctions
): Promise<PdfRenderModel> {
  // The definition's `kinds` map reads a plugin's or a binding's type as its base from here on:
  // the effective states and the render model below see the compiled tree with base types.
  // The layout handed over is compiled once, by the render model below, which reads it as authored.
  const compiled = compilePdfDefinition(inputs.form, inputs.pdf, undefined, {
    formulaErrors: inputs.formulaErrors,
    functions,
    riskyPatterns: inputs.riskyPatterns,
    kinds: inputs.kinds
  });
  // The host's states when it sends them; else the rules', each entry of a section read on its
  // own (`row.`), and each `requiredWhen` read, as the browser's runtime and the validation
  // program read them. A host that sends its form-level states sends its requiredness and its
  // per-entry states beside them, or the static ticks and the form-level states stand.
  const computed = inputs.effectiveStates
    ? undefined
    : computeStates(
        compiled.root,
        inputs.values,
        inputs.locale,
        inputs.hostContext ?? {},
        inputs.today,
        functions,
        inputs.effectiveRowStates === undefined ||
          inputs.effectiveRowRequired === undefined ||
          inputs.effectiveRequired === undefined
      );
  const effectiveStates = inputs.effectiveStates
    ? new Map(Object.entries(inputs.effectiveStates))
    : computed!.effective;
  const required = inputs.effectiveRequired ?? computed?.rules.required;
  const rows = inputs.effectiveRowStates ?? computed?.rules.rows;
  const rowRequired = inputs.effectiveRowRequired ?? computed?.rules.rowRequired;
  const ruleStates: PdfRuleStates = {
    ...(required !== undefined ? { required } : {}),
    ...(rows !== undefined ? { rows } : {}),
    ...(rowRequired !== undefined ? { rowRequired } : {})
  };
  const model = await buildPdfRenderModel(
    compiled.root,
    stateFrom(inputs),
    snapshotResolver(inputs.optionSnapshot),
    {
      effectiveStates,
      ...pdfRuleStateInputs(ruleStates),
      locale: inputs.locale,
      translations: inputs.formTranslations,
      translationCatalog: inputs.translations
    },
    {
      layout: inputs.layout,
      pdf: compiled.pdf,
      layoutId: inputs.layoutId,
      theme: inputs.theme,
      renditions,
      title: inputs.title,
      hostContext: inputs.hostContext,
      unknownComponents: inputs.unknownComponents,
      attachments: inputs.attachments,
      today: inputs.today,
      formulaErrors: inputs.formulaErrors,
      riskyPatterns: inputs.riskyPatterns,
      functions
    }
  );
  // The render model compiles the tree and the `pdf` block again, as the compiled copy they are, so
  // a problem of theirs is reported once; the layout's are the render model's alone.
  return compiled.warnings.length > 0 ? { ...model, warnings: [...compiled.warnings, ...model.warnings] } : model;
}
