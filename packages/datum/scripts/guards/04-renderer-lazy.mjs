// Guards for the renderer's lazy splits: WebAuthn and the server
// validator are chunks beside the bundle, fetched on first use. Each is carried by exactly one
// datum-form-*.js chunk and one datum-builder-*.js chunk (the builder's preview copy of the
// renderer), and by neither bundle's entry. The classic scripts (datum-form.iife.js) cannot
// code-split: Vite inlines a dynamic import in an IIFE (as it does for the journey diagnostics
// and the PDF service), so they carry everything and stay out of the must-not-contain checks.

// A stable string of the signing provider and the registration ceremony (engine/form-engine/
// render/webauthn): their messages, spelled by no module that stays in the bundle.
const WEBAUTHN_SIGNING = "No passkey or security key is registered to sign with.";
const WEBAUTHN_CEREMONY = "The challenge or the user handle is not base64url.";
// verifyRegistration, a server's check (registration-verify.ts): the public key check's wording. It
// is exported by datum-webauthn.js alone, so no page bundle, entry or chunk, carries the COSE key,
// SPKI and authenticator data readers for it.
const WEBAUTHN_REGISTRATION_CHECK = "the public key is not the attested credential key";
// The modules that check needs, as an entry's source map names them. SHA-256 is not one: the journey
// engine chunk and the signature verifiers use it, so it stays in the core chunk (vite-bundle.ts, coreModules).
const WEBAUTHN_VERIFIER_SOURCES = /\/render\/webauthn\/(?:registration-verify|cose-key|spki|authenticator-data)\.ts$/;
// The lazy chunks a failed load is retried for by a new URL (vite.config.ts, retryableChunkImports):
// that changes the URL of the chunk asked for and of none it imports, so each imports only its
// bundle's entry and core chunk, which are loaded already.
const RETRIED_CHUNKS = /^datum-(form|builder)-(?:webauthn|journey-engine-chunk)-.+\.js$/;
// The class and the error wording stay in the bundle (an instanceof target, a sync helper); the
// chunk imports them rather than carrying a second copy.
// Matched in any quotes: the minifier may print a string literal as a template literal.
const WEBAUTHN_ERROR_CLASS = /["'`]WebAuthnError["'`]/;
// server-validator.ts: the reply reader's message, which the bundle's wrapper never spells.
const VALIDATOR = "without an errors array";
// The error class the validator throws stays in the bundle too: `error instanceof
// JourneyValidationHttpError` must name one class on both sides of the chunk boundary.
const VALIDATOR_ERROR_CLASS = /["'`]JourneyValidationHttpError["'`]/;

// Budgets: the two chunks split out of the entry are held below,
// with a tenth of room. datum-form.js (with its core chunk) is held to the gzip gate in check-bundles.mjs.

/**
 * Lazy chunk budgets in KB: measured 13.8 KB (WebAuthn, with the key-type policy and the verdicts of
 * unreadable signatures, and the COSE key, SPKI and authenticator data readers, which left the
 * entry's first load with verifyRegistration) and 1.5 KB (server validator), plus a tenth, rounded up.
 */
const CHUNK_BUDGETS_KB = [
  [/^datum-form-webauthn-.+\.js$/, 15],
  [/^datum-builder-webauthn-.+\.js$/, 15],
  [/^datum-form-server-validator-.+\.js$/, 2],
  [/^datum-builder-server-validator-.+\.js$/, 2]
];

export default function guard({ entryText, files, read, chunksOf, expect, sizeKb, sourcesOf }) {
  const sentinels = [
    ["WebAuthn signing provider", WEBAUTHN_SIGNING],
    ["WebAuthn registration ceremony", WEBAUTHN_CEREMONY],
    ["server validator", VALIDATOR]
  ];
  for (const [entry, bundle] of [
    ["datum-form.js", "datum-form"],
    ["datum-builder.js", "datum-builder"]
  ]) {
    const text = entryText(entry);
    for (const [label, sentinel] of sentinels) {
      expect(
        !text.includes(sentinel),
        `${entry} (with its core chunk) carries the ${label}; it belongs in a lazy chunk`
      );
      expect(
        chunksOf(bundle).filter((name) => name.endsWith(".js") && read(name).includes(sentinel)).length === 1,
        `exactly one ${bundle}-*.js chunk should carry the ${label}`
      );
    }
    expect(
      WEBAUTHN_ERROR_CLASS.test(text),
      `${entry} (with its core chunk) should keep WebAuthnError (an instanceof target) in the bundle`
    );
    for (const name of chunksOf(bundle).filter(
      (name) => name.endsWith(".js") && read(name).includes(WEBAUTHN_SIGNING)
    )) {
      expect(
        !WEBAUTHN_ERROR_CLASS.test(read(name)),
        `${name} carries a second WebAuthnError class; it imports the bundle's`
      );
    }
    expect(
      VALIDATOR_ERROR_CLASS.test(text),
      `${entry} (with its core chunk) should keep JourneyValidationHttpError (an instanceof target) in the bundle`
    );
    for (const name of chunksOf(bundle).filter((name) => name.endsWith(".js") && read(name).includes(VALIDATOR))) {
      expect(
        !VALIDATOR_ERROR_CLASS.test(read(name)),
        `${name} carries a second JourneyValidationHttpError class; it imports the bundle's`
      );
    }
  }
  for (const entry of ["datum-form.js", "datum-builder.js"]) {
    const carried = sourcesOf(entry).filter((source) => WEBAUTHN_VERIFIER_SOURCES.test(source));
    expect(
      carried.length === 0,
      `${entry} (with its core chunk) carries ${carried.join(", ")}; the signature verifiers' readers and verifyRegistration load in the lazy WebAuthn chunk`
    );
  }
  for (const name of files.filter((name) => /^datum-(?:form|builder)(?:-.+)?\.js$/.test(name))) {
    expect(
      !read(name).includes(WEBAUTHN_REGISTRATION_CHECK),
      `${name} carries verifyRegistration (a server's check, exported by datum-webauthn.js alone)`
    );
  }
  for (const name of files.filter((name) => RETRIED_CHUNKS.test(name))) {
    const bundle = name.split("-")[1];
    const allowed = [`datum-${bundle}.js`, ...files.filter((file) => file.startsWith(`datum-${bundle}-core-`))];
    const own = [...read(name).matchAll(/\b(?:from|import)\s*["']\.\/(datum-[A-Za-z0-9_.-]+?\.js)["']/g)]
      .map((match) => match[1])
      .filter((imported) => !allowed.includes(imported));
    expect(
      own.length === 0,
      `${name} imports ${own.join(", ")} statically; a retry of this chunk cannot ask for those again, so they belong in the entry or its core chunk`
    );
  }
  for (const [pattern, limit] of CHUNK_BUDGETS_KB) {
    for (const name of files.filter((name) => pattern.test(name))) {
      expect(sizeKb(name) <= limit, `${name} is over its ${limit} KB budget; the lazy chunk has grown`);
    }
  }
  // The chunks beside the form bundle exist under their own names, so a deploy copies them.
  expect(
    files.some((name) => /^datum-form-webauthn-.+\.js$/.test(name)),
    "datum-form-webauthn-*.js chunk is missing"
  );
  expect(
    files.some((name) => /^datum-form-server-validator-.+\.js$/.test(name)),
    "datum-form-server-validator-*.js chunk is missing"
  );
}
