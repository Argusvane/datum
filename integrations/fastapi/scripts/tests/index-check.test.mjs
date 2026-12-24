// The comparison the publish jobs make before a re-run skips what the index already holds.
// Run: node --test integrations/fastapi/scripts/tests
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { differences, distributions, releaseOf } from "../index-check.mjs";

const sha = (text) => createHash("sha256").update(text).digest("hex");

test("releaseOf reads the project and version of a wheel and an sdist", () => {
  const expected = { project: "argusvane-datum-core", version: "1.2.3" };
  assert.deepEqual(releaseOf("argusvane_datum_core-1.2.3-py3-none-any.whl"), expected);
  assert.deepEqual(releaseOf("argusvane_datum_core-1.2.3.tar.gz"), expected);
  assert.equal(releaseOf("argusvane_datum_core-1.2.3.tar.gz.publish.attestation"), undefined);
});

test("a held file must have the local SHA-256; a file the index lacks passes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "index-check-"));
  try {
    mkdirSync(join(dir, "dist-a"));
    const wheel = "a-1.0.0-py3-none-any.whl";
    writeFileSync(join(dir, "dist-a", wheel), "wheel");
    writeFileSync(join(dir, "dist-a", "a-1.0.0.tar.gz"), "sdist");
    const files = distributions(dir);
    assert.equal(files.length, 2);
    const asked = [];
    const holding = (digest) => async (url) => {
      asked.push(url);
      return new Response(JSON.stringify({ urls: [{ filename: wheel, digests: { sha256: digest } }] }));
    };
    assert.deepEqual(await differences(files, "https://index", holding(sha("wheel"))), []);
    assert.deepEqual(asked, ["https://index/pypi/a/1.0.0/json"]);
    assert.match((await differences(files, "https://index", holding(sha("other")))).join(), /^a-1\.0\.0-py3.*holds/);
    assert.deepEqual(await differences(files, "https://index", async () => new Response("", { status: 404 })), []);

    const waited = [];
    const wait = async (ms) => void waited.push(ms);
    const answering = (statuses) => async (url) => {
      const status = statuses.shift();
      return status === 200 ? holding(sha("other"))(url) : new Response("", { status });
    };
    assert.match((await differences(files, "https://index", answering([503, 429, 200]), wait)).join(), /holds/);
    assert.deepEqual(waited, [1000, 2000]);
    await assert.rejects(differences(files, "https://index", answering([503, 503, 503, 503]), wait), /503.*4 attempts/);
    await assert.rejects(differences(files, "https://index", answering([403]), wait), /403.*1 attempt\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
