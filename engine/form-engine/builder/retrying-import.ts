/**
 * A chunk the builder loads on first use: one load per page, shared by every caller on it. A
 * failed load (the chunk missing from the page's copy of the bundle, a network hiccup) is
 * forgotten rather than remembered, so the next call asks the network again: Retry on a failure
 * card works, and one bad moment does not break that part of the builder for the rest of the
 * page's life.
 *
 * Each loader declares its chunk as an object literal holding its own `import()` in a function,
 * and loads it through {@link loadChunk}:
 *
 * ```ts
 * const chunk = { fetch: () => import("./data-surface.js") };
 * export function loadDataSurface(): Promise<DataSurfaceModule> {
 *   return loadChunk(chunk);
 * }
 * ```
 *
 * The `import()` stays a literal in the loader's own module, so the bundler sees it and splits
 * the chunk off. The chunk is a literal, never made by a call at the module's top level: a
 * bundler that ignores `@__PURE__` marks (the single-file bundles of the engine do, to keep the
 * lazy initialisers of its import cycles) must keep every top-level call, and would inline the
 * `import()` inside it. An object literal has no side effect, so a loader nothing calls is dropped
 * with its chunk by any bundler. What a load has reached is kept here, by chunk, not on it.
 *
 * This module imports nothing, so it never brings a chunk into the module that uses it.
 */

/** A chunk a loader declares: its literal `import()` in a function. An object literal, never a call. */
export interface LazyChunk<M> {
  readonly fetch: () => Promise<M>;
}

interface ChunkState<M> {
  pending?: Promise<M> | undefined;
  module?: M | undefined;
}

const states = new WeakMap<LazyChunk<unknown>, ChunkState<unknown>>();

function stateOf<M>(chunk: LazyChunk<M>): ChunkState<M> {
  let state = states.get(chunk) as ChunkState<M> | undefined;
  if (!state) {
    state = {};
    states.set(chunk, state as ChunkState<unknown>);
  }
  return state;
}

/** The chunk's module: fetched on the first call and shared by every later one; a rejected fetch is forgotten, so the next call tries again. */
export function loadChunk<M>(chunk: LazyChunk<M>): Promise<M> {
  const state = stateOf(chunk);
  if (!state.pending) {
    const next = chunk.fetch();
    next.then(
      (value) => {
        state.module = value;
      },
      () => {
        if (state.pending === next) {
          state.pending = undefined;
        }
      }
    );
    state.pending = next;
  }
  return state.pending;
}

/** The module once a load of `chunk` has finished, `undefined` before: a synchronous read for a caller that must never fetch the chunk itself. */
export function loadedChunk<M>(chunk: LazyChunk<M>): M | undefined {
  return states.get(chunk)?.module as M | undefined;
}
