// What the CI workflows and Maven's own settings must keep: every merge is tested, and a download failure is ridden out.
// Run: node --test integrations/jvm/scripts/tests
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const read = (path) => readFileSync(join(REPO, path), "utf8");

/** The workflow's own `concurrency:` block. */
const concurrency = (path) => /^concurrency:\n((?: {2}.*\n)+)/m.exec(read(path))?.[1] ?? "";

test("ci.yml and jvm.yml give every push its own concurrency group; a pull request keeps one", () => {
  const ci = concurrency(".github/workflows/ci.yml");
  assert.match(
    ci,
    /group: ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.event\.pull_request\.number \|\| github\.sha \}\}/
  );
  assert.match(ci, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  assert.match(
    concurrency(".github/workflows/jvm.yml"),
    /group: jvm-\$\{\{ github\.event\.pull_request\.number \|\| github\.sha \}\}/
  );
});

test("Maven retries a rate limit and a gateway failure", () => {
  const options = read("integrations/jvm/.mvn/maven.config").trim().split("\n");
  assert.deepEqual(options, [
    "-Daether.transport.http.retryHandler.count=8",
    "-Daether.transport.http.retryHandler.serviceUnavailable=429,502,503,504"
  ]);
});

test("release-maven.yml gives the build of any tag the same retries", () => {
  const workflow = read(".github/workflows/release-maven.yml");
  const given = /MAVEN_ARGS: >-\n((?: {12}.*\n)+)/.exec(workflow)?.[1].trim().split(/\s+/);
  assert.deepEqual(given, read("integrations/jvm/.mvn/maven.config").trim().split("\n"));
});

test("jvm.yml saves the Maven downloads after a later failure, only when the reactor built", () => {
  const workflow = read(".github/workflows/jvm.yml");
  assert.match(workflow, /- name: Build and test the reactor\n {8}id: reactor\n/);
  const condition = /- name: Save the Maven downloads\n {8}if: (.+)\n/.exec(workflow)?.[1] ?? "";
  for (const part of [
    "always()",
    "steps.reactor.outcome == 'success'",
    "github.ref == 'refs/heads/main'",
    "steps.maven-cache.outputs.cache-hit != 'true'"
  ]) {
    assert.ok(condition.split(" && ").includes(part), `${part} is not in: ${condition}`);
  }
});
