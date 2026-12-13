import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Work the renderer decides now and runs later (a print built after its chunk loads, a build
 * drawn once its data sources answer, a file written once it is stored) is held through
 * core/util/held.ts, as the builder's is: a ticket names the facts it was decided against and is
 * asked before the work runs. This scan keeps a hand-rolled run counter from coming back.
 */

const render = join(import.meta.dirname, "..", "..", "form-engine", "render");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return sources(path);
    }
    return name.endsWith(".ts") && !name.endsWith(".d.ts") ? [path] : [];
  });
}

/** A line that is a comment (doc comment, line comment): its words are not code. */
const commentLine = (line: string): boolean => /^\s*(\/\/|\/\*|\*)/.test(line);

describe("held work in the renderer", () => {
  it("compares no hand-rolled run counter after a wait: it holds a ticket on it", () => {
    // The capture gives a hand-rolled counter away: `const mine = ++token;`,
    // `const generation = memory.generation;`, `const run = (runs += 1);`.
    const counter =
      /\bconst \w+ = (?:\w+\.)*(?:token|generation|\w*(?:Token|Generation|Request|Turn))\s*;|= \+\+[\w.]+|= \([\w.]+ \+= 1\)/;
    const found: string[] = [];
    for (const file of sources(render)) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (!commentLine(line) && counter.test(line)) {
            found.push(`${relative(render, file)}:${index + 1}: ${line.trim()}`);
          }
        });
    }
    expect(
      found,
      "hold the counter with `const ticket = hold(newest(owner, slot))` and ask `ticket()` after the wait (core/util/held.ts)"
    ).toEqual([]);
  });
});
