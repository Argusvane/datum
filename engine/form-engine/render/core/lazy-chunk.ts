import { messageOf } from "./thrown.js";

/** Where one lazily loaded chunk's promise is kept: `{}` at first, one per chunk per page. */
export interface ChunkSlot<M> {
  pending?: Promise<M> | undefined;
}

/**
 * A chunk the renderer loads on first use and never before: one promise per page, kept in `slot`
 * and shared by every element that asks. A chunk that is not there (deleted from the server,
 * blocked, a 404) rejects with a message that names `subject`, `name` "ChunkLoadError" for a host
 * element to recognise and the browser's error as `cause`, and is forgotten, so the next ask tries
 * the browser again rather than replaying the cached failure.
 *
 * Called from a function, never at a module's top level: `load` keeps its `import()` literal, so
 * a bundler still splits the chunk off, and a bundle that never calls the loader can drop the chunk
 * with it (a top-level call is kept whatever it calls).
 */
export function lazyChunk<M>(slot: ChunkSlot<M>, subject: string, load: () => Promise<M>): Promise<M> {
  if (!slot.pending) {
    const attempt = load().catch((error: unknown): never => {
      throw Object.assign(new Error(`${subject} could not be loaded: ${messageOf(error)}`), {
        name: "ChunkLoadError",
        cause: error
      });
    });
    attempt.catch(() => {
      if (slot.pending === attempt) {
        slot.pending = undefined;
      }
    });
    slot.pending = attempt;
  }
  return slot.pending;
}
