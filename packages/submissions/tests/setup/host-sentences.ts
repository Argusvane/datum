import { readFileSync } from "node:fs";
import type { WireResponse } from "../../src/index.js";

/** A row of "What a host says with a code" on the codes page: status, code, sentence. */
const ROW = /^\| (\d{3}) \| `([^`]+)` \| (.+) \|$/gm;

/** The sentence the codes page gives each status and code, keyed `"404 form.notFound"`. */
export const HOST_SENTENCES: ReadonlyMap<string, string> = new Map(
  [...readFileSync(new URL("../../../../site/docs/codes.md", import.meta.url), "utf8").matchAll(ROW)].map(
    ([, status, code, sentence]) => [`${status} ${code}`, sentence!]
  )
);

/** The whole answer of a refusal: its status, its code and the codes page's sentence for the two. */
export function refused(status: number, code: string): WireResponse {
  const message = HOST_SENTENCES.get(`${status} ${code}`);
  if (message === undefined) {
    throw new Error(`site/docs/codes.md has no sentence for ${status} ${code}`);
  }
  return { status, body: { errors: [{ code, message }] } };
}
