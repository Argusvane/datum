/**
 * A design-system file that could not be had (`AssetLoadError`), and the checks every loader runs
 * on an address before it fetches: its integrity is a digest, it is an address at all, and the
 * base a relative one is read against (`assets.ts` re-exports the error).
 */
// ── Errors ─────────────────────────────────────────────────────────────────────────────────

/** A design-system file that could not be had, with its address when there is one. */
export class AssetLoadError extends Error {
  readonly url: string | undefined;

  constructor(message: string, url?: string) {
    super(message);
    this.name = "AssetLoadError";
    this.url = url;
  }
}

/** Integrity is a list of `sha256-`/`sha384-`/`sha512-` digests; anything else would be checked against nothing. */
const INTEGRITY = /^\s*(?:sha(?:256|384|512)-[A-Za-z0-9+/_-]+={0,2}(?:\?\S*)?\s*)+$/;

export function checkedIntegrity(integrity: string | undefined, what: string, address: string): string | undefined {
  if (integrity !== undefined && !INTEGRITY.test(integrity)) {
    throw new AssetLoadError(
      `${what} ${address} names integrity "${integrity}", which is not a sha256, sha384 or sha512 digest.`,
      address
    );
  }
  return integrity;
}

export function absolute(url: string, base: string): string {
  try {
    return new URL(url, base).href;
  } catch {
    throw new AssetLoadError(`"${url}" is not an address.`, url);
  }
}

export function documentBase(doc: Document | undefined): string {
  return doc?.baseURI ?? (typeof document !== "undefined" ? document.baseURI : "about:blank");
}
