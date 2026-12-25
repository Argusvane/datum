/** How long `until` waits, in wall time: far longer than any wait needs, so a loaded machine has room. */
const WAIT_MS = 10_000;

/**
 * Polls `check` until it returns something truthy, and gives that back. A `check` that throws is
 * tried again; when the time is up the error its last try threw is thrown, or, when that try only
 * returned nothing, one that names `what`.
 */
export async function until<T>(
  check: () => T | null | undefined | false,
  what = "the condition"
): Promise<NonNullable<T>> {
  const started = Date.now();
  let lastError: unknown;
  for (;;) {
    try {
      const value = check();
      if (value) {
        return value;
      }
      lastError = undefined;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() - started > WAIT_MS) {
      throw lastError instanceof Error ? lastError : new Error(`until(): timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
