import { createHash, randomBytes } from "node:crypto";

import {
  hostCase,
  type CapabilityModule,
  type CaseContext,
  type Probe,
  type ProbeContext,
  type ProbeOutcome
} from "../case.js";
import {
  BAD_DATA_FORMAT,
  ONE_SECOND_ACCURACY,
  UNACCEPTED_POLICY,
  contains,
  failureNames,
  outermostTag,
  pkiStatus,
  randomNonce,
  timeStampRequest,
  tokenPolicy
} from "../crypto/tsa-der.js";
import {
  assume,
  check,
  expectContains,
  expectEqual,
  expectHeader,
  expectHeadRefused,
  expectStatus
} from "../expect.js";
import { TransportError, type Reply } from "../http.js";
import { REACHABLE } from "../preflight.js";

/**
 * TSA: the RFC 3161 timestamp server (the Java kit's TsaContract), open to anonymous clients or with a client key
 * (--tsa-client-key, sent as a bearer token): a query is granted over its digest and under the server's policy, a query
 * the server refuses is a rejection that says why, the checks before the body come in this order (403 for a cookie, 415
 * for another type, 413), and the certificates are public. TSA-06 comes last: it presents wrong keys until the server
 * takes no more from this address.
 * The TimeStampReq is written and the TimeStampResp read with the PDF kernel's DER module (crypto/tsa-der.ts).
 */
const QUERY = "application/timestamp-query";
const REPLY = "application/timestamp-reply";

/** Far over datum.tsa.max-request-size (16 KiB by default). */
const TOO_LARGE = 256 * 1024;

const sha256 = (data: Uint8Array): Uint8Array => createHash("sha256").update(data).digest();

const aQuery = (): Uint8Array => timeStampRequest(sha256(Uint8Array.of(1)), Uint8Array.of(10));

/** The configured client key as a bearer token, or nothing for an open server. */
const clientKey = (context: CaseContext): Record<string, string> =>
  context.target.tsaClientKey === undefined ? {} : { Authorization: `Bearer ${context.target.tsaClientKey}` };

function stamp(context: CaseContext, query: Uint8Array, headers: Record<string, string> = {}): Promise<Reply> {
  return context.http.send("POST", context.target.tsaPath, {
    contentType: QUERY,
    body: query,
    headers: { ...clientKey(context), ...headers }
  });
}

/** A post with these headers and no configured key. */
function stampAs(context: CaseContext, headers: Record<string, string>, contentType = QUERY): Promise<Reply> {
  return context.http.send("POST", context.target.tsaPath, { contentType, body: aQuery(), headers });
}

/** A refusal before the server reads the query as one: plain text, never the JSON error body. */
function expectRefusal(reply: Reply, status: number, what: string): void {
  expectStatus(reply, status, what);
  expectEqual(reply.mediaType(), "text/plain", `the media type of ${what}`);
}

/** A rejection: 400 with a TimeStampResp whose PKIStatus is 2 and whose failure info names `bit`. */
function expectRejection(reply: Reply, bit: number, what: string): void {
  expectStatus(reply, 400, what);
  expectEqual(reply.mediaType(), REPLY, `the media type of ${what}`);
  expectEqual(pkiStatus(reply.body), 2, `PKIStatus of ${what}`);
  check(failureNames(reply.body, bit), () => `the rejection of ${what} does not name failure bit ${bit}`);
}

/** Cache-Control names this directive. */
function expectCacheControl(reply: Reply, directive: string, what: string): void {
  check(
    expectHeader(reply, "Cache-Control", undefined, what).includes(directive),
    () => `${what}: Cache-Control is ${JSON.stringify(reply.header("Cache-Control"))}, expected ${directive}`
  );
}

/** The PEM certificates of a chain, in order. */
function certificates(reply: Reply): string[] {
  const found = reply.text().match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g);
  return (found ?? []).map((block) => block.replace(/-----[A-Z ]+-----|\s/g, ""));
}

/** The route is switched on: a body the TSA cannot take as text/plain is 415 before a byte is read; a router's 404 means off. */
const TSA_ROUTE: Probe = {
  id: "tsa-route",
  checks: "POST <tsa-path> with Content-Type text/plain answers 415 (the timestamp server is on), not 404",
  async run(context: ProbeContext): Promise<ProbeOutcome> {
    let reply: Reply;
    try {
      reply = await context.probe("POST", `${context.target.baseUrl}${context.target.tsaPath}`, {
        contentType: "text/plain",
        body: "x"
      });
    } catch (error) {
      if (error instanceof TransportError)
        return { status: "missing", message: `cannot reach ${context.target.baseUrl}: ${error.message}` };
      throw error;
    }
    if (reply.status === 404) {
      return {
        status: "missing",
        message: `the timestamp server is off or elsewhere (POST ${reply.path} -> 404): switch it on for this test deployment, pass --tsa-path, or leave tsa out of --capabilities`
      };
    }
    return reply.status === 415
      ? { status: "ok", message: "the timestamp server is on" }
      : {
          status: "unknown",
          message: `POST ${reply.path} as text/plain -> ${reply.status}, not 415; the cases will tell`
        };
  }
};

export const TSA: CapabilityModule = {
  capability: "tsa",
  probes: [REACHABLE, TSA_ROUTE],
  cases: [
    hostCase({
      id: "TSA-01",
      capability: "tsa",
      order: 1501,
      oracle: "TsaContract#aQueryIsGrantedOverItsDigest",
      expects: `POST <tsa-path> ${QUERY} (a version 1 TimeStampReq over a random SHA-256 digest, a 63-bit nonce, certReq TRUE) -> 200 ${REPLY}, Cache-Control no-store, PKIStatus 0 or 1, the reply holds the digest, the nonce and an accuracy of one second; the same query naming the policy of that token, as application/timestamp-request -> 200 with a token under that policy`,
      async run(context) {
        const digest = sha256(randomBytes(48));
        const nonce = randomNonce();
        const reply = await stamp(context, timeStampRequest(digest, nonce));
        expectStatus(reply, 200);
        expectEqual(reply.mediaType(), REPLY, "the media type");
        expectCacheControl(reply, "no-store", "the token");
        const status = pkiStatus(reply.body);
        check(status === 0 || status === 1, () => `PKIStatus ${status}, expected 0 or 1 in ${reply.describe()}`);
        // The token's TSTInfo carries the digest and the nonce as sent.
        check(contains(reply.body, digest), "the token names the digest");
        check(contains(reply.body, nonce), "the token carries the nonce");
        check(contains(reply.body, ONE_SECOND_ACCURACY), "the token states an accuracy of one second");
        const policy = tokenPolicy(reply.body, digest);
        check(policy !== undefined, () => `the token names no policy in ${reply.describe()}`);
        const named = await context.http.send("POST", context.target.tsaPath, {
          contentType: "application/timestamp-request",
          body: timeStampRequest(digest, nonce, policy),
          headers: clientKey(context)
        });
        expectStatus(named, 200, "application/timestamp-request naming the server's own policy");
        expectEqual(tokenPolicy(named.body, digest), policy, "the policy of a token issued for it");
      }
    }),
    hostCase({
      id: "TSA-02",
      capability: "tsa",
      order: 1502,
      oracle: "TsaContract#aQueryTheServerRefusesIsARejectionThatSaysWhy",
      expects: `POST <tsa-path> ${QUERY} -> 400 ${REPLY} with PKIStatus 2 (rejection): the text "not a TimeStampReq" names badDataFormat, a query for the policy 2.999.404 names unacceptedPolicy`,
      async run(context) {
        const unreadable = await stamp(context, new TextEncoder().encode("not a TimeStampReq"));
        expectRejection(unreadable, BAD_DATA_FORMAT, "bytes that are not a TimeStampReq");
        const policy = await stamp(context, timeStampRequest(randomBytes(32), randomNonce(), "2.999.404"));
        expectRejection(policy, UNACCEPTED_POLICY, "a policy the server does not issue under");
      }
    }),
    hostCase({
      id: "TSA-03",
      capability: "tsa",
      order: 1503,
      oracle: "TsaContract#aCookieThenAnotherTypeThenAHugeBodyAreRefusedBeforeTheQueryIsRead",
      expects: `POST <tsa-path> ${QUERY} with Cookie: JSESSIONID=datum-tck, and with Cookie: a=b -> 403; as application/octet-stream -> 415, and with a cookie as well -> 403; a body of 256 KiB -> 413; every refusal text/plain`,
      async run(context) {
        const cookie = await stamp(context, aQuery(), { Cookie: "JSESSIONID=datum-tck" });
        expectRefusal(cookie, 403, "a browser session cookie");
        // The default session cookie rule is any cookie ("*"), not a list of known session names.
        expectRefusal(await stamp(context, aQuery(), { Cookie: "a=b" }), 403, "any cookie");
        const wrongType = await stampAs(context, clientKey(context), "application/octet-stream");
        expectRefusal(wrongType, 415, "another content type");
        const both = await stampAs(context, { ...clientKey(context), Cookie: "a=b" }, "application/octet-stream");
        expectRefusal(both, 403, "a cookie and another content type");
        expectRefusal(await stamp(context, new Uint8Array(TOO_LARGE)), 413, "a huge body");
      }
    }),
    hostCase({
      id: "TSA-04",
      capability: "tsa",
      order: 1504,
      oracle: "TsaContract#theCertificatesArePublic",
      expects:
        "with no key: GET <tsa-path>/certificates and /certificate -> 200 application/x-pem-file, Cache-Control no-cache, PEM certificates, /certificates starting with those of /certificate; /certificate?format=der -> 200 application/pkix-cert, one DER element starting with a SEQUENCE (0x30), the first certificate of /certificate; HEAD of both -> 405 with an Allow header that names GET and not HEAD",
      async run(context) {
        const all = await context.http.get(`${context.target.tsaPath}/certificates`);
        const chain = await context.http.get(`${context.target.tsaPath}/certificate`);
        for (const [reply, name] of [
          [all, "/certificates"],
          [chain, "/certificate"]
        ] as const) {
          expectStatus(reply, 200, name);
          expectEqual(reply.mediaType(), "application/x-pem-file", `the media type of ${name}`);
          expectCacheControl(reply, "no-cache", name);
          check(certificates(reply).length > 0, () => `${name} holds no PEM certificate: ${reply.describe()}`);
        }
        for (const route of ["/certificates", "/certificate"]) {
          expectHeadRefused(await context.http.send("HEAD", `${context.target.tsaPath}${route}`), route);
        }
        const current = certificates(chain);
        check(
          certificates(all).slice(0, current.length).join() === current.join(),
          "/certificates does not start with the current chain of /certificate"
        );
        const der = await context.http.get(`${context.target.tsaPath}/certificate?format=der`);
        expectStatus(der, 200, "certificate?format=der");
        expectEqual(der.mediaType(), "application/pkix-cert", "the media type");
        expectEqual(outermostTag(der.body), 0x30, "the DER certificate's outermost tag");
        expectEqual(Buffer.from(der.body).toString("base64"), current[0], "the DER certificate, the signer's");
      }
    }),
    hostCase({
      id: "TSA-05",
      capability: "tsa",
      order: 1505,
      oracle: "TsaContract#anOpenServerReadsNoKey",
      expects: `(skipped with --tsa-client-key or an Authorization header) POST <tsa-path> ${QUERY} with a client key the server has never seen -> 200`,
      async run(context) {
        const signsIn = Object.keys(context.target.headers).some((name) => name.toLowerCase() === "authorization");
        assume(context.target.tsaClientKey === undefined && !signsIn, "the server wants a client key");
        expectStatus(await stampAs(context, { Authorization: "Bearer datum-tck-unknown" }), 200, "an unknown key");
      }
    }),
    hostCase({
      id: "TSA-06",
      capability: "tsa",
      order: 1506,
      oracle: "TsaContract#aServerForClientsWantsAKeyAndTakesNoMoreAfterTooManyWrongOnes",
      expects: `(needs --tsa-client-key) POST <tsa-path> ${QUERY}: the key as a bearer token and as the password of HTTP Basic -> 200, no key and an unknown key -> 401 text/plain with WWW-Authenticate; then wrong keys, at most 100, until 429 text/plain with Retry-After, and after it the right key and no key -> 429 too`,
      async run(context) {
        const key = context.target.tsaClientKey;
        assume(key !== undefined, "the server is open, or no client key was given (--tsa-client-key)");
        const right = { Authorization: `Bearer ${key}` };
        const wrong = { Authorization: "Bearer datum-tck-unknown" };
        expectStatus(await stampAs(context, right), 200, "the key as a bearer token");
        const basic = { Authorization: `Basic ${Buffer.from(`anyone:${key}`).toString("base64")}` };
        expectStatus(await stampAs(context, basic), 200, "the key as a Basic password");
        for (const [headers, what] of [
          [{}, "no key"],
          [wrong, "an unknown key"]
        ] as const) {
          const refused = await stampAs(context, headers);
          expectRefusal(refused, 401, what);
          expectContains(expectHeader(refused, "WWW-Authenticate"), "Bearer", "WWW-Authenticate");
        }
        let last = await stampAs(context, wrong);
        for (let i = 0; i < 100 && last.status === 401; i += 1) last = await stampAs(context, wrong);
        for (const [reply, what] of [
          [last, "too many wrong keys"],
          [await stampAs(context, right), "the right key after them"],
          [await stampAs(context, {}), "no key after them"]
        ] as const) {
          expectRefusal(reply, 429, what);
          expectHeader(reply, "Retry-After", /[1-9]\d*/, what);
        }
      }
    })
  ]
};
