/** What some tests need beside the installs, and skip without: Playwright's Chromium, or built files (`dist`). */
export type Need = "chromium" | "build";

/**
 * Returns `present`, for a `skipIf`. A CI job that has what the tests need names it in DATUM_TEST_REQUIRES
 * ("chromium", "build", or both with a comma): there a missing one is an error, so the tests cannot skip unseen.
 */
export function available(need: Need, present: boolean, missing: string): boolean {
  const required = (process.env["DATUM_TEST_REQUIRES"] ?? "").split(",").map((name) => name.trim());
  if (!present && required.includes(need))
    throw new Error(`DATUM_TEST_REQUIRES names "${need}", and it is not here: ${missing}`);
  return present;
}
