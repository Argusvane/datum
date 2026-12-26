import { createHash } from "node:crypto";

import { asString, jsonEquals, path, shown } from "./json.js";
import type { Reply } from "./http.js";

/**
 * The case model's assertions. A failed one throws {@link CaseFailure} (JUnit's AssertionError: the
 * case FAILs); an unmet assumption throws {@link CaseSkipped} (JUnit's assumption: the case is
 * SKIPPED, never passed). Messages name the request and the answer, as the Java kit's
 * `.as(reply.toString())` does.
 */
export class CaseFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaseFailure";
  }
}

export class CaseSkipped extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaseSkipped";
  }
}

/** Fails the case unless `condition` holds. */
export function check(condition: boolean, message: string | (() => string)): asserts condition {
  if (!condition) throw new CaseFailure(typeof message === "function" ? message() : message);
}

/** Skips the case unless `condition` holds (Assumptions.assumeTrue). */
export function assume(condition: boolean, message: string): asserts condition {
  if (!condition) throw new CaseSkipped(message);
}

/** The status is `expected` (or one of them). */
export function expectStatus(reply: Reply, expected: number | readonly number[], what?: string): void {
  const allowed = typeof expected === "number" ? [expected] : expected;
  check(
    allowed.includes(reply.status),
    () => `${what !== undefined ? `${what}: ` : ""}expected HTTP ${allowed.join(" or ")}, got ${reply.describe()}`
  );
}

/** The first error's code is `expected` (or one of them); the body must be a Datum error body. */
export function expectCode(reply: Reply, expected: string | readonly string[], what?: string): void {
  const allowed = typeof expected === "string" ? [expected] : expected;
  const code = reply.code();
  check(
    allowed.includes(code),
    () =>
      `${what !== undefined ? `${what}: ` : ""}expected code ${allowed.join(" or ")}, got ${code === "" ? "none" : JSON.stringify(code)} in ${reply.describe()}`
  );
}

/** What a header test expects, as the failure message words it. */
function describeTest(test: string | RegExp | ((value: string) => boolean)): string {
  if (typeof test === "string") return JSON.stringify(test);
  return test instanceof RegExp ? String(test) : "another value";
}

/** A Datum refusal: this status with this code. */
export function expectRefusal(reply: Reply, status: number, code: string, what?: string): void {
  expectStatus(reply, status, what);
  expectCode(reply, code, what);
}

/** What a host that verifies passkeys answers a signature no passkey made: 422 with one of the signature codes. */
export function expectSignatureRefused(reply: Reply, what: string): void {
  expectStatus(reply, 422, what);
  check(reply.code().startsWith("signature."), () => `${what}: expected a signature code, got ${reply.describe()}`);
}

/**
 * The header is present (and, when `test` is given, its first value equals the string, matches the
 * whole pattern, or passes the function). Returns the value.
 */
export function expectHeader(
  reply: Reply,
  name: string,
  test?: string | RegExp | ((value: string) => boolean),
  what?: string
): string {
  const value = reply.header(name);
  check(
    value !== undefined,
    () =>
      `${what !== undefined ? `${what}: ` : ""}no ${name} header on ${reply.describe()} (headers: ${reply.headerNames().join(", ")})`
  );
  if (test !== undefined) {
    let ok: boolean;
    if (typeof test === "string") ok = value === test;
    else if (test instanceof RegExp) ok = wholeMatch(test, value);
    else ok = test(value);
    check(
      ok,
      () =>
        `${what !== undefined ? `${what}: ` : ""}${name} is ${JSON.stringify(value)}, expected ${describeTest(test)}`
    );
  }
  return value;
}

/** What a route that serves `GET` and not `HEAD` answers a `HEAD`: 405, with an `Allow` that says so. */
export function expectHeadRefused(head: Reply, what: string): void {
  expectStatus(head, 405, `HEAD ${what}`);
  const allow = expectHeader(head, "Allow", undefined, `HEAD ${what}`).split(/,\s*/);
  check(
    allow.includes("GET") && !allow.includes("HEAD"),
    () => `HEAD ${what}: Allow does not name GET alone of the two: ${JSON.stringify(allow)}`
  );
}

/** What a route that serves `HEAD` answers it: 200 with the media type and caching of its `GET`. */
export function expectHeadOf(head: Reply, served: Reply, what: string): void {
  expectStatus(head, 200, `HEAD ${what}`);
  expectEqual(head.mediaType(), served.mediaType(), `HEAD ${what}: the media type`);
  expectEqual(head.header("Cache-Control"), served.header("Cache-Control"), `HEAD ${what}: Cache-Control`);
}

/** The body as JSON; fails the case when it is not (Reply.json()). */
export function expectJson(reply: Reply): unknown {
  return reply.json();
}

/** Deep JSON equality (JsonNode.equals). */
export function expectJsonEqual(actual: unknown, expected: unknown, what: string): void {
  check(jsonEquals(actual, expected), () => `${what}: expected ${shown(expected)}, got ${shown(actual)}`);
}

/** Strict equality of two scalars. */
export function expectEqual<T>(actual: T, expected: T, what: string): void {
  check(Object.is(actual, expected), () => `${what}: expected ${shown(expected)}, got ${shown(actual)}`);
}

/** The header is an ETag that names these bytes: their SHA-256 in lower-case hex, in quotes. */
export function expectSha256Tag(reply: Reply, content: string | Uint8Array, what: string): string {
  return expectHeader(reply, "ETag", `"${createHash("sha256").update(content).digest("hex")}"`, what);
}

/** `Cache-Control` holds the directive, and its value when one is asked for (`no-store`, `max-age`). */
export function expectCacheDirective(reply: Reply, directive: string, what: string): string {
  const value = expectHeader(reply, "Cache-Control", undefined, what);
  const found = value
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .find((part) => part === directive || part.startsWith(`${directive}=`));
  check(found !== undefined, () => `${what}: Cache-Control is ${JSON.stringify(value)}, without ${directive}`);
  return found.slice(directive.length + 1);
}

/** A whole-string match (Java's String.matches). */
export function expectMatches(actual: string, pattern: RegExp, what: string): void {
  check(wholeMatch(pattern, actual), () => `${what}: ${JSON.stringify(actual)} does not match ${String(pattern)}`);
}

/** The text holds `part`. */
export function expectContains(text: string, part: string, what: string): void {
  check(text.includes(part), () => `${what}: does not contain ${JSON.stringify(part)}`);
}

/** The text does not hold `part`. */
export function expectNotContains(text: string, part: string, what: string): void {
  check(!text.includes(part), () => `${what}: contains ${JSON.stringify(part)}`);
}

/** Two sorted string sets are equal. */
export function expectSet(actual: readonly string[], expected: readonly string[], what: string): void {
  check(
    actual.length === expected.length && actual.every((item, index) => item === expected[index]),
    () => `${what}: expected [${expected.join(", ")}], got [${actual.join(", ")}]`
  );
}

/** The member's text (Jackson `path(...).asString()`). */
export function textAt(value: unknown, ...keys: (string | number)[]): string {
  return asString(path(value, ...keys));
}

function wholeMatch(pattern: RegExp, value: string): boolean {
  const anchored = new RegExp(`^(?:${pattern.source})$`, pattern.flags.replace(/[gy]/g, ""));
  return anchored.test(value);
}
