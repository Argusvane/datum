import { kernelRegexTooDeep } from "../expressions/compile.js";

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
