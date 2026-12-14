/**
 * The binding contract's pure functions: an adapter's capability answers and behaviour with the
 * defaults filled in, the adapter lookup chain, the `kinds` map a form is drawn with, a grid's
 * layout, and the capabilities a field's or a container's state uses (`contract.ts` re-exports
 * them). Nothing here draws, and nothing reaches lit at run time.
 */
import {
  appliesToKind,
  DRAWING_CAPABILITIES,
  type DrawingCapabilityId,
  type DrawingSupport
} from "../../registry/capabilities/drawing-capabilities.js";
import { baseTypeOf, containerBaseOf, kindOf, type FieldKind } from "../../registry/kinds.js";
import type {
  Adapter,
  AdapterBase,
  AdapterBehaviour,
  AdapterEntry,
  AdapterKind,
  FieldAdapter,
  GridAdapter,
  GridLayout
} from "./contract-adapters.js";
import type { LiveBinding } from "./contract-binding.js";
import type { FieldState, TextFieldState } from "./contract-state.js";

// ── Capabilities ───────────────────────────────────────────────────────────────────────────

/** The behaviour an adapter has when it says nothing. */
export const DEFAULT_BEHAVIOUR: Readonly<Required<AdapterBehaviour>> = Object.freeze({
  keyboard: "renderer",
  countsCharacters: "renderer"
});

/** The answer an adapter gives for one capability: what it says, else `none`. */
export function capabilityOf(
  adapter: Pick<AdapterBase, "capabilities"> | undefined,
  capability: DrawingCapabilityId
): DrawingSupport {
  return adapter?.capabilities?.[capability] ?? "none";
}

/**
 * An adapter's answer for every drawing capability that applies to `kind` (a capability the
 * registry does not ask of that kind is left out): what the builder's inspector shows, hides
 * (`none`) or notes (`degraded`).
 */
export function capabilityAnswers(
  adapter: Pick<AdapterBase, "capabilities"> | undefined,
  kind: FieldKind
): Record<DrawingCapabilityId, DrawingSupport> {
  const out = {} as Record<DrawingCapabilityId, DrawingSupport>;
  for (const capability of DRAWING_CAPABILITIES) {
    if (capability.kinds.includes(kind)) {
      out[capability.id] = capabilityOf(adapter, capability.id);
    }
  }
  return out;
}

/** An adapter's behaviour with the defaults filled in. */
export function behaviourOf(adapter: Pick<AdapterBase, "behaviour"> | undefined): Required<AdapterBehaviour> {
  return { ...DEFAULT_BEHAVIOUR, ...(adapter?.behaviour ?? {}) };
}

// ── Lookup ─────────────────────────────────────────────────────────────────────────────────

/** Which step of the chain an adapter came from. */
export type AdapterSource = "binding" | "binding-base" | "datum" | "datum-base";

export interface ResolvedAdapter<A extends Adapter = Adapter> {
  adapter: A;
  from: AdapterSource;
  /** The type it is registered under: the component's type, or its base. */
  via: string;
}

/**
 * Whether an adapter's `when` holds for `state`. The renderer passes one that runs `when` as a hook,
 * so a `when` that throws is reported and counts as not holding.
 */
export type AdapterTest = (
  adapter: { readonly name?: string | undefined; when(state: unknown): boolean },
  state: unknown
) => boolean;

const holds: AdapterTest = (adapter, state) => adapter.when(state) === true;

/** The adapter of `kind` to use from one entry: the first whose `when` holds, else the first without `when`. */
function pick<A extends Adapter>(
  entry: AdapterEntry | undefined,
  kind: AdapterKind,
  state: unknown,
  test: AdapterTest
): A | undefined {
  if (entry === undefined) {
    return undefined;
  }
  const list = (Array.isArray(entry) ? entry : [entry]).filter(
    (adapter): adapter is A => adapter !== null && typeof adapter === "object" && adapter.kind === kind
  );
  if (state !== undefined) {
    const matched = list.find(
      (adapter) => typeof adapter.when === "function" && test(adapter as A & { when(state: unknown): boolean }, state)
    );
    if (matched) {
      return matched;
    }
  }
  return list.find((adapter) => adapter.when === undefined);
}

/** Own entries only: a type called `constructor` reads no prototype's. */
function entryOf(binding: LiveBinding | undefined, type: string): AdapterEntry | undefined {
  const components = binding?.components;
  return components !== undefined && Object.prototype.hasOwnProperty.call(components, type)
    ? components[type]
    : undefined;
}

/**
 * The adapter that draws a node of `kind` and `type`: binding[type] -> binding[base] ->
 * datum[type] -> datum[base], each step skipped when it holds no adapter of that kind (or none
 * whose `when` holds and no default). `datum` is the Datum binding, whose adapters stand in for
 * what a design-system binding does not draw; when the binding is Datum's, pass it for both.
 * `test` says whether an adapter's `when` holds (default: it returns `true`); the renderer's
 * reports a `when` that throws and counts it as not holding, so the next adapter draws.
 * `undefined` when no step has one.
 */
export function resolveAdapter<A extends Adapter = Adapter>(
  binding: LiveBinding,
  datum: LiveBinding | undefined,
  kind: A["kind"],
  type: string,
  base: string,
  state?: unknown,
  test: AdapterTest = holds
): ResolvedAdapter<A> | undefined {
  // The Datum binding drawing as itself is one owner, not two.
  const owners: Array<[LiveBinding, AdapterSource, AdapterSource]> = [[binding, "binding", "binding-base"]];
  if (datum !== undefined && datum !== binding) {
    owners.push([datum, "datum", "datum-base"]);
  }
  for (const [owner, byType, byBase] of owners) {
    const own = pick<A>(entryOf(owner, type), kind, state, test);
    if (own) {
      return { adapter: own, from: byType, via: type };
    }
    if (base !== type) {
      const inherited = pick<A>(entryOf(owner, base), kind, state, test);
      if (inherited) {
        return { adapter: inherited, from: byBase, via: base };
      }
    }
  }
  return undefined;
}

/**
 * The `kinds` map a form is drawn with: the binding's own tier-2 types (`LiveBinding.kinds`) under
 * the definition's map, an entry there winning. `undefined` when neither has one.
 */
export function drawingKindsOf(
  binding: Pick<LiveBinding, "kinds"> | undefined,
  definitionKinds: Readonly<Record<string, string>> | undefined
): Readonly<Record<string, string>> | undefined {
  // A binding is a host's JavaScript object: its `kinds` may be anything.
  const own = binding?.kinds as Readonly<Record<string, string>> | null | undefined;
  if (own === undefined || own === null || typeof own !== "object" || Object.keys(own).length === 0) {
    return definitionKinds;
  }
  const out: Record<string, string> = {};
  for (const map of [own, definitionKinds ?? {}]) {
    for (const [type, base] of Object.entries(map)) {
      // Defined, not assigned: a type named `__proto__` is an entry, not a prototype.
      Object.defineProperty(out, type, { value: base, enumerable: true, writable: true, configurable: true });
    }
  }
  return out;
}

/**
 * Whether `type` reads as an engine type only through the binding's own `kinds`: the definition
 * has no entry for it, so validation, the sandbox and the PDF do not know it.
 */
export function needsKindsEntry(
  binding: Pick<LiveBinding, "kinds"> | undefined,
  definitionKinds: Readonly<Record<string, string>> | undefined,
  type: string
): boolean {
  // A binding is a host's JavaScript object: its `kinds` may be anything (`drawingKindsOf`).
  const own = binding?.kinds as Readonly<Record<string, string>> | null | undefined;
  if (
    own === undefined ||
    own === null ||
    typeof own !== "object" ||
    !Object.prototype.hasOwnProperty.call(own, type)
  ) {
    return false;
  }
  return definitionKinds === undefined || !Object.prototype.hasOwnProperty.call(definitionKinds, type);
}

/**
 * The layout a grid adapter draws for an authored `table` or `stacked`: the authored one when the
 * adapter draws it (`GridAdapter.layouts`, both when left out), else the one it draws.
 */
export function gridLayoutFor(adapter: Pick<GridAdapter, "layouts"> | undefined, wanted: GridLayout): GridLayout {
  const layouts = adapter?.layouts;
  if (layouts === undefined || layouts.length === 0 || layouts.includes(wanted)) {
    return wanted;
  }
  return layouts[0] as GridLayout;
}

/**
 * The drawing capabilities a container's state uses, each one the registry asks of its kind
 * (`group`, `collection`): a hidden legend over a named container (`hideLabel`), a hidden step
 * heading, row numbers. A container carries neither notices nor a tooltip, so neither is asked.
 */
export function usedContainerCapabilities(
  kind: "group" | "collection",
  state: {
    legend?: string | undefined;
    hideLegend?: boolean;
    showRowNumbers?: boolean;
    steps?: ReadonlyArray<{ hideLabel: boolean }>;
  }
): DrawingCapabilityId[] {
  const used: DrawingCapabilityId[] = [];
  const hiddenLegend = state.hideLegend === true && state.legend !== undefined && state.legend !== "";
  if ((hiddenLegend || (state.steps ?? []).some((step) => step.hideLabel)) && appliesToKind("hideLabel", kind)) {
    used.push("hideLabel");
  }
  if (state.showRowNumbers === true && appliesToKind("rowNumbers", kind)) {
    used.push("rowNumbers");
  }
  return used;
}

/**
 * The base a node of `kind` and `type` is looked up under: a leaf's answer base, a container's
 * container base (`gcds-tabs`, base `tabs`), each from the definition's `kinds` map.
 */
export function lookupBaseOf(
  kind: AdapterKind,
  type: string,
  kinds: Readonly<Record<string, string>> | undefined
): string {
  return kind === "field" ? baseTypeOf(type, kinds) : containerBaseOf(type, kinds);
}

/**
 * The capabilities a binding answers for a field type (no state: the default adapter), with the
 * field kind its base reads as: what the builder's inspector offers under this binding. A data
 * grid (kind `collection`) is answered by the binding's grid adapter, the one that draws its row
 * numbers and its label. `kinds` is the definition's map; the binding's own stand under it.
 * `undefined` for a type nothing draws, or one that holds no answer (a group container's).
 */
export function fieldCapabilitiesOf(
  binding: LiveBinding,
  datum: LiveBinding | undefined,
  type: string,
  kinds?: Readonly<Record<string, string>>
): { kind: FieldKind; from: AdapterSource; answers: Record<DrawingCapabilityId, DrawingSupport> } | undefined {
  const entry = kindOf(type, drawingKindsOf(binding, kinds));
  if (entry?.kind === undefined) {
    return undefined;
  }
  const resolved =
    entry.kind === "collection"
      ? resolveAdapter<GridAdapter>(binding, datum, "grid", type, containerBaseOf(type, drawingKindsOf(binding, kinds)))
      : resolveAdapter<FieldAdapter>(binding, datum, "field", type, entry.base);
  if (!resolved) {
    return undefined;
  }
  return { kind: entry.kind, from: resolved.from, answers: capabilityAnswers(resolved.adapter, entry.kind) };
}

/** The drawing capabilities a field's state uses, each one the registry asks of its kind. */
export function usedCapabilities(
  state: FieldState & Partial<Pick<TextFieldState, "tooltip" | "prefix" | "suffix" | "characterCount" | "placeholder">>
): DrawingCapabilityId[] {
  const kind = state.kind;
  if (kind === undefined) {
    return [];
  }
  const model = state.model;
  const used: DrawingCapabilityId[] = [];
  const add = (capability: DrawingCapabilityId, present: boolean): void => {
    if (present && appliesToKind(capability, kind)) {
      used.push(capability);
    }
  };
  add("notice", state.notices.length > 0);
  add("pending", state.pending);
  add("tooltip", (state.tooltip ?? model.tooltip) !== undefined && (state.tooltip ?? model.tooltip) !== "");
  add("prefix", (state.prefix ?? model.prefix) !== undefined && (state.prefix ?? model.prefix) !== "");
  add("suffix", (state.suffix ?? model.suffix) !== undefined && (state.suffix ?? model.suffix) !== "");
  add(
    "characterCount",
    state.characterCount !== undefined || (model.characterCount === true && model.maxLength !== undefined)
  );
  add("hideLabel", state.hideLabel);
  add(
    "placeholder",
    (state.placeholder ?? model.placeholder) !== undefined && (state.placeholder ?? model.placeholder) !== ""
  );
  return used;
}
