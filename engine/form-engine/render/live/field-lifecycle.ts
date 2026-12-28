/**
 * The life of each drawn field in a mounted form: from the draw that adds it, through its
 * `ready` (budgeted), `after` and `connect`, to its clean-ups when it leaves. One per mount
 * (mount.ts), which draws the fields and says when.
 */
import { messageOf } from "../core/thrown.js";
import { installReadOnlyGuard, markReadOnly } from "./guards.js";
import type { DrawnField, LiveContext } from "./mount-types.js";

const READY_BUDGET_MS = 3000;

/** The longest delay a timer holds (2^31 - 1 ms): a longer one fires at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/**
 * The ready budget a host asked for: `Infinity` is none (`undefined`), a finite one at most the
 * longest timer, and one that is no duration (negative, `NaN`, not a number) the default, warned about.
 */
function readyBudgetOf(asked: unknown, bindingId: string): number | undefined {
  if (asked === undefined) {
    return READY_BUDGET_MS;
  }
  if (asked === Number.POSITIVE_INFINITY) {
    return undefined;
  }
  if (typeof asked !== "number" || Number.isNaN(asked) || asked < 0) {
    console.warn(
      `[binding ${bindingId}] readyBudgetMs must be a duration in ms of 0 or more, or Infinity for none; ${String(asked)} is not, so ${READY_BUDGET_MS} ms is used.`
    );
    return READY_BUDGET_MS;
  }
  return Math.min(asked, LONGEST_TIMER_MS);
}

interface Instance {
  adapterId: number;
  wrapper: HTMLElement;
  cleanups: Array<() => void>;
  connected: boolean;
  /** Its choice controls carry the renderer's `aria-readonly` (guards.ts). */
  readOnlyMarked: boolean;
}
/** A stable number per adapter object, so a field drawn by another adapter is keyed apart; 0 for none. */
const adapterIds = new WeakMap<object, number>();
let nextAdapterId = 1;
export function adapterIdOf(adapter: object | undefined): number {
  if (adapter === undefined) {
    return 0;
  }
  let id = adapterIds.get(adapter);
  if (id === undefined) {
    id = nextAdapterId;
    nextAdapterId += 1;
    adapterIds.set(adapter, id);
  }
  return id;
}

export interface FieldLifecycle {
  wrapperOf(key: string): HTMLElement | undefined;
  keep(drawn: readonly DrawnField[]): string[];
  place(field: DrawnField, wrapper: HTMLElement): boolean;
  /** Settles once the added fields are ready and connected; the first draw is shown then. */
  settle(added: readonly DrawnField[], first: boolean): Promise<void>;
  /** The settles still out. */
  settling(): ReadonlyArray<Promise<void>>;
  /** The first draw stays hidden until its fields are ready (or the budget runs out). */
  firstSettling(): boolean;
  /** Some of the first draw's fields did not get ready in time and are not ready yet. */
  anyLate(): boolean;
  releaseAll(): void;
}

export function createFieldLifecycle(context: LiveContext): FieldLifecycle {
  const { root, binding } = context;
  const features = context.options.features ?? [];
  /** How long a field's `ready` may take; `undefined` when it may take as long as it takes. */
  const budgetMs = readyBudgetOf(context.options.readyBudgetMs, binding.id);
  const instances = new Map<string, Instance>();
  const settles = new Set<Promise<void>>();
  let settlingFirst = true;
  /** The first draw's fields that did not get ready in time and are not ready yet: while there are any, a line above the form says so. */
  const late = new Set<Instance>();

  /** Releases the instances this draw does not keep (gone, or drawn by another adapter), while their nodes exist; their keys. */
  function keep(drawn: readonly DrawnField[]): string[] {
    const staying = new Map(drawn.map((field) => [field.key, adapterIdOf(field.adapter)]));
    const removed: string[] = [];
    for (const [key, instance] of instances) {
      if (staying.get(key) !== instance.adapterId) {
        removed.push(key);
        release(key, instance);
      }
    }
    return removed;
  }

  /** Takes a drawn field with the wrapper it was drawn in; whether it is a new instance, which has to settle. */
  function place(field: DrawnField, wrapper: HTMLElement): boolean {
    let instance = instances.get(field.key);
    if (instance && instance.wrapper !== wrapper) {
      // Its nodes were made again (a container around it changed adapter): a new instance.
      release(field.key, instance);
      instance = undefined;
    }
    const added = instance === undefined;
    if (!instance) {
      instance = {
        adapterId: adapterIdOf(field.adapter),
        wrapper,
        cleanups: [readOnlyGuardOf(field.key, wrapper)],
        connected: false,
        readOnlyMarked: false
      };
      instances.set(field.key, instance);
    }
    markReadOnlyOf(field, instance);
    return added;
  }

  function release(key: string, instance: Instance): void {
    instances.delete(key);
    late.delete(instance);
    disconnect(key, instance);
  }

  /** Runs what a field's guard, `connect` and features asked to have run when it leaves. */
  function disconnect(key: string, instance: Instance): void {
    if (instance.connected) {
      context.trace("disconnect", key);
      instance.connected = false;
    }
    for (const cleanup of instance.cleanups.splice(0).reverse()) {
      context.call("disconnect", key, cleanup);
    }
  }

  /**
   * The `ready` of each new field (its adapter's, else the binding's), budgeted; then `after` once more and
   * `connect`. A field that gets ready past its budget has both again, on what it has drawn by then.
   */
  function settleAll(added: readonly DrawnField[], first: boolean): Promise<void> {
    if (!context.mounted()) {
      return Promise.resolve();
    }
    let shared: Promise<unknown> | undefined;
    // The hooks run a microtask later: none once the form is unmounted (or the field's wrapper replaced) meanwhile.
    const bindingReady = (): Promise<unknown> =>
      (shared ??= Promise.resolve().then(() => (context.mounted() ? binding.ready?.(root) : undefined)));
    const waits = added.map((field) => {
      const instance = instances.get(field.key);
      if (!instance) {
        return Promise.resolve();
      }
      context.trace("ready", field.key);
      let ready: Promise<unknown>;
      if (field.adapter?.ready) {
        ready = Promise.resolve().then(() =>
          context.mounted() && instances.get(field.key) === instance
            ? field.adapter?.ready?.(instance.wrapper)
            : undefined
        );
      } else {
        ready = field.adapter ? bindingReady() : Promise.resolve();
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const budget = new Promise<"late">((done) => {
        if (budgetMs !== undefined) {
          timer = setTimeout(() => done("late"), budgetMs);
        }
      });
      const answered = ready.then(
        () => "ready" as const,
        (thrown: unknown) => {
          context.error({ hook: "ready", id: field.key, message: messageOf(thrown) });
          return "failed" as const;
        }
      );
      return Promise.race([answered, budget]).then((outcome) => {
        clearTimeout(timer);
        if (!context.mounted() || instances.get(field.key) !== instance) {
          return;
        }
        if (outcome === "late") {
          context.error({ hook: "ready", id: field.key, message: `not ready within ${budgetMs} ms; shown as it is` });
          if (first) {
            late.add(instance);
          }
          void answered.then((answer) => {
            if (answer === "ready" && context.mounted() && instances.get(field.key) === instance) {
              finish(field.key, instance);
            }
          });
        }
        connect(field.key, instance);
      });
    });
    return Promise.all(waits).then(() => {
      if (!context.mounted()) {
        return;
      }
      if (first && settlingFirst) {
        settlingFirst = false;
        context.form()?.removeAttribute("data-settling");
        if (late.size > 0) {
          // The alert that part of the form did not get ready, drawn with the form shown.
          context.redraw();
        }
      }
    });
  }

  /** Connects a late field again now that its component has drawn itself, and takes away the line that says part of the form is missing once none is. */
  function finish(key: string, instance: Instance): void {
    disconnect(key, instance);
    instance.cleanups.push(readOnlyGuardOf(key, instance.wrapper));
    connect(key, instance);
    if (late.delete(instance) && late.size === 0 && !settlingFirst) {
      context.redraw();
    }
  }

  /** Read-only choice controls take focus but no change (guards.ts), whatever the binding draws. */
  function readOnlyGuardOf(key: string, wrapper: HTMLElement): () => void {
    return installReadOnlyGuard(wrapper, () => {
      const current = context.field(key)?.state;
      return context.mounted() && current !== undefined && current.readOnly && !current.disabled;
    });
  }

  function connect(key: string, instance: Instance): void {
    const field = context.field(key);
    if (!field) {
      return;
    }
    const adapter = field.adapter;
    if (adapter?.after) {
      context.call("after", key, () => adapter.after?.(instance.wrapper, field.state));
    }
    // A component that drew its controls only now (it upgraded while the field got ready) has them marked too.
    markReadOnlyOf(field, instance);
    context.trace("connect", key);
    const keep = (cleanup: unknown): void => {
      if (typeof cleanup === "function") {
        instance.cleanups.push(cleanup as () => void);
      }
    };
    if (adapter?.guard) {
      keep(context.call("guard", key, () => adapter.guard?.(instance.wrapper)));
    }
    if (adapter?.connect) {
      keep(context.call("connect", key, () => adapter.connect?.(instance.wrapper, field.state)));
    }
    for (const feature of features) {
      if (feature.connectField) {
        keep(
          context.call(`${feature.id}.connectField`, key, () =>
            feature.connectField?.(instance.wrapper, field, context)
          )
        );
      }
    }
    instance.connected = true;
  }

  /**
   * `aria-readonly` on the field's choice controls while it is read-only (guards.ts), off again
   * once it is not: after every draw, and once more when the field is ready, since a design
   * system's component draws the controls in its shadow root only once it has upgraded.
   */
  function markReadOnlyOf(field: DrawnField, instance: Instance): void {
    const readOnly = field.state.readOnly && !field.state.disabled;
    if (readOnly || instance.readOnlyMarked) {
      instance.readOnlyMarked = markReadOnly(instance.wrapper, readOnly);
    }
  }

  return {
    wrapperOf: (key) => instances.get(key)?.wrapper,
    keep,
    place,
    settle: (added, first) => {
      const promise = settleAll(added, first);
      settles.add(promise);
      void promise.finally(() => settles.delete(promise));
      return promise;
    },
    settling: () => [...settles],
    firstSettling: () => settlingFirst,
    anyLate: () => late.size > 0,
    releaseAll: () => {
      for (const [key, instance] of [...instances]) {
        release(key, instance);
      }
    }
  };
}
