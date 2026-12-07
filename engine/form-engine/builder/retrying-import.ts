/**
 * A chunk the builder loads on first use: one load per page, shared by every caller on it. A
 * failed load (the chunk missing from the page's copy of the bundle, a network hiccup) is
 * forgotten rather than remembered, so the next call asks the network again: Retry on a failure
 * card works, and one bad moment does not break that part of the builder for the rest of the
 * page's life.
 *
 * Each loader passes its own `import()` in a function:
 *
 * ```ts
 * const chunk = retryingImport(() => import("./data-surface.js"));
 * export function loadDataSurface(): Promise<DataSurfaceModule> {
 *   return chunk.load();
 * }
 * ```
 *
 * The `import()` must stay a literal in the loader's own module, so the bundler sees it and
 * splits the chunk off. Making one loads nothing, so a module may make it at its top level;
 * marking that call `@__PURE__` lets a bundle that never calls the loader drop it, chunk and
 * all (an unmarked top-level call is kept whatever it calls). This module imports nothing, so
 * it never brings a chunk into the module that uses it.
 */

/** One chunk's loads; see {@link retryingImport}. */
export interface RetryingImport<M> {
  /** The chunk's module: fetched on the first call and shared by every later one; a rejected fetch is forgotten, so the next call tries again. */
  load(): Promise<M>;
  /** The module once a load has finished, `undefined` before: a synchronous read for a caller that must never fetch the chunk itself. */
  loaded(): M | undefined;
}

/** The loads of the chunk `fetch` imports; nothing is fetched until the first {@link RetryingImport.load}. */
export function retryingImport<M>(fetch: () => Promise<M>): RetryingImport<M> {
  let pending: Promise<M> | undefined;
  let module: M | undefined;
  return {
    load() {
      if (!pending) {
        const next = fetch();
        next.then(
          (value) => {
            module = value;
          },
          () => {
            if (pending === next) {
              pending = undefined;
            }
          }
        );
        pending = next;
      }
      return pending;
    },
    loaded: () => module
  };
}
