// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { attributeOriginProblem } from "../src/support.js";

/*
 * fetch() refuses a URL that carries a user name or password before sending anything, so the
 * redirect probe could not ask about one; markup never names such a URL, even on the page's origin.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

describe("an origin-bound attribute naming a URL with credentials", () => {
  it("is refused although the URL keeps the page's origin", () => {
    const host = document.createElement("datum-form");
    document.body.append(host);
    const own = new URL(document.location.href);
    for (const userinfo of ["u:p@", "u@", ":p@"]) {
      const url = `${own.protocol}//${userinfo}${own.host}/go?to=https://evil.example/m.js`;
      expect(new URL(url).origin).toBe(own.origin);
      expect(attributeOriginProblem(host, "wasm", "wasmModule", url)).toMatch(/user name or password/);
    }
    expect(attributeOriginProblem(host, "wasm", "wasmModule", `${own.origin}/datum-wasm.js`)).toBeUndefined();
  });
});
