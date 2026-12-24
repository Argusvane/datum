#!/usr/bin/env node
// Refuses to publish a distribution when the index already holds a file of the same name with another SHA-256. The publish
// jobs of release-fastapi.yml run it before their uploads: a re-run skips the files the index holds, so each of those must
// be byte for byte the file in hand. A file the index does not hold passes. A network error, 408, 429 or a status of 500 or
// more is asked again, as fetch-runtime.mjs does.
//
//   node integrations/fastapi/scripts/index-check.mjs --index https://pypi.org --dist <dir>
//
// --dist is searched, with its folders, for wheels and sdists. Nothing is uploaded or written.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { ATTEMPTS, isPassing, retryDelayMs } from "./fetch-runtime.mjs";

/** The project and version a wheel or sdist file name states, or undefined for any other file. */
export const releaseOf = (file) => {
  const match = /^([^-]+)-([^-]+)-.+\.whl$/.exec(file) ?? /^([^-]+)-(.+)\.tar\.gz$/.exec(file);
  return match ? { project: match[1].replaceAll("_", "-"), version: match[2] } : undefined;
};

/** The wheels and sdists under `dir`. */
export const distributions = (dir) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((path) => releaseOf(basename(path)) !== undefined)
    .sort()
    .map((path) => join(dir, path));

/** The files the index lists at `url`, none for a 404. Throws on any other failure, a passing one after ATTEMPTS tries. */
const heldAt = async (url, fetchImpl, wait) => {
  for (let attempt = 1; ; attempt += 1) {
    let retryAfter;
    let retry = true;
    let last;
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
      if (response.status === 200) {
        return (await response.json()).urls;
      }
      await response.body?.cancel();
      if (response.status === 404) {
        return [];
      }
      retry = isPassing(response.status);
      retryAfter = response.headers.get("retry-after");
      last = new Error(`HTTP ${response.status}`);
    } catch (error) {
      last = error;
    }
    if (!retry || attempt === ATTEMPTS) {
      const tried = `after ${attempt} attempt${attempt === 1 ? "" : "s"}`;
      throw new Error(`${url}: ${last.message} (${tried})`, { cause: last });
    }
    const delay = retryDelayMs(attempt, retryAfter);
    console.warn(`index-check: ${url}: ${last.message}; asking again in ${delay} ms.`);
    await wait(delay);
  }
};

/** What differs between `files` and the index at `index`; throws when the index cannot be asked. `wait` is for the tests. */
export const differences = async (files, index, fetchImpl = fetch, wait = sleep) => {
  const problems = [];
  const answers = new Map();
  for (const path of files) {
    const file = basename(path);
    const { project, version } = releaseOf(file);
    const url = `${index}/pypi/${project}/${version}/json`;
    if (!answers.has(url)) {
      answers.set(url, await heldAt(url, fetchImpl, wait));
    }
    const held = answers.get(url).find((entry) => entry.filename === file);
    const local = createHash("sha256").update(readFileSync(path)).digest("hex");
    if (held !== undefined && held.digests.sha256 !== local) {
      problems.push(`${file}: the index holds SHA-256 ${held.digests.sha256}, this run built ${local}`);
    }
  }
  return problems;
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  const valueOf = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const index = valueOf("--index");
  const dist = valueOf("--dist");
  const fail = (message) => {
    console.error(`index-check: ${message}`);
    process.exit(1);
  };
  if (index === undefined || dist === undefined) {
    fail("--index <url> and --dist <dir> are required.");
  }
  const files = distributions(dist);
  if (files.length === 0) {
    fail(`${dist} holds no wheel and no sdist.`);
  }
  const problems = await differences(files, index).catch((error) => fail(`could not ask the index: ${error.message}`));
  if (problems.length > 0) {
    fail(
      `not publishing; a published file cannot be replaced:\n  - ${problems.join("\n  - ")}\nUse "Re-run failed jobs", which keeps the files of the first build, or release a new version.`
    );
  }
  console.log(`index-check: ${files.length} files, none differs from what ${index} holds.`);
}
