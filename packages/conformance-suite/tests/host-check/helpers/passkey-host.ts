import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { FormDefinition, WebAuthnAssertion } from "@argusvane/datum-engine";
import {
  InMemorySignatureUseStore,
  InMemorySubmissionStore,
  counterWentBack,
  createKernelValidator,
  createSubmissionService,
  errorResponse,
  parseReceiveRequest,
  parseStrictJson,
  parseValidateRequest,
  receiveResponse,
  validateResponse,
  type FormSigningSettings,
  type SignatureUseStore,
  type SubmissionService,
  type SubmissionServiceDeps
} from "@argusvane/datum-submissions";

import { runHostCheckCli } from "../../../src/host-check/cli.js";
import { FORM_B, form } from "../../../src/host-check/fixtures.js";
import type { HostCheckReport } from "../../../src/host-check/report.js";
import {
  PasskeyBook,
  expectedOf,
  refusal,
  signCountOf,
  type Answer,
  type BrokenRule,
  type Expected
} from "./passkey-book.js";
import { Throttle, type Limits } from "./passkey-throttle.js";

/** One request and the answer the host is about to give, to change into a broken host's. */
export interface Exchange {
  method: string;
  /** The path from `/api/` on, with the passkey's id written `{id}` and the query as sent. */
  route: string;
  answer: Answer;
}

export interface PasskeyHostOptions {
  signing: FormSigningSettings;
  /** What the signing block says; the form's own signing unless a test makes the two differ. */
  told?: FormSigningSettings & { userVerification?: string; unavailable?: string };
  /** What the host asks of a passkey (`preferred` when absent). */
  userVerification?: "required" | "preferred";
  /** The form's passkeys are made at the form, not only on the account. */
  register?: boolean;
  /** Another form that takes passkeys: a passkey made at a form then signs for that form alone (with `owners`). */
  otherForm?: string;
  /** How long a challenge holds, in seconds (300 when absent). */
  lifetime?: number;
  /** How far the clock that ends a challenge is ahead of the kit's, in milliseconds (behind it when negative). */
  clockAhead?: number;
  /** What the host takes before it answers 429 (no limit when absent). */
  limits?: Limits;
  /**
   * The rules the Spring Boot host adds to the package's: a passkey signs for its owner alone, a removed one is known and
   * unusable, a visitor is asked to sign in, and a signature is made inside the window.
   */
  owners?: { signIn: boolean; windowSeconds: number };
  /** Serve the dry run, which judges a document as a delivery is judged and keeps nothing. */
  dryRun?: boolean;
  /** A route nothing answers. */
  off?: string;
  /** The rule this host breaks. */
  broken?: BrokenRule | "dry-run-uses-up";
  /** Changes an answer on its way out: how the tests break one rule at a time. */
  answered?: (exchange: Exchange) => Answer;
}

/** What a host that runs cases on this one gives back. */
export interface HostRun {
  code: number;
  out: string;
  statuses: string[];
  /** How many passkeys the run left on the host that nobody removed. */
  left: number;
}

/** Reads the uses of another store and keeps none of its own. */
const looking = (uses: SignatureUseStore): SignatureUseStore => ({
  find: (key, digest) => uses.find(key, digest),
  counter: (key) => uses.counter(key),
  async record(use) {
    if ((await uses.find(use.keySha256, use.digest)) !== undefined) return "replay";
    return counterWentBack(use.signCount, await uses.counter(use.keySha256)) ? "counter" : "recorded";
  },
  release: () => undefined
});

/** Counts up or refuses: takes no second signature from a passkey that always reports 0. */
const counting = (uses: SignatureUseStore): SignatureUseStore => ({
  find: (key, digest) => uses.find(key, digest),
  counter: (key) => uses.counter(key),
  record: async (use) =>
    use.signCount === 0 && (await uses.counter(use.keySha256)) !== undefined ? "counter" : uses.record(use),
  release: (use) => uses.release(use)
});

interface Signed {
  versionContext?: { form?: { id?: string } };
  signatures?: { signedAt?: number; webauthn?: WebAuthnAssertion }[];
}

/**
 * The TypeScript submissions service behind the routes a host has: the kit's fixture form, which takes no signature, and
 * its copy, which takes one under `signing`. The passkey routes are the {@link PasskeyBook}'s, since the package has none.
 */
export async function startPasskeyHost(options: PasskeyHostOptions): Promise<{
  url: string;
  book: PasskeyBook;
  close: () => void;
}> {
  const { signing, told = signing, owners, userVerification = "preferred" } = options;
  const origins: string[] = [];
  const { lifetime = 300, clockAhead = 0, otherForm } = options;
  const formBound = otherForm !== undefined;
  const book = new PasskeyBook("localhost", () => origins, { userVerification, lifetime, clockAhead, formBound });
  const throttle = new Throttle(options.limits, options.broken);
  if (options.broken !== "dry-run-uses-up") book.broken = options.broken;
  const recorded = new InMemorySignatureUseStore();
  const uses = options.broken === "refuses-a-counter-of-zero" ? counting(recorded) : recorded;
  /** What the signature being judged is held to. */
  let expected: Expected = { expectedOrigins: origins, rpId: "localhost" };
  /** The highest counter of a refused signature, by credential id, on a host that counts those. */
  const refusedCounts = new Map<string, number>();
  const service = async (signatureUses: SignatureUseStore): Promise<SubmissionService> => {
    const deps: SubmissionServiceDeps = {
      store: new InMemorySubmissionStore(),
      validator: createKernelValidator(),
      signatureUses,
      envelopeVerifier: {
        credentials: (id) => {
          const passkey = book.find(id);
          return passkey === undefined || passkey.removed ? undefined : passkey;
        },
        get expectedOrigins() {
          return expected.expectedOrigins;
        },
        get rpId() {
          return expected.rpId;
        },
        requireUserVerification: userVerification === "required"
      }
    };
    const made = createSubmissionService(deps);
    await made.register(form() as unknown as FormDefinition);
    await made.register({ ...form(), id: FORM_B } as unknown as FormDefinition, { signing });
    return made;
  };
  const submissions = await service(uses);
  const rehearsal = await service(options.broken === "dry-run-uses-up" ? uses : looking(uses));

  /** What the rules of `owners` refuse, or undefined. */
  const ownersRefuse = (body: unknown, person: string | undefined): Answer | undefined => {
    if (owners === undefined) return undefined;
    const { document } = body as { document?: Signed & { payload?: Signed } };
    if ((document?.payload ?? document)?.versionContext?.form?.id !== FORM_B) return undefined;
    const signature = document?.signatures?.[0];
    if (person === undefined && owners.signIn && (signature !== undefined || signing.mode === "required"))
      return refusal(422, "signature.sign_in");
    if (signature === undefined) return undefined;
    const passkey = book.find(signature.webauthn?.credentialId ?? "");
    if (passkey === undefined) return undefined;
    const foreign = !book.serves(passkey, FORM_B) && options.broken !== "signs-for-any-form";
    if (passkey.removed || passkey.revoked || foreign || passkey.owner !== person)
      return refusal(422, "signature.unusable");
    const away = Math.abs(Date.now() - (signature.signedAt ?? 0));
    return away > owners.windowSeconds * 1000 ? refusal(422, "signature.invalid") : undefined;
  };

  const submit = async (body: unknown, person: string | undefined): Promise<Answer> => {
    const refused = ownersRefuse(body, person);
    if (refused !== undefined) return refused;
    const assertion = (body as { document?: Signed }).document?.signatures?.[0]?.webauthn;
    const id = assertion?.credentialId ?? "";
    if (assertion !== undefined) {
      expected = expectedOf(assertion, { expectedOrigins: origins, rpId: "localhost" }, book.broken);
      const highest = refusedCounts.get(id);
      if (highest !== undefined && signCountOf(assertion) <= highest) return refusal(422, "signature.invalid");
    }
    const received = submissions.receive(parseReceiveRequest(body)).catch((error: unknown) => {
      if (assertion !== undefined && book.broken === "counts-refused-signatures")
        refusedCounts.set(id, Math.max(refusedCounts.get(id) ?? 0, signCountOf(assertion)));
      throw error;
    });
    const { status, body: said } = receiveResponse(await received);
    const passkey = book.find(id);
    if (status === 200 && passkey !== undefined) {
      passkey.signed = true;
      passkey.lastUsed = new Date().toISOString();
    }
    return [status, said];
  };

  const dryRun = async (body: unknown): Promise<Answer> => {
    const report = { outcome: "accepted", stage: null, errors: [], signature: null };
    try {
      const { status, body: said } = receiveResponse(await rehearsal.receive(parseReceiveRequest(body)));
      if (status === 200) return [200, { ...report, signature: { verified: true } }];
      return [200, { ...report, ...(said as object), outcome: "rejected", stage: "sandbox" }];
    } catch (error) {
      const refused = errorResponse(error);
      if (refused === undefined || ![409, 422].includes(refused.status)) throw error;
      return [200, { ...report, ...(refused.body as object), outcome: "rejected", stage: "signature" }];
    }
  };

  const passkeys = async (method: string, url: URL, person: string | undefined, body: unknown): Promise<Answer> => {
    const [, action, id = "", check = ""] = url.pathname.slice("/api/webauthn".length).split("/");
    const listFor = url.searchParams.get("form");
    const inForm = listFor !== null;
    if (action === "passkeys" && id === "") {
      const block = {
        ...{ scope: "envelope", placement: "embedded", statement: "", userVerification, unavailable: "refuse" },
        ...told,
        ...{ rpId: "localhost", ready: true, register: options.register ?? false },
        ...{ signIn: person === undefined && owners?.signIn === true, signedIn: person !== undefined }
      };
      return [200, { passkeys: book.list(person, listFor), ...(inForm ? { signing: block } : {}) }];
    }
    if (action === "passkeys") {
      const known = book.find(id);
      const counted =
        check === "check-challenge" && known?.owner === person && options.broken !== "counts-no-check-challenge";
      if (counted && throttle.form("")) return refusal(429, "flood");
      return book.one(method, id, check, person, body);
    }
    if (person === undefined) return refusal(403, "signing.sign_in");
    if (Array.isArray(body)) return refusal(400, "passkey.bad_request");
    const { form: where = "", context = "", token } = body as { form?: string; context?: string; token?: string };
    const early = options.broken === "counts-before-the-form-is-known";
    if (early && throttle.form(where)) return refusal(429, "flood");
    if (!["", FORM_B, otherForm].includes(where)) return refusal(404, "signing.off");
    if (context !== "") return refusal(403, "signing.context");
    if (options.broken === "looks-at-a-registration-first" && token === "never-issued")
      return refusal(400, "passkey.challenge");
    if (!early && throttle.form(where)) return refusal(429, "flood");
    const bound = `${person} ${where}`;
    return action === "challenge" ? book.challenge(person, bound) : book.register(person, bound, body as object);
  };

  const answer = async (
    method: string,
    url: URL,
    type: string,
    text: string,
    person: string | undefined
  ): Promise<Answer> => {
    // What Spring Boot answers where nothing is mapped.
    const nothing: Answer = [404, { status: 404, error: "Not Found", path: url.pathname }];
    if (url.pathname === options.off) return nothing;
    if (type === "text/plain") return refusal(415, "unsupported_media_type");
    const counted = method === "POST" && /\/(challenge|register|check-challenge|submissions)$/.test(url.pathname);
    const late = options.broken === "counts-after-the-body";
    const route = url.pathname.endsWith("/submissions") ? "submissions" : "passkeys";
    if (counted && !late && throttle.address(route)) return refusal(429, "flood");
    if (text.length > 65536 && counted) return refusal(413, "payload_too_large");
    let body: unknown;
    try {
      body = parseStrictJson(text === "" ? "{}" : text);
    } catch {
      if (counted && late && throttle.address(route)) return refusal(429, "flood");
      return refusal(400, "passkey.bad_request");
    }
    if (counted && late && throttle.address(route)) return refusal(429, "flood");
    const [, revoking, revoked = ""] = url.pathname.split("/");
    if (revoking === "revoke") return book.revoke(revoked, person) ? [200, {}] : nothing;
    if (url.pathname.startsWith("/api/webauthn/")) return passkeys(method, url, person, body);
    if (url.pathname === "/api/submissions") return submit(body, person);
    if (url.pathname === "/api/submissions/test" && options.dryRun === true) return dryRun(body);
    if (url.pathname !== "/api/submissions/validate") return nothing;
    const verdict = validateResponse(await submissions.validate(parseValidateRequest(body)));
    return [verdict.status, verdict.body];
  };

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://x");
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const { method = "GET", headers } = request;
      const text = Buffer.concat(chunks).toString();
      let said: Answer;
      try {
        said = await answer(
          method,
          url,
          headers["content-type"] ?? "",
          text,
          headers["x-person"] as string | undefined
        );
      } catch (error) {
        const refused = errorResponse(error);
        said = refused === undefined ? refusal(500, "server.error") : [refused.status, refused.body];
      }
      const route = (request.url ?? "").replace("/api/", "").replace(/(?<=passkeys\/)[^/?]+/, "{id}");
      const [status, body] = options.answered?.({ method, route, answer: said }) ?? said;
      const retry = status === 429 && options.broken !== "says-no-retry-after" ? { "Retry-After": "30" } : {};
      response.setHeader("Date", new Date(Date.now() + clockAhead).toUTCString());
      response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...retry });
      response.end(JSON.stringify(body));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  origins.push(url);
  return { url, book, close: () => void server.close() };
}

/** Runs these cases of the kit against a passkey host made for them, as `datum-host-check` runs them. */
export async function runOnPasskeyHost(
  options: PasskeyHostOptions,
  only: string,
  flags: string[] = []
): Promise<HostRun> {
  const host = await startPasskeyHost(options);
  const dir = mkdtempSync(join(tmpdir(), "datum-host-check-signatures-"));
  let out = "";
  const write = (text: string): void => void (out += text);
  try {
    const code = await runHostCheckCli(
      [
        ...["--endpoint", host.url, "--out", dir, "--only", only, "--signing-form", FORM_B],
        ...["--capabilities", only.includes("SUB-") ? "submissions,passkeys" : "passkeys"],
        ...["--person-header", "X-Person=person", "--other-person-header", "X-Person=other"],
        ...flags
      ],
      { stdout: write, stderr: write }
    );
    // A run that stopped before its first case wrote no report: `out` says why.
    if (!existsSync(join(dir, "report.json"))) return { code, out, statuses: [], left: host.book.live };
    const report = JSON.parse(readFileSync(join(dir, "report.json"), "utf8")) as HostCheckReport;
    return { code, out, statuses: report.results.map((entry) => `${entry.id}:${entry.status}`), left: host.book.live };
  } finally {
    host.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
