import { sha256 } from "@argusvane/datum-engine";

import { bytesToHex } from "../digest.js";

/**
 * One use of a passkey's key: the replay guard's row. A passkey assertion signs the hash of a
 * document with no server nonce, so the same signed document could be posted twice; each stored
 * signature's digest is kept under the SHA-256 of the key that made it (its SPKI), never under a
 * credential id, which is a label a copy repeats and a key registered again under another id
 * would change.
 */
export interface SignatureUse {
  /** SHA-256 (lowercase hex) of the key's SPKI bytes. */
  keySha256: string;
  /** SHA-256 (lowercase hex) of the signed text: the signature's WebAuthn challenge. */
  digest: string;
  /** The credential that signed, for the record. */
  credentialId: string;
  /** The record the use was stored with. */
  submission: string;
  /** The signature counter the assertion carried. */
  signCount: number;
  /** When it was recorded (ISO 8601): with the key, digest and count, what {@link SignatureUseStore.release} matches by. */
  at: string;
}

/**
 * What {@link SignatureUseStore.record} did: `recorded` (claimed, and the key's counter moved),
 * `replay` (this key signed this digest before), `counter` (the key's counter is already at or
 * past this signature's, and one of them is not 0) or `revoked` (the passkey was revoked or removed
 * since it was looked up: for a store that keeps the passkeys too, and so can tell in the same step).
 */
export type SignatureUseOutcome = "recorded" | "replay" | "counter" | "revoked";

/**
 * The digests each key has signed on this server, and each key's counter: the replay guard
 * (the JVM host's `PasskeyUseStore`, with the counter kept per key here, since the Node
 * service's credential lookup holds none). The rules:
 *
 * - a digest a key signed before is a replay;
 * - a counter must go up, unless it and the one recorded are both 0 (an authenticator that
 *   keeps no counter): one at or below the last recorded, when either is not 0, is `counter`
 *   (the passkey may have been copied).
 *
 * {@link record} is one atomic step: claim (key, digest) and move the key's counter, or do
 * neither. A store shared by several processes must hold that across all of them (a unique key on
 * (keySha256, digest) and a conditional counter update in one transaction). Uses are kept for
 * ever: a replay guard must outlive the key it guards. Every method may answer synchronously or
 * with a promise.
 */
export interface SignatureUseStore {
  /** The use of this key over this digest, when it signed it before. */
  find(keySha256: string, digest: string): SignatureUse | undefined | Promise<SignatureUse | undefined>;
  /** The highest counter recorded for this key; `undefined` (read as 0) when it has none. */
  counter(keySha256: string): number | undefined | Promise<number | undefined>;
  /** Claims the digest and moves the counter, as one step. */
  record(use: SignatureUse): SignatureUseOutcome | Promise<SignatureUseOutcome>;
  /**
   * Gives back a use {@link record} recorded, for a record that was not stored after all: the
   * claim is removed (only this use's) and the counter goes back to the value the use replaced,
   * only while it still is this use's count.
   */
  release(use: SignatureUse): void | Promise<void>;
}

/** Whether a counter fails the rule: at or below the recorded one, when either is not 0. */
export function counterWentBack(signCount: number, recorded: number | undefined): boolean {
  const last = recorded ?? 0;
  return (signCount > 0 || last > 0) && signCount <= last;
}

/**
 * {@link SignatureUseStore} in this process's memory: a single instance, and tests. A service
 * that runs on several processes, or keeps its records past a restart, hands in a store over
 * its database.
 */
export class InMemorySignatureUseStore implements SignatureUseStore {
  private readonly uses = new Map<string, { use: SignatureUse; replaced: number | undefined }>();
  private readonly counters = new Map<string, number>();

  private static key(keySha256: string, digest: string): string {
    return `${keySha256}|${digest}`;
  }

  find(keySha256: string, digest: string): SignatureUse | undefined {
    const held = this.uses.get(InMemorySignatureUseStore.key(keySha256, digest));
    return held === undefined ? undefined : { ...held.use };
  }

  counter(keySha256: string): number | undefined {
    return this.counters.get(keySha256);
  }

  record(use: SignatureUse): SignatureUseOutcome {
    const key = InMemorySignatureUseStore.key(use.keySha256, use.digest);
    if (this.uses.has(key)) {
      return "replay";
    }
    const replaced = this.counters.get(use.keySha256);
    if (counterWentBack(use.signCount, replaced)) {
      return "counter";
    }
    this.uses.set(key, { use: { ...use }, replaced });
    this.counters.set(use.keySha256, use.signCount);
    return "recorded";
  }

  release(use: SignatureUse): void {
    const key = InMemorySignatureUseStore.key(use.keySha256, use.digest);
    const held = this.uses.get(key);
    if (
      held === undefined ||
      held.use.credentialId !== use.credentialId ||
      held.use.at !== use.at ||
      held.use.signCount !== use.signCount
    ) {
      return;
    }
    this.uses.delete(key);
    if (this.counters.get(use.keySha256) === use.signCount) {
      if (held.replaced === undefined) {
        this.counters.delete(use.keySha256);
      } else {
        this.counters.set(use.keySha256, held.replaced);
      }
    }
  }
}

/** The bytes of a key written in base64 or base64url; `undefined` when it is neither. */
function keyBytes(text: string): Uint8Array | undefined {
  const normal = text.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (normal.length === 0 || !/^[A-Za-z0-9+/]*$/.test(normal) || normal.length % 4 === 1) {
    return undefined;
  }
  try {
    const binary = atob(normal + "=".repeat((4 - (normal.length % 4)) % 4));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/**
 * SHA-256 (hex) of a registered key: of its SPKI bytes when the text is base64 or base64url
 * (the same key written either way is one key), else of the text itself.
 */
export function keySha256Of(publicKey: string): string {
  return bytesToHex(sha256(keyBytes(publicKey) ?? new TextEncoder().encode(publicKey)));
}

/** SHA-256 (hex) of a signed text. */
export function signedDigestOf(text: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(text)));
}
