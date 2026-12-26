import { hostCase, type CapabilityModule, type CaseContext } from "../case.js";
import {
  check,
  expectCacheDirective,
  expectContains,
  expectEqual,
  expectHeadOf,
  expectHeader,
  expectSha256Tag,
  expectStatus,
  textAt
} from "../expect.js";
import { isRecord, path } from "../json.js";
import { ASSETS_ROUTE, REACHABLE } from "../preflight.js";

/**
 * AST: story two's browser half (the Java kit's AssetsContract): host.json names the versioned
 * assets base and the API base, the form's bundles are served immutable under the build id, the
 * page glue is served, and the builder's files stay away unless the builder is on (--builder-enabled),
 * by no other spelling either. Over the wire a server may refuse a dot segment itself (400) before
 * Datum sees it; either way nothing is served. The dot-segment spellings go out as written (the
 * client never normalises a path).
 */
async function host(context: CaseContext): Promise<unknown> {
  const reply = await context.http.get(`${context.target.assetsPath}/host.json`);
  expectStatus(reply, 200, "host.json");
  expectCacheDirective(reply, "no-cache", "host.json");
  check(
    reply.mediaType().endsWith("json"),
    () => `host.json: the media type ${JSON.stringify(reply.mediaType())} does not end with json`
  );
  return reply.json();
}

/** Whether `base` (a path, or a URL) leads to `path`: a context path or a proxy's prefix may come before it. */
function leadsTo(base: string, path: string): boolean {
  return base.replace(/\/$/, "").endsWith(path);
}

/** `{default, routes, catalog: [{id, label}]}`, where the default and every route name a catalogue entry. */
function expectBindings(bindings: unknown): void {
  const catalog = path(bindings, "catalog");
  check(Array.isArray(catalog), () => `host.json: bindings.catalog is not a list: ${JSON.stringify(bindings)}`);
  const ids = new Set(catalog.map((entry) => textAt(entry, "id")));
  check(
    catalog.every((entry) => textAt(entry, "id") !== "" && textAt(entry, "label") !== ""),
    () => `host.json: a bindings.catalog entry has no id or no label: ${JSON.stringify(catalog)}`
  );
  const routes = path(bindings, "routes");
  check(isRecord(routes), () => `host.json: bindings.routes is not an object: ${JSON.stringify(bindings)}`);
  for (const named of [path(bindings, "default"), ...Object.values(routes)]) {
    check(
      typeof named === "string" && ids.has(named),
      () => `host.json: bindings names ${JSON.stringify(named)}, which is not in its catalog`
    );
  }
}

async function assetsBase(context: CaseContext): Promise<string> {
  return textAt(await host(context), "assetsBase");
}

export const ASSETS: CapabilityModule = {
  capability: "assets",
  probes: [REACHABLE, ASSETS_ROUTE],
  cases: [
    hostCase({
      id: "AST-01",
      capability: "assets",
      order: 1301,
      oracle: "AssetsContract#hostJsonNamesTheBuildTheAssetsAndTheApi",
      expects:
        "GET <assets>/host.json -> 200 JSON, Cache-Control no-cache: a buildId, an assetsBase ending in /<buildId>, an apiBase that leads to the API path, csrf.headerName, cookieName and metaName, bindings whose default and routes name entries of its catalog (each an id and a label); with passkeys or tsa named, paths.webauthn or paths.tsa leads to that path; HEAD -> 200 with the same media type and Cache-Control",
      async run(context) {
        const json = await host(context);
        const route = `${context.target.assetsPath}/host.json`;
        expectHeadOf(await context.http.send("HEAD", route), await context.http.get(route), "host.json");
        const buildId = textAt(json, "buildId");
        check(buildId.trim() !== "", "host.json: the buildId is blank");
        check(
          textAt(json, "assetsBase").endsWith(`/${buildId}`),
          () => `host.json: assetsBase ${JSON.stringify(textAt(json, "assetsBase"))} does not end with /${buildId}`
        );
        const { target } = context;
        const bases: [string, string, string][] = [["apiBase", textAt(json, "apiBase"), target.apiPath]];
        if (target.capabilities.includes("passkeys"))
          bases.push(["paths.webauthn", textAt(json, "paths", "webauthn"), target.webAuthnPath]);
        if (target.capabilities.includes("tsa"))
          bases.push(["paths.tsa", textAt(json, "paths", "tsa"), target.tsaPath]);
        for (const [name, base, expected] of bases) {
          check(
            leadsTo(base, expected),
            () => `host.json: ${name} is ${JSON.stringify(base)}, which does not lead to ${expected}`
          );
        }
        for (const name of ["headerName", "cookieName", "metaName"]) {
          const value = path(json, "csrf", name);
          check(
            typeof value === "string" && value.trim() !== "",
            () => `host.json: csrf.${name} is ${JSON.stringify(value)}`
          );
        }
        expectBindings(path(json, "bindings"));
      }
    }),
    hostCase({
      id: "AST-02",
      capability: "assets",
      order: 1302,
      oracle: "AssetsContract#theFormsBundlesAreServedImmutableUnderTheBuildId",
      expects:
        "GET <assetsBase>/datum-form.js -> 200 text/javascript, Cache-Control immutable with a max-age of a day or more, a body, and HEAD -> 200 with the same media type and Cache-Control; <assetsBase>/datum-wasm.js -> 200",
      async run(context) {
        const base = await assetsBase(context);
        const form = await context.http.get(`${base}/datum-form.js`);
        expectStatus(form, 200, "datum-form.js");
        expectEqual(form.mediaType(), "text/javascript", "datum-form.js media type");
        expectCacheDirective(form, "immutable", "datum-form.js");
        const maxAge = expectCacheDirective(form, "max-age", "datum-form.js");
        check(Number(maxAge) >= 86_400, () => `datum-form.js: max-age is ${maxAge}, less than a day`);
        check(form.body.length > 0, "datum-form.js: the body is empty");
        expectHeadOf(await context.http.send("HEAD", `${base}/datum-form.js`), form, "datum-form.js");
        expectStatus(await context.http.get(`${base}/datum-wasm.js`), 200, "datum-wasm.js");
      }
    }),
    hostCase({
      id: "AST-03",
      capability: "assets",
      order: 1303,
      oracle: "AssetsContract#theGlueIsServed",
      expects:
        "GET <assets>/datum-host.js -> 200 text/javascript, Cache-Control no-cache, holding DatumHost and If-Match; HEAD -> 200 with the same media type and Cache-Control",
      async run(context) {
        const glue = await context.http.get(`${context.target.assetsPath}/datum-host.js`);
        expectStatus(glue, 200, "datum-host.js");
        expectEqual(glue.mediaType(), "text/javascript", "datum-host.js media type");
        expectCacheDirective(glue, "no-cache", "datum-host.js");
        expectContains(glue.text(), "DatumHost", "datum-host.js");
        expectContains(glue.text(), "If-Match", "datum-host.js");
        const head = await context.http.send("HEAD", `${context.target.assetsPath}/datum-host.js`);
        expectHeadOf(head, glue, "datum-host.js");
      }
    }),
    hostCase({
      id: "AST-04",
      capability: "assets",
      order: 1304,
      oracle: "AssetsContract#theBuildersFilesFollowTheSwitch",
      expects:
        "GET <assetsBase>/datum-builder.js -> 200 with --builder-enabled, else 404; with the builder off, DATUM-BUILDER.JS, datum-builder-not-in-the-list.js and builder-fonts/geist-variable.woff2 -> 404, sub/../datum-builder.js and datum-builder.js%2e -> 400 or 404",
      async run(context) {
        const base = await assetsBase(context);
        const builderOn = context.target.builderEnabled;
        expectStatus(
          await context.http.get(`${base}/datum-builder.js`),
          builderOn ? 200 : 404,
          `datum-builder.js with the builder ${builderOn ? "on" : "off"}`
        );
        if (!builderOn) {
          for (const spelling of [
            "DATUM-BUILDER.JS",
            "datum-builder-not-in-the-list.js",
            "builder-fonts/geist-variable.woff2"
          ]) {
            expectStatus(await context.http.get(`${base}/${spelling}`), 404, spelling);
          }
          for (const spelling of ["sub/../datum-builder.js", "datum-builder.js%2e"]) {
            expectStatus(await context.http.get(`${base}/${spelling}`), [400, 404], spelling);
          }
        }
      }
    }),
    hostCase({
      id: "AST-05",
      capability: "assets",
      order: 1305,
      oracle: "AssetsContract#aWrongBuildIdAndAPathOutOfTheAssetsAreNotFound",
      expects:
        "GET <assets>/nope/datum-form.js and <assetsBase>/datum-tck-no-such-file.js -> 404; <assetsBase>/../manifest.json, /%2e%2e/manifest.json, /sub/../../manifest.json -> 400 or 404",
      async run(context) {
        expectStatus(
          await context.http.get(`${context.target.assetsPath}/nope/datum-form.js`),
          404,
          "a wrong build id"
        );
        const base = await assetsBase(context);
        expectStatus(await context.http.get(`${base}/datum-tck-no-such-file.js`), 404, "a file that does not exist");
        // Over the wire a server may refuse a dot segment itself (400) before Datum sees it; either way nothing is served.
        for (const segment of ["/../manifest.json", "/%2e%2e/manifest.json", "/sub/../../manifest.json"]) {
          expectStatus(await context.http.get(`${base}${segment}`), [400, 404], segment);
        }
      }
    }),
    hostCase({
      id: "AST-06",
      capability: "assets",
      order: 1306,
      oracle: "AssetsContract#aBundlesETagIsItsSha256AndEarnsA304",
      expects:
        "GET <assetsBase>/datum-form.js -> ETag is the SHA-256 of the bytes in quotes; again with If-None-Match: <etag> -> 304, the same ETag, an empty body; with Accept-Encoding: gzip -> the same hash, as a strong or a weak ETag, which earns a 304 too",
      async run(context) {
        const url = `${await assetsBase(context)}/datum-form.js`;
        const form = await context.http.get(url, "visitor", { "Accept-Encoding": "identity" });
        expectStatus(form, 200, "datum-form.js");
        const etag = expectSha256Tag(form, form.body, "datum-form.js");
        const again = await context.http.get(url, "visitor", {
          "Accept-Encoding": "identity",
          "If-None-Match": etag
        });
        expectStatus(again, 304, "If-None-Match");
        expectHeader(again, "ETag", etag, "the 304");
        expectEqual(again.body.length, 0, "the 304's body length");
        // A server may compress only under a weak tag, so either form is right for a request that accepts gzip.
        const gzip = await context.http.get(url, "visitor", { "Accept-Encoding": "gzip" });
        expectStatus(gzip, 200, "Accept-Encoding: gzip");
        const tag = expectHeader(gzip, "ETag", undefined, "Accept-Encoding: gzip");
        expectEqual(tag.replace(/^W\//, ""), etag, "the hash in the ETag with Accept-Encoding: gzip");
        const unchanged = await context.http.get(url, "visitor", { "Accept-Encoding": "gzip", "If-None-Match": tag });
        expectStatus(unchanged, 304, "If-None-Match with Accept-Encoding: gzip");
      }
    })
  ]
};
