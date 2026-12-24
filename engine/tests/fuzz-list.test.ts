import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The nightly fuzz run (`test:fuzz`) lists its files by hand; a seeded suite left off it only ever runs with one seed.

const root = join(__dirname, "..");

describe("test:fuzz", () => {
  it("runs every test file that takes its seed from fuzz-seed", () => {
    const script: string = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts["test:fuzz"];
    const filters = script.split(/\s+/).filter((word) => word.startsWith("tests/"));
    const seeded = readdirSync(join(root, "tests"), { recursive: true, encoding: "utf8" })
      .map((path) => `tests/${path.replaceAll("\\", "/")}`)
      .filter((path) => path.endsWith(".test.ts"))
      .filter((path) => /from "(\.\.?\/)+fuzz-seed\.js"/.test(readFileSync(join(root, path), "utf8")));
    expect(seeded.length).toBeGreaterThan(10);
    expect(seeded.filter((path) => !filters.some((filter) => path.includes(filter)))).toEqual([]);
  });
});
