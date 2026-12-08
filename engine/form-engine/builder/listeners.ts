/**
 * A list of callbacks told about one kind of change. It is a set: the same function added twice
 * is told once, and taken off by either of the functions `add` returned. Whether the change is
 * worth telling (a signature compared with the last one told) is the caller's to decide before
 * {@link Listeners.notify}.
 */
export class Listeners<A extends unknown[] = []> {
  private readonly listeners = new Set<(...args: A) => void>();

  /** Adds `listener`; the function returned takes it off again. */
  public add(listener: (...args: A) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Tells every listener, over a copy: one that adds or removes a listener while being told
   * changes the next telling, not this one.
   */
  public notify(...args: A): void {
    for (const listener of [...this.listeners]) {
      listener(...args);
    }
  }

  /**
   * Takes every listener off. A function `add` returned before stays harmless: it takes off
   * nothing, or the same function added again since. A telling under way finishes over the copy
   * it took, so a listener that clears while being told does not stop the others of that telling.
   */
  public clear(): void {
    this.listeners.clear();
  }

  /** How many listeners there are. */
  public get size(): number {
    return this.listeners.size;
  }
}
