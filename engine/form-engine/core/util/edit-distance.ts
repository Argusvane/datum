/**
 * How far apart two short strings are, for the "did you mean" suggestions that offer the nearest
 * known key or name to one that is misspelt.
 *
 * This module imports nothing, so every layer can reach it.
 */

/**
 * The Levenshtein distance between `a` and `b`: how many one-character insertions, deletions
 * and substitutions turn one into the other. Characters are compared as UTF-16 code units and
 * case counts, so a caller that wants case ignored lower-cases both first. The work grows with
 * the product of the lengths: meant for keys and names, not for prose.
 */
export function editDistance(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  if (a.length === 0 || b.length === 0) {
    return Math.max(a.length, b.length);
  }
  let previous: number[] = [];
  for (let at = 0; at <= b.length; at += 1) {
    previous.push(at);
  }
  for (let row = 1; row <= a.length; row += 1) {
    const current: number[] = [row];
    for (let column = 1; column <= b.length; column += 1) {
      const cost = a.charCodeAt(row - 1) === b.charCodeAt(column - 1) ? 0 : 1;
      current.push(
        Math.min(
          (previous[column] as number) + 1,
          (current[column - 1] as number) + 1,
          (previous[column - 1] as number) + cost
        )
      );
    }
    previous = current;
  }
  return previous[b.length] as number;
}
