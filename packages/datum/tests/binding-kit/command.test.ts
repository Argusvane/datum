// @vitest-environment node
// Every kit command reads its options the same way: a usage error prints the usage and exits 2, which check.mjs and CI tell
// apart from an internal error (4).
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KIT, load } from "./load.js";

describe("a kit command's exit code", () => {
  const lines: string[] = [];
  beforeEach(() => {
    lines.length = 0;
    for (const method of ["log", "error"] as const)
      vi.spyOn(console, method).mockImplementation((line: string) => void lines.push(line));
  });
  afterEach(() => vi.restoreAllMocks());

  const COMMANDS = ["check", "equality", "behaviour", "build", "serve", "tokens"];
  const exitOf = async (command: string, ...argv: string[]): Promise<number> =>
    (await load(join(KIT, `${command}.mjs`))).main(argv);

  it.each(COMMANDS)(
    "%s: 2 for an option with no value, an unknown option, no binding and a binding that does not exist",
    async (command) => {
      expect(await exitOf(command, "--binding")).toBe(2);
      expect(lines.join("\n")).toContain("--binding needs a value");
      expect(lines.join("\n")).toMatch(/usage/i);
      expect(await exitOf(command, "--binding", "govuk", "--nonsense")).toBe(2);
      expect(await exitOf(command)).toBe(2);
      expect(await exitOf(command, "--binding", "no-such-binding")).toBe(2);
    }
  );

  it.each(["check", "equality", "behaviour", "serve"])("%s: 2 for a port that is not a number", async (command) => {
    expect(await exitOf(command, "--binding", "govuk", "--port", "abc")).toBe(2);
  });

  it("0 for --help, and for the behaviour suite's --list without a binding", async () => {
    for (const command of COMMANDS) expect(await exitOf(command, "--help")).toBe(0);
    expect(await exitOf("behaviour", "--list")).toBe(0);
    expect(lines.join("\n")).toContain("BF-01");
  });

  it("check: 2 for a step that does not exist", async () => {
    expect(await exitOf("check", "--binding", "govuk", "--only", "nothing")).toBe(2);
    expect(lines.join("\n")).toContain('unknown step "nothing"');
  });
});
