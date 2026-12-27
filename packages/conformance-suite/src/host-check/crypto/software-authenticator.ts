import { createHash, randomBytes, webcrypto } from "node:crypto";

import { canonicalJson, type JsonValue } from "../json.js";

/**
 * A software passkey for tests, never for a person (the Java kit's SoftwareAuthenticator): it answers a registration and
 * an assertion as a browser's `create()` and `get()` do, on Node's WebCrypto and with no browser, so the cases can
 * register a passkey with the host under test and sign with it.
 *
 * An ES256 key, a random credential id, attestation "none". The key and the id are new for each passkey, because a host
 * refuses a key it has seen before (409 `passkey.exists`); the flags, the counter and the times are what the case sets.
 */
export const ES256 = -7;

/** Bits of the authenticator data's flags byte (WebAuthn 6.1). */
export const PRESENT = 0x01;
export const VERIFIED = 0x04;
export const BACKUP_ELIGIBLE = 0x08;
export const BACKED_UP = 0x10;
const ATTESTED = 0x40;
/** A synced passkey whose person was verified. */
const USUAL = PRESENT | VERIFIED | BACKUP_ELIGIBLE | BACKED_UP;

/**
 * What a ceremony says other than it should. An assertion's unsigned members beside it (`origin`, `rpId`) stay the
 * passkey's own: a host that reads those labels, and not the signed bytes, sees nothing wrong.
 */
export interface Overrides {
  origin?: string;
  rpId?: string;
  type?: string;
  crossOrigin?: boolean;
  topOrigin?: string;
  /** The flags byte, without the attested-data bit a registration adds. */
  flags?: number;
}

export interface SignOptions extends Overrides {
  scope: string;
  placement: string;
  /** The words signed with the answers; "" for none. */
  statement: string;
  /** When the signature says it was made, in milliseconds. */
  at?: number;
}

const sha256 = (bytes: Uint8Array | string): Buffer => createHash("sha256").update(bytes).digest();
const base64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

/** CBOR (RFC 8949) for what a "none" attestation and a COSE key hold: integers, text, bytes and maps. */
function cbor(value: number | string | Uint8Array | Map<number | string, unknown>): Buffer {
  const head = (major: number, argument: number): Buffer => {
    if (argument < 24) return Buffer.of((major << 5) | argument);
    if (argument < 0x100) return Buffer.of((major << 5) | 24, argument);
    return Buffer.of((major << 5) | 25, argument >> 8, argument & 0xff);
  };
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === "string") return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value]);
  const members = [...value].flatMap(([key, member]) => [cbor(key), cbor(member as Parameters<typeof cbor>[0])]);
  return Buffer.concat([head(5, value.size), ...members]);
}

/** WebCrypto's `r || s` as the DER an authenticator answers. */
function derSignature(raw: Uint8Array): Buffer {
  const integer = (bytes: Uint8Array): Buffer => {
    const first = bytes.findIndex((byte) => byte !== 0);
    const body = Buffer.from(bytes.subarray(first === -1 ? bytes.length - 1 : first));
    const positive = (body[0] as number) & 0x80 ? Buffer.concat([Buffer.of(0), body]) : body;
    return Buffer.concat([Buffer.of(0x02, positive.length), positive]);
  };
  const both = Buffer.concat([integer(raw.subarray(0, 32)), integer(raw.subarray(32))]);
  return Buffer.concat([Buffer.of(0x30, both.length), both]);
}

export class SoftwareAuthenticator {
  /** The signature counter of the last assertion; each one adds to it first. 0 keeps none. */
  counter: number;
  /** The user handle of the last registration, base64url. */
  userHandle = "";

  private constructor(
    private readonly rpId: string,
    private readonly origin: string,
    private readonly privateKey: webcrypto.CryptoKey,
    /** The public key, SPKI in base64, as a host lists it. */
    readonly publicKey: string,
    private readonly coseKey: Uint8Array,
    private readonly credentialId: Uint8Array,
    counter: number
  ) {
    this.counter = counter;
  }

  /** A new passkey; one that does not count reports 0 each time, as many synced passkeys do. */
  static async create(rpId: string, origin: string, counts = true): Promise<SoftwareAuthenticator> {
    const { subtle } = webcrypto;
    const keys = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const point = new Uint8Array(await subtle.exportKey("raw", keys.publicKey));
    const cose = new Map<number, number | Uint8Array>([
      [1, 2],
      [3, ES256],
      [-1, 1],
      [-2, point.subarray(1, 33)],
      [-3, point.subarray(33)]
    ]);
    const spki = Buffer.from(await subtle.exportKey("spki", keys.publicKey)).toString("base64");
    return new SoftwareAuthenticator(rpId, origin, keys.privateKey, spki, cbor(cose), randomBytes(16), counts ? 1 : 0);
  }

  /** The credential id, base64url. */
  get id(): string {
    return base64Url(this.credentialId);
  }

  /** The same key under another credential id. */
  withCredentialId(id: string): SoftwareAuthenticator {
    const bytes = Buffer.from(id, "base64url");
    const copy = new SoftwareAuthenticator(
      this.rpId,
      this.origin,
      this.privateKey,
      this.publicKey,
      this.coseKey,
      bytes,
      this.counter
    );
    copy.userHandle = this.userHandle;
    return copy;
  }

  private authenticatorData(over: Overrides, flags: number, count: number, attested: Uint8Array): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(count);
    return Buffer.concat([sha256(over.rpId ?? this.rpId), Buffer.of(flags), counter, attested]);
  }

  private clientData(type: string, challenge: string, over: Overrides): Buffer {
    const { crossOrigin = false, topOrigin } = over;
    const members = { type: over.type ?? type, challenge, origin: over.origin ?? this.origin, crossOrigin };
    return Buffer.from(JSON.stringify(topOrigin === undefined ? members : { ...members, topOrigin }));
  }

  /** The credential a page posts for a registration challenge: the engine's `registerCredential()` record. */
  register(challenge: string, userHandle: string, over: Overrides = {}): Record<string, JsonValue> {
    this.userHandle = userHandle;
    const length = Buffer.of(this.credentialId.length >> 8, this.credentialId.length & 0xff);
    const attested = Buffer.concat([Buffer.alloc(16), length, this.credentialId, this.coseKey]);
    const flags = over.flags ?? USUAL;
    const authenticatorData = this.authenticatorData(over, flags | ATTESTED, 0, attested);
    const attestation = new Map<string, unknown>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", authenticatorData]
    ]);
    return {
      id: this.id,
      name: "Kit passkey",
      publicKey: this.publicKey,
      algorithm: ES256,
      transports: ["internal", "hybrid"],
      signCount: 0,
      flags: {
        userVerified: (flags & VERIFIED) !== 0,
        backupEligible: (flags & BACKUP_ELIGIBLE) !== 0,
        backedUp: (flags & BACKED_UP) !== 0
      },
      createdAt: new Date().toISOString(),
      userHandle,
      response: {
        clientDataJSON: base64Url(this.clientData("webauthn.create", challenge, over)),
        authenticatorData: base64Url(authenticatorData),
        attestationObject: base64Url(cbor(attestation)),
        transports: ["internal", "hybrid"]
      }
    };
  }

  /** An assertion over a challenge (base64url), as the engine's `requestAssertion()` archives it. */
  async assertion(challenge: string, over: Overrides = {}, at = Date.now()): Promise<Record<string, JsonValue>> {
    if (this.counter > 0) this.counter += 1;
    const authenticatorData = this.authenticatorData(over, over.flags ?? USUAL, this.counter, new Uint8Array());
    const clientData = this.clientData("webauthn.get", challenge, over);
    const signed = Buffer.concat([authenticatorData, sha256(clientData)]);
    const raw = await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.privateKey, signed);
    return {
      credentialId: this.id,
      authenticatorData: base64Url(authenticatorData),
      clientDataJSON: base64Url(clientData),
      signature: base64Url(derSignature(new Uint8Array(raw))),
      userHandle: this.userHandle,
      publicKey: this.publicKey,
      algorithm: ES256,
      rpId: this.rpId,
      origin: this.origin,
      signedAt: new Date(at).toISOString()
    };
  }

  /**
   * An envelope signed as the form page signs it: the challenge is the SHA-256 of the canonical text of
   * `{document: <the scoped part>, form: {id, version}, statement}`; the signature goes into the envelope, or beside it
   * in a wrapper.
   */
  async sign(envelope: Record<string, JsonValue>, options: SignOptions): Promise<Record<string, JsonValue>> {
    const { scope, placement, at = Date.now() } = options;
    const statement = options.statement === "" ? null : options.statement;
    const submission = envelope["submission"] as Record<string, JsonValue>;
    const part = { values: submission["values"], submission }[scope] ?? envelope;
    const { form } = envelope["versionContext"] as { form: { id: string; version: string } };
    const signedFor = { id: form.id, version: form.version };
    const challenge = base64Url(sha256(canonicalJson({ document: part, form: signedFor, statement })));
    const webauthn = await this.assertion(challenge, options, at);
    const format = { scope, placement, digest: "sha-256", canonicalization: "jcs" };
    const signature: JsonValue = {
      participantId: "submitter",
      algorithm: "webauthn-es256",
      signature: webauthn["signature"] as string,
      signedAt: at,
      format,
      ...(statement !== null ? { statement } : {}),
      webauthn
    };
    return placement === "wrapper"
      ? { format, payload: envelope, signatures: [signature] }
      : { ...envelope, signatures: [signature] };
  }
}
