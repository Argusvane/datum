import { messageOf } from "./thrown.js";

/**
 * A chunk the renderer loads on first use and never before: one promise per page, shared by every
 * element that asks. A chunk that is not there (deleted from the server, blocked, a 404) rejects
 * with a message that names `subject`, `name` "ChunkLoadError" for a host element to recognise and
 * the browser's error as `cause`, and is forgotten, so the next ask tries the browser again rather
 * than replaying the cached failure.
 *
 * `load` keeps its `import()` literal, so the bundler still splits the chunk off.
 */
export function lazyChunk<M>(subject: string, load: () => Promise<M>): () => Promise<M> {
  let pending: Promise<M> | undefined;
  return () => {
    if (!pending) {
      const attempt = load().catch((error: unknown): never => {
        throw Object.assign(new Error(`${subject} could not be loaded: ${messageOf(error)}`), { name: "ChunkLoadError", cause: error });
      });
      attempt.catch(() => {
        if (pending === attempt) {
          pending = undefined;
        }
      });
      pending = attempt;
    }
    return pending;
  };
}
