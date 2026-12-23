/**
 * The entry of `datum-webauthn.js`, the package's `./webauthn` subpath export (built by
 * `--mode webauthn`, one file with no chunks): an npm host that wants the real functions without
 * the lazy hop, in a page, a worker or Node, imports them from here, and gets the engine's own
 * code. It is every name of `webauthn.ts` (the module the page bundles load lazily) and
 * `verifyRegistration`, a server's check that the page bundles do not carry, with its types.
 */
export * from "./webauthn.js";
export { verifyRegistration, type RegistrationVerdict, type VerifyRegistrationOptions } from "@argusvane/datum-engine";
