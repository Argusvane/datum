/**
 * How the tabs, steps and data grid features draw their container through the binding: the
 * adapter the binding resolves, else Datum's; a type the binding does not draw is listed by
 * `unsupported()` and named once in the console; a template that throws gives way to Datum's,
 * so the container is never left undrawn; the adapter that drew is recorded with the
 * capabilities it was asked for; and the builder canvas may wrap what was drawn.
 */
import type { RenderComponentModel } from "../core/component-model.js";
import {
  usedContainerCapabilities,
  type AdapterSource,
  type GridAdapter,
  type ResolvedAdapter,
  type StepsAdapter,
  type TabsAdapter
} from "./contract.js";
import type { TemplateResult } from "./lit.js";
import type { LiveContext } from "./mount.js";

type CapabilityState = Parameters<typeof usedContainerCapabilities>[1];

/** The container as the canvas hook is told of it; its slots are read only when there is a canvas. */
export interface ContainerCanvas {
  kind: "tabs" | "grid" | "steps";
  label: string | undefined;
  slots(): ReadonlyMap<string, TemplateResult>;
}

/** What drew the container, and what it drew (the canvas's wrapping included). */
export interface ContainerDrawn<A> {
  adapter: A;
  from: AdapterSource | "renderer";
  inner: TemplateResult;
}

export function drawContainer<
  S extends CapabilityState,
  A extends (TabsAdapter | GridAdapter | StepsAdapter) & { template(state: S): TemplateResult }
>(
  live: LiveContext,
  node: { id: string; type: string; key: string; model: RenderComponentModel },
  resolved: ResolvedAdapter<A> | undefined,
  datums: A,
  state: S,
  capabilities: "group" | "collection",
  undrawn: () => TemplateResult,
  canvas: ContainerCanvas
): ContainerDrawn<A> {
  let adapter: A = resolved?.adapter ?? datums;
  let from: AdapterSource | "renderer" = resolved?.from ?? "renderer";
  let via = resolved?.via ?? node.type;
  if (resolved === undefined || resolved.from === "datum" || resolved.from === "datum-base") {
    live.report(`${node.id}: component "${node.type}"`);
    live.warnOnce(
      `type:${node.type}`,
      `No adapter of this binding draws "${node.type}" (component "${node.id}"): Datum's draws it.`
    );
  }
  let drawn = live.call("template", node.key, () => adapter.template(state));
  if (drawn === undefined && adapter !== datums) {
    // The binding's template threw: Datum's draws the container, never nothing.
    adapter = datums;
    from = "renderer";
    via = node.type;
    drawn = live.call("template", node.key, () => adapter.template(state));
  }
  live.recordAdapter(node.id, { from, via, ...(adapter.name !== undefined ? { name: adapter.name } : {}) });
  live.reportCapabilities(node.id, adapter, usedContainerCapabilities(capabilities, state));

  let inner: TemplateResult = drawn ?? undrawn();
  const hook = live.options.canvasHooks?.renderContainer;
  if (hook) {
    const base = inner;
    inner =
      live.call("renderContainer", node.key, () =>
        hook({ model: node.model, kind: canvas.kind, label: canvas.label, slots: canvas.slots() }, base)
      ) ?? base;
  }
  return { adapter, from, inner };
}
