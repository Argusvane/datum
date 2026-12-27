import { createHash, randomBytes, randomUUID } from "node:crypto";

import {
  verifyAssertion,
  verifyRegistration,
  type AssertionVerdict,
  type WebAuthnAssertion,
  type WebAuthnRegistrationResult
} from "@argusvane/datum-engine";
import { counterWentBack } from "@argusvane/datum-submissions";

import { errorEntry } from "./mock-host.js";
import type { ThrottleRule } from "./passkey-throttle.js";

/** A status and the body beside it. */
export type Answer = [status: number, body: unknown];

export const refusal = (status: number, code: string): Answer => [
  status,
  { errors: [{ message: code, ...errorEntry(status, code) }] }
];

/** A rule of the passkey routes, or of a signature, that a test host breaks. */
export type BrokenRule =
  | "lists-removed-passkeys"
  | "lists-everyones-passkeys"
  | "takes-a-token-twice"
  | "believes-the-origin-label"
  | "believes-the-rp-id-label"
  | "counts-refused-signatures"
  | "refuses-a-counter-of-zero"
  | "offers-revoked-passkeys"
  | "looks-at-the-token-first"
  | "offers-any-form-the-passkey"
  | "signs-for-any-form"
  | "takes-late-tokens"
  | ThrottleRule;

/** What a signature must be made for. */
export interface Expected {
  expectedOrigins: readonly string[];
  rpId: string;
}

/** The counter the authenticator signed. */
export const signCountOf = (assertion: Pick<WebAuthnAssertion, "authenticatorData">): number =>
  Buffer.from(assertion.authenticatorData, "base64url").readUInt32BE(33);

/**
 * What the host holds this assertion to: its own origins and relying party. A host that believes the unsigned label beside
 * the signature holds it to whatever was signed, once the label is right.
 */
export function expectedOf(assertion: WebAuthnAssertion, own: Expected, broken: BrokenRule | undefined): Expected {
  if (broken === "believes-the-origin-label" && own.expectedOrigins.includes(assertion.origin)) {
    const signed = JSON.parse(Buffer.from(assertion.clientDataJSON, "base64url").toString()) as { origin: string };
    return { ...own, expectedOrigins: [signed.origin] };
  }
  if (broken === "believes-the-rp-id-label" && assertion.rpId === own.rpId) {
    const signed = Buffer.from(assertion.authenticatorData, "base64url").subarray(0, 32);
    const hash = (id: string): Buffer => createHash("sha256").update(id).digest();
    return { ...own, rpId: [own.rpId, "datum-tck.invalid"].find((id) => hash(id).equals(signed)) ?? own.rpId };
  }
  return own;
}

export interface Passkey {
  id: string;
  owner: string;
  formId: string | null;
  publicKey: string;
  algorithm: number;
  transports: string[];
  label: string;
  createdAt: string;
  lastUsed: string | null;
  counter: number;
  /** A stored submission names it: a DELETE keeps it, without its label and in no list. */
  signed: boolean;
  removed: boolean;
  /** The application withdrew it: its owner still sees it, and it signs nothing. */
  revoked: boolean;
}

/** What a test host asks of a passkey and how long its challenges hold. */
export interface PasskeyRules {
  userVerification: "required" | "preferred";
  /** How long a challenge holds, in seconds. */
  lifetime: number;
  /** How far this host's clock is ahead of the kit's, in milliseconds. */
  clockAhead: number;
  /** A passkey made at a form is that form's alone. */
  formBound: boolean;
}

/**
 * The passkeys of a test host and the rules its routes hold them to, as the wire docs say them (site/docs/wire.md): what
 * the submissions service leaves to its host. The engine's own verifiers read each registration and each test assertion.
 */
export class PasskeyBook {
  private readonly passkeys = new Map<string, Passkey>();
  private readonly issued = new Map<string, { challenge: string; bound: string; expires: number }>();

  /** The rule this host breaks. */
  broken: BrokenRule | undefined;

  constructor(
    private readonly rpId: string,
    private readonly origins: () => readonly string[],
    private readonly rules: PasskeyRules = {
      userVerification: "preferred",
      lifetime: 300,
      clockAhead: 0,
      formBound: false
    }
  ) {}

  private get userVerification(): "required" | "preferred" {
    return this.rules.userVerification;
  }

  /** The application's own revocation: whether the person has such a passkey. */
  revoke(id: string, owner: string | undefined): boolean {
    const passkey = this.own(id, owner);
    if (passkey !== undefined) passkey.revoked = true;
    return passkey !== undefined;
  }

  /** Whether the passkey may sign at this form: it was made there, or on the account. */
  serves({ formId }: Passkey, form: string): boolean {
    return !this.rules.formBound || formId === null || formId === form;
  }

  /** The passkey with this id, removed ones too. */
  find(id: string): Passkey | undefined {
    return this.passkeys.get(id);
  }

  /** The passkeys that no DELETE has removed. */
  get live(): number {
    return [...this.passkeys.values()].filter((passkey) => !passkey.removed).length;
  }

  private own(id: string, owner: string | undefined): Passkey | undefined {
    const passkey = this.passkeys.get(id);
    return passkey !== undefined && passkey.owner === owner && !passkey.removed ? passkey : undefined;
  }

  private get epochSecond(): number {
    return Math.floor((Date.now() + this.rules.clockAhead) / 1000);
  }

  private issue(bound: string): { challenge: string; token: string; expires: number } {
    const [challenge, token] = [randomBytes(32).toString("base64url"), randomUUID()];
    const expires = this.epochSecond + this.rules.lifetime;
    this.issued.set(token, { challenge, bound, expires });
    return { challenge, token, expires };
  }

  private spend(token: unknown, bound: string): string | undefined {
    const found = this.issued.get(String(token));
    if (found?.bound !== bound) return undefined;
    // A challenge holds through the second it expires in.
    if (this.epochSecond > found.expires && this.broken !== "takes-late-tokens") return undefined;
    if (this.broken !== "takes-a-token-twice") this.issued.delete(String(token));
    return found.challenge;
  }

  /** The registration options for `owner`, bound to what `bound` names. */
  challenge(owner: string, bound: string): Answer {
    const mine = [...this.passkeys.values()].filter((passkey) => passkey.owner === owner && !passkey.removed);
    return [
      200,
      {
        ...this.issue(`register ${bound}`),
        rp: { id: this.rpId, name: "Kit" },
        user: { id: Buffer.from(owner).toString("base64url"), name: owner, displayName: owner },
        userVerification: this.userVerification,
        residentKey: "preferred",
        excludeCredentials: mine.map(({ id, transports }) => ({ type: "public-key", id, transports })),
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        attestation: "none"
      }
    ];
  }

  register(
    owner: string,
    bound: string,
    posted: { token?: unknown; label?: unknown; form?: unknown; credential?: unknown }
  ): Answer {
    if (posted.credential === undefined) return refusal(400, "passkey.bad_request");
    const expectedChallenge = this.spend(posted.token, `register ${bound}`);
    if (expectedChallenge === undefined) return refusal(400, "passkey.challenge");
    const credential = posted.credential as WebAuthnRegistrationResult;
    try {
      const requireUserVerification = this.userVerification === "required";
      const options = { expectedChallenge, expectedOrigins: this.origins(), rpId: this.rpId, requireUserVerification };
      if (!verifyRegistration(credential, options).valid) return refusal(422, "passkey.invalid");
    } catch {
      return refusal(422, "passkey.invalid");
    }
    const { id, publicKey, algorithm, transports } = credential;
    if ([...this.passkeys.values()].some((known) => known.id === id || known.publicKey === publicKey))
      return refusal(409, "passkey.exists");
    const passkey: Passkey = {
      ...{ id, owner, publicKey, algorithm, transports },
      formId: typeof posted.form === "string" ? posted.form : null,
      label: String(posted.label),
      createdAt: new Date().toISOString(),
      lastUsed: null,
      counter: 0,
      signed: false,
      removed: false,
      revoked: false
    };
    this.passkeys.set(id, passkey);
    return [201, { id, transports, algorithm, publicKey, label: passkey.label, createdAt: passkey.createdAt }];
  }

  /** The owner's passkeys: whole for their own list, and what the browser's `get()` needs for a form's. */
  list(owner: string | undefined, form: string | null): unknown[] {
    return [...this.passkeys.values()]
      .filter((passkey) => passkey.owner === owner || this.broken === "lists-everyones-passkeys")
      .filter((passkey) => !passkey.removed || this.broken === "lists-removed-passkeys")
      .filter((passkey) => form === null || !passkey.revoked || this.broken === "offers-revoked-passkeys")
      .filter((passkey) => form === null || this.serves(passkey, form) || this.broken === "offers-any-form-the-passkey")
      .map(({ id, transports, algorithm, publicKey, label, formId, createdAt, lastUsed, revoked }) => {
        const reference = { id, transports, algorithm, publicKey };
        if (form !== null) return reference;
        return { ...reference, label, formId, origin: null, browser: null, createdAt, lastUsed, revoked };
      });
  }

  /** The routes under `/passkeys/{id}`. */
  async one(method: string, id: string, action: string, owner: string | undefined, posted: unknown): Promise<Answer> {
    const passkey = this.own(id, owner);
    if (passkey === undefined) return refusal(404, "passkey.notFound");
    if (method === "DELETE") {
      if (!passkey.signed && this.broken !== "lists-removed-passkeys") this.passkeys.delete(id);
      passkey.removed = true;
      return [200, { id, status: passkey.signed ? "removed" : "deleted" }];
    }
    if (action === "check-challenge") {
      if (passkey.revoked) return refusal(409, "passkey.revoked");
      const allowCredentials = [{ type: "public-key", id, transports: passkey.transports }];
      const { rpId, userVerification } = this;
      return [200, { ...this.issue(`check ${id}`), rpId, allowCredentials, userVerification }];
    }
    const { token, assertion } = posted as { token?: unknown; assertion?: WebAuthnAssertion };
    if (assertion === undefined) return refusal(400, "passkey.bad_request");
    if (passkey.revoked && this.broken !== "looks-at-the-token-first") return refusal(409, "passkey.revoked");
    const challenge = this.spend(token, `check ${id}`);
    if (challenge === undefined) return refusal(400, "passkey.challenge");
    if (passkey.revoked) return refusal(409, "passkey.revoked");
    const verdict = await this.verdict(passkey, assertion, challenge);
    if (verdict?.valid !== true) {
      if (this.broken === "counts-refused-signatures")
        passkey.counter = Math.max(passkey.counter, signCountOf(assertion));
      return refusal(422, "passkey.check");
    }
    const { signCount } = verdict;
    if (counterWentBack(signCount, passkey.counter) || (signCount === 0 && this.broken === "refuses-a-counter-of-zero"))
      return refusal(422, "passkey.counter");
    passkey.counter = signCount;
    passkey.lastUsed = new Date().toISOString();
    return [200, { ok: true, lastUsed: Math.floor(Date.now() / 1000) }];
  }

  private async verdict(
    { publicKey, algorithm }: Passkey,
    assertion: WebAuthnAssertion,
    challenge: string
  ): Promise<AssertionVerdict | undefined> {
    try {
      return await verifyAssertion(assertion, {
        expectedChallenge: Buffer.from(challenge, "base64url"),
        ...expectedOf(assertion, { expectedOrigins: this.origins(), rpId: this.rpId }, this.broken),
        publicKey,
        algorithm,
        requireUserVerification: this.userVerification === "required"
      });
    } catch {
      return undefined;
    }
  }
}
