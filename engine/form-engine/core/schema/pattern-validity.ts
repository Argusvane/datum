import { kernelRegexPatternMax, kernelRegexRisky, kernelRegexTooDeep } from "../expressions/compile.js";

/**
 * Whether a `pattern` is a regular expression this runtime can actually compile. One whose groups
 * nest past the kernel's cap is not: the kernel never compiles it, and `check` refuses it.
 */
export function isValidPattern(pattern: string): boolean {
  if (kernelRegexTooDeep(pattern)) {
    return false;
  }
  try {
    new RegExp(pattern, "u");
    return true;
  } catch {
    return false;
  }
}

/**
 * Why the kernel refuses a field `pattern` as written, if it does: longer than it reads
 * (`"tooLong"`, `component.pattern.tooLong` at Save), groups nested past its cap (`"tooDeep"`,
 * `component.pattern.tooDeep`), or a shape its risk analysis never runs (`"risky"`: under the
 * default policy every non-empty answer then fails). A pattern that does not compile is
 * {@link isValidPattern}'s to report, and answers `undefined` here unless it is too long or deep.
 */
export function patternRefusal(pattern: string): "tooLong" | "tooDeep" | "risky" | undefined {
  if (pattern.length > kernelRegexPatternMax()) {
    return "tooLong";
  }
  if (kernelRegexTooDeep(pattern)) {
    return "tooDeep";
  }
  return kernelRegexRisky(pattern) ? "risky" : undefined;
}
