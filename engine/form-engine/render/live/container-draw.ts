/**
 * How every container is drawn through the binding (a group by mount.ts; tabs, steps and data
 * grids by their features): the adapter the binding resolves, else Datum's; a type the binding
 * does not draw is listed by `unsupported()` and named once in the console; a template that throws
 * gives way to Datum's, so the container is never left undrawn; the adapter that drew is recorded
 * with the capabilities it was asked for; and the builder canvas may wrap what was drawn.
 */
import type { RenderComponentModel } from "../core/component-model.js";
import {
  usedContainerCapabilities,
  type AdapterSource,
  type GridAdapter,
  type GroupAdapter,
  type ResolvedAdapter,
  type StepsAdapter,
  type TabsAdapter
} from "./contract.js";
import type { TemplateResult } from "./lit.js";
import type { LiveContext } from "./mount.js";

type CapabilityState = Parameters<typeof usedContainerCapabilities>[1];

/** The container as the canvas hook is told of it; its slots are read only when there is a canvas. */
export interface ContainerCanvas {
  kind: "group" | "tabs" | "grid" | "steps";
  label: string | undefined;
  slots(): ReadonlyMap<string, TemplateResult>;
  paperOnly?: boolean;
}

/** An adapter to draw a container with, and where it is from. */
export interface ContainerDrawer<A> {
  adapter: A;
  from: AdapterSource | "renderer";
  via: string;
}

export interface ContainerDrawing<A extends GroupOrOther, S> {
  /** What the lookup chain found for the container; `undefined` when nothing draws its type. */
  resolved: ResolvedAdapter<A> | undefined;
  /** Datum's drawer, for a type nothing draws and for a template that threw; `undefined` when there is no other. */
  datums(): ContainerDrawer<A> | undefined;
  state: S;
  template(adapter: A): TemplateResult;
  capabilities: "group" | "collection";
  /** The container's content, plainly, when no template drew it. */
  undrawn(): TemplateResult;
  canvas: ContainerCanvas;
}

type GroupOrOther = GroupAdapter | TabsAdapter | GridAdapter | StepsAdapter;

/** What drew the container, and what it drew (the canvas's wrapping included). */
export interface ContainerDrawn<A> {
  /** The adapter tried last; `undefined` when there was none. */
  adapter: A | undefined;
  from: AdapterSource | "renderer";
  inner: TemplateResult;
}

export function drawContainer<S extends CapabilityState, A extends GroupOrOther>(
  live: LiveContext,
  node: { id: string; type: string; key: string; model: RenderComponentModel },
  drawing: ContainerDrawing<A, S>
): ContainerDrawn<A> {
  const { resolved, state } = drawing;
  if (resolved === undefined || resolved.from === "datum" || resolved.from === "datum-base") {
    live.report(`${node.id}: component "${node.type}"`);
    live.warnOnce(
      `type:${node.type}`,
      `No adapter of this binding draws "${node.type}" (component "${node.id}"): Datum's adapter draws it.`
    );
  }
  const drawBy = ({ adapter }: ContainerDrawer<A>): TemplateResult | undefined =>
    live.call("template", node.key, () => drawing.template(adapter));
  let drawer: ContainerDrawer<A> | undefined = resolved ?? drawing.datums();
  let drawn = drawer && drawBy(drawer);
  if (drawer !== undefined && drawn === undefined) {
    // The binding's template threw: Datum's draws the container, never nothing.
    const datums = drawing.datums();
    if (datums !== undefined && datums.adapter !== drawer.adapter) {
      drawer = datums;
      drawn = drawBy(datums);
    }
  }
  if (drawer !== undefined && drawn !== undefined) {
    const { adapter, from, via } = drawer;
    live.recordAdapter(node, { from, via, ...(adapter.name !== undefined ? { name: adapter.name } : {}) });
    live.reportCapabilities(node.id, adapter, usedContainerCapabilities(drawing.capabilities, state));
  } else {
    live.recordAdapter(node, { from: "renderer", via: node.type });
  }

  let inner: TemplateResult = drawn ?? drawing.undrawn();
  const hook = live.options.canvasHooks?.renderContainer;
  if (hook) {
    const base = inner;
    const { slots, ...canvas } = drawing.canvas;
    inner =
      live.call("renderContainer", node.key, () => hook({ model: node.model, ...canvas, slots: slots() }, base)) ??
      base;
  }
  return { adapter: drawer?.adapter, from: drawn !== undefined && drawer ? drawer.from : "renderer", inner };
}
