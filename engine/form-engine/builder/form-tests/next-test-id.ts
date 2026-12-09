/** The smallest `test-<n>` not among `ids` (no randomness, no clock). */
export function nextTestId(ids: readonly string[]): string {
  const taken = new Set(ids);
  let n = 1;
  while (taken.has(`test-${n}`)) {
    n += 1;
  }
  return `test-${n}`;
}
