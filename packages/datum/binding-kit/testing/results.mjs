// The checks a binding's own script makes, and what they come to: a line per check, a tally, and the
// exit code kit:check reads (0 every check passed, 1 one failed or none ran).
export const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

export const eq = (actual, expected, what) =>
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
  );

/** The results of one script, named `name` in the tally. */
export function createResults(name) {
  const count = { PASS: 0, FAIL: 0, NOTE: 0 };

  /** Records and prints one result: PASS, FAIL, or NOTE for a line that is neither. */
  const say = (status, ...words) => {
    count[status] += 1;
    console.log(`${status.padEnd(5)} ${words.join("  ")}`);
  };
  const failed = (check, error) => say("FAIL", `${check}\n      ${String(error?.message ?? error).split("\n")[0]}`);

  return {
    say,
    /** Runs one check, which fails when `run` throws or rejects. A check that awaits nothing is recorded before this returns. */
    check(check, run) {
      let running;
      try {
        running = run();
      } catch (error) {
        return failed(check, error);
      }
      if (typeof running?.then !== "function") return say("PASS", check);
      return running.then(
        () => say("PASS", check),
        (error) => failed(check, error)
      );
    },
    /** Prints the tally and sets the exit code. */
    finish() {
      console.log(`\n${name}: ${count.PASS} pass, ${count.FAIL} fail${count.NOTE > 0 ? `, ${count.NOTE} note` : ""}`);
      process.exitCode = count.FAIL > 0 || count.PASS === 0 ? 1 : 0;
    }
  };
}
