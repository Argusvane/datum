// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { adoptInto, resetAssetCaches } from "../../form-engine/render/live/assets.js";

/*
 * A design-system stylesheet served through a redirect (a CDN's `latest` alias, a versionless
 * path) resolves its relative @imports and url()s against the address the response came from
 * (`Response.url`), as a browser's own <link> does, not against the address asked for.
 */

const bodies: Record<string, { url: string; body: string }> = {
  "https://cdn.example/ds/latest.css": {
    url: "https://cdn.example/ds/1.7.0/ds.css",
    body: '@import "parts.css";\n.x { background: url(img/a.png); }'
  },
  "https://cdn.example/ds/1.7.0/parts.css": { url: "https://cdn.example/ds/1.7.0/parts.css", body: ".p{color:red}" },
  "https://cdn.example/ds/parts.css": { url: "https://cdn.example/ds/parts.css", body: ".WRONG{color:blue}" }
};
const asked: string[] = [];

beforeEach(() => {
  resetAssetCaches();
  asked.length = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    const hit = bodies[url];
    if (!hit) {
      return { ok: false, status: 404, url, redirected: false, text: async () => "" };
    }
    return { ok: true, status: 200, url: hit.url, redirected: hit.url !== url, text: async () => hit.body };
  });
});
afterEach(() => vi.unstubAllGlobals());

it("resolves a redirected sheet's relative addresses against where it was served from", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  const adopted = await adoptInto(
    root,
    { stylesheets: [{ url: "https://cdn.example/ds/latest.css" }] },
    { bindingId: "redir" }
  );
  const css = adopted.sheets.flatMap((s) => Array.from(s.cssRules, (r) => r.cssText)).join("\n");
  expect(asked).toContain("https://cdn.example/ds/1.7.0/parts.css");
  expect(asked).not.toContain("https://cdn.example/ds/parts.css");
  expect(css).toContain(".p");
  expect(css).not.toContain(".WRONG");
  expect(css).toContain("https://cdn.example/ds/1.7.0/img/a.png");
  adopted.release();
});
