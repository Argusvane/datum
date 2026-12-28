# datum-host-tck: the Datum host test kit

The wire contract of every Datum endpoint as JUnit 5 test interfaces over a base URL, so every JVM host binding is held to the
same statuses, codes, bodies and headers. The kit speaks HTTP only and depends on no Datum library and no framework:
a binding is judged by its answers, never by code it shares with the kit.

## The contracts

| Interface | Capability | What it holds the host to |
|---|---|---|
| `SubmissionsContract` | `submissions` | story one over the kit's fixture form: the golden control documents (CTL-01 accepted with a digest, CTL-02 to CTL-04 refused with the kernel's errors), the journey check, 409 `form.outdated`, 415 `unsupported_media_type`, 413 and 400 `bad_document`, 404 `form.notFound`, every delivery a new submission: the same body twice is two records with one digest; any other member beside the document is 400 `bad_document`, on a delivery and on a check, and so is a bare document; the fixture's `born`, a type only the definition's `kinds` map gives a base, is checked as that base (a host serving an older copy of the fixture, without `born`, fails this: install the fixture again); a document out of shape, too deep, or with a locale that is no language tag is 400 on a delivery and a check; a signed document no passkey made is 503 `signing.not_set_up` where the host verifies no passkey, and 422 `signature.invalid` where it does, after the answers were judged; a journey is judged by the path its answers take |
| `SubmissionsDryRunContract` | `submissions-test` | `POST /submissions/test` reports the golden values, as one flat report of exactly 14 members, accepted or refused; a bare document and any member beside the document (a `logLevel`) are 400 `bad_document`; what a delivery is refused for before any run, the dry run is refused for too, and an unknown journey is a report with no run. Sent as the person |
| `InspectContract` | `inspect` | `POST /inspect` answers every op for a posted definition and for a form by its key, takes nothing else (400 `bad_document`), and relays the program's own refusal in a 200. Sent as the person |
| `ConventionsContract` | `conventions` | the reading rules of every JSON write route the other named capabilities bring (submissions, dry run, inspect, PDF, builder): CNV-01 only `application/json` in UTF-8, whatever its letter case and other parameters (415); CNV-02 strict JSON, never echoed (an empty or truncated body, a second value, a repeated member, `1e999`, a lone surrogate, a NUL in a member's name or as a raw byte, 300 levels, a byte that is not UTF-8, a byte order mark: 400 `bad_document`); CNV-03 an object (400 `bad_document`; the builder's create, whose body is the definition, 422 `definition.notRecord`); CNV-04 the 1 MiB limit with a `Content-Length` and chunked (413), judged after the type and before the parse; CNV-05 the author's copy is `no-store` (skipped without `builder-enabled` and `build-form`). In a test class the routes are those of the contracts it implements beside this one. Sent as the person, whatever the route |
| `FormsContract` | `forms` | the public copy under its key and the catalog key `id@version` (never the server-secret rule), the ETag (the SHA-256 of the canonical JSON) and its 304, 404 `form.notFound` with no `field`, and with the builder off a 404 without ETag or secret for the author's copy (`?public=false`); FRM-05 no route writes a form or its translations with the builder off: the framework's 404 or 405, never Datum's `errors`, or a 401 or 403 of the application's own security (skipped with `builder-enabled`); FRM-06 the translations as `{catalog}` with their ETag, `Cache-Control: no-cache` and 304, by the form's id alone (`id@version` is 404); FRM-07 no CORS header of the host's own; FRM-08 a `?public` that is neither `true` nor `false` is 400 `bad_request` naming `public` (asked as the person who may build when the builder is on, and skipped then without a build form); FRM-09 a read answers no `HEAD` (405 with `Allow`); FRM-10 a conditional read of the definition and the translations: `If-None-Match` by its grammar (a tag without quotes, or a list that holds anything but tags, names nothing; a weak tag or a list of tags does), and an `If-Match` that names another copy is 409 `form.outdated` with the current `ETag`; FRM-11 a version asked for by its hash (`?sha256=`, whatever the value) is 400 `bad_request` naming `sha256`, asked by a visitor whether the builder is on or off, and, with the builder on and a build form, for the author's copy of that form (`?public=false&sha256=`) too |
| `DataSourcesContract` | `data-sources` | a data source's items; the locale (`Accept-Language`, and `?locale` before it), the form and the other parameters reach the provider; 404 `data_source.notFound`; 503 `data_source.unavailable` with no `Retry-After` and nothing of the cause; no `HEAD` |
| `AssetsContract` | `assets` | `host.json` (`no-cache`; the bases, the CSRF names, the bindings), the immutable bundles under the build id, each with its SHA-256 as the `ETag` and the 304 that earns (AST-06), the glue, the builder's files following the builder switch, no path out of the assets; `host.json`, the glue and a bundle answer `HEAD` too |
| `PdfContract` | `pdf` | posted answers print (sealed with a test certificate when the host holds a key), refused answers and signed documents do not, sign seals with the server's own key, the server's chain (no `HEAD`), every member of the verify report, what it says of a sealed PDF that was changed or added to, the body `{document, layoutId, locale, options}` and nothing else, every refusal with its status and code, a form's own layouts, a host with no key, an RSA signature over each SHA-2 digest, the file's name and what the headers say of its seal |
| `TsaContract` | `tsa` | a granted RFC 3161 token over the digest and nonce, a rejection that names what was wrong, 403 for any cookie (the default rule, a plain `a=b` included) then 415 then 413, the certificates in PEM and DER (no `HEAD`), an open server that reads no key, and a server for clients that locks an address out after too many wrong ones |
| `PasskeysContract` | `passkeys` | the signing block, who may ask for a challenge, the challenge's shape, the register refusals in order, a person's list (no `HEAD`), 404 for another person's passkey, the shape of a request and the two 404s of a form, the contexts (the other person must be no tester), what a token is bound to, 503 `signing.not_set_up` before the caller is judged (a host without passkeys set up runs that case and skips those that need a challenge), and what a form asks of the signature on a delivery: one, over the form's scope and statement, by a passkey the host knows, judged after the answers (skipped unless the signing form is `datum-security-suite-b` and the submissions and validate routes are on). From `@Order(1610)` on it registers and signs with the kit's own `SoftwareAuthenticator`: a registration and its refusals, `deleted` and `removed`, the check route and its counter, a signed submission taken once, real signatures that do not cover it, one made for another form or version, user verification, `X-Datum-Signing: unavailable`, the dry run; the owner alone with `passkey-owners`, and the signing window with `signing-window`; a revoked passkey with `revoke-path`, a passkey made at another form with `other-signing-form`, a challenge that has expired where one holds 30 seconds or less, and the throttle of the passkey routes with `passkey-flood` |
| `BuilderContract` | `builder` | only someone who may build saves or reads the author's copy (the application's security refuses 401 or 403 before the form is looked for, body unchecked), `If-Match` read strictly and 409 with the current `ETag`, the kernel's 422s with a place and a sentence each, id rules, 409 `form.exists`, the author's copy with its 304 and 409, what a create answers, warnings in words and as `{code, where}`, the languages a save drops, removes and renames, the grammar of `X-Datum-Locale-Changes`, and the translations' shape, `ETag` and refusals. The cases put the form and its translations back; one creates a form named `datum-tck-<number>`, which stays |
| `BuilderReadOnlyContract` | `builder-read-only` | over a form repository that cannot save: the builder's reads answer as ever; every create and save is 501 `forms.readOnly` and stores nothing; 404, 415, 413, 409 and 400 are refused before it, and the shape, the id, a form that exists and the language changes are not reached; a translations write is stored |
| `HardeningContract` | `hardening` | with the kit's hostile rule module registered for the fixture form (`TckFixtures.HARDENING_RULES`): a looping validator is cut within the budget, memory without bound and a 40 MiB answer are refused, a rule that imports the engine's own module to forge an outcome refuses the run (its run fails on the import nobody handles, or its answer frame refuses the bytes; a host on the page's sandbox does neither and does not pass that case, though nothing is forged there), and the next submission answers as before. A run that gave no verdict is 503 with its code (`wasm.execution_error`, `outcome_too_large`) and no `Retry-After`, on a delivery, a journey check and a dry run alike; only a verdict the kernel reached (`validator.failed`) is 422; never 200 or 500. A warning the module gives is a check's note, on neither a receipt nor a 422. The dry run is sent as the person, the rest as a visitor |
| `RuntimeDownContract` | `runtime-down` | a runtime that could not prove its program (an unreadable one, or the kit's `TckFixtures.STALE_PROGRAM` below the ABI floor) answers 503 `server.unavailable` to every submission and check, and to a print and a verify when the PDF routes are on, with no `Retry-After` |
| `ProblemDetailsContract` | `problem-details` | a refusal is `application/problem+json` (`type`, `title`, `status`, `detail`, `code`) with the code's sentence as the `detail` and the same `errors` list, and carries no `correlationId`: only a 500 does; PRB-02 a parameter that is not valid, another copy's tag in `If-Match` and a delivery of broken JSON each have their code's sentence as the `detail` and as the first error's `message` |
| `HostContextContract` | `host-context` | the host judges `host.` rules with a context it works out itself (ADR 0142), over the kit's fixture `datum-host-context` (`name` required; `admin_note` required and shown only when `host.role = "admin"`): HCX-01 header `X-Datum-Test-Role: admin` refuses `{name}` with `{field: "admin_note", code: "required"}` on the check (journey and page scope) and 422 on a delivery; HCX-02 `user` accepts; HCX-03 no header (no context) accepts, the dry run naming `admin_note` in `visibilitySkipped`; HCX-04 `user` with a document that forges `hostContext` (on the envelope and its submission), a `host` answer and an `admin_note` answer is still accepted, and the dry run's `values` hold no `admin_note`. Sent as the person, whatever the route |
| `FloodContract` | `flood` | 429 `flood` with `Retry-After`, from the per-form limit (FLD-01, the refused CTL-02 document at most 120 times, then an inspect question, a print and a verify at most 62 times each where those routes are on) and from the address limit (FLD-02, a body that does not parse at most 400 times: the address limit counts a request before its body is read, never one of the wrong `Content-Type`, and never a read), and on the PDF routes of the same address (FLD-03, skipped when they are off) and the inspect route (FLD-04, which waits for the next window and spends it on that route alone; skipped when it is off); the inspect questions and the dry run are sent as the person, the rest as a visitor; numbered last because it spends the request budget |

Every reply meets the same rules before a contract sees it (`WireRules`, the Node kit's `wireProblems`): no 5xx but a typed 503 and the 501 `forms.readOnly`; JSON on
a JSON route; a Datum error names at least one entry, each with `field`, `code` and `message` only, as text; a code
with a sentence of the host's (site/docs/codes.md, "What a host says with a code") says exactly that one; a write's reply and every
error are `Cache-Control: no-store`.

The hardening subset needs two test deployments: one that registers the kit's
hostile rule module for the fixture form (a `SandboxRulesProvider` answering `TckFixtures.hardeningRules()` on Spring
Boot) for `hardening`, and one started with `datum.runtime.programs.sandbox` set to the kit's stale program and
`datum.runtime.fail-fast=false` for `runtime-down`. Never register the hostile module in a deployment people use.

The `host-context` subset needs a test deployment that serves the kit's host context fixture
(`TckFixtures.HOST_CONTEXT_FORM_RESOURCE`, `META-INF/datum-tck/host-context-form.json`; on Spring Boot add
`DatumTck.HOST_CONTEXT_FORM_LOCATION` to `datum.forms.locations`), switches the dry run on, and wires a TEST-ONLY host
context provider: for `datum-host-context` only, `{"role": <value>}` when the request carries `X-Datum-Test-Role`, and no
context when it does not, whoever is signed in (on Spring Boot a `HostContextProvider` bean, as `SubmissionsHostContextIT` in the submissions
example declares it). The fixture is written by hand, not generated; the Node kit is to ship the same bytes. A client
chooses that header, so never wire such a provider where real submissions are taken.

The `data-sources` subset needs a TEST-ONLY `DataSourceProvider` for the kit's two sources: `TckFixtures.ECHO_SOURCE`
(`datum-tck-echo`) answers one item each for `locale`, `form` and `q` (the name as the value, what the request said or the
empty string as the label), and `TckFixtures.FAILING_SOURCE` (`datum-tck-fails`) throws an exception whose text holds
`TckFixtures.SOURCE_MARKER`. The submissions example's `HostCheckConfiguration` and `SubmissionsExampleIT` declare it.

The fixture form is the security suite's endpoint fixture (`datum-security-suite`, version 1) and the expected
verdicts are its golden file; the asset generation writes both to `target/datum-assets/datum-host-tck/` and the build puts them in the jar under `META-INF/datum-tck/`. A host under
test serves that form: on Spring Boot add `DatumTck.FIXTURE_FORM_LOCATION` to `datum.forms.locations`.

## The routes under test must be switched on

Every Datum route is off until the host enables it. A contract against a route the host never mapped
fails with the host's own 404, so the deployment under test sets the switches for the capabilities it names. On
Spring Boot (the Node kit's preflight, `datum-host-check`, names the same property when it finds a route off):

| Capability | Switches |
|---|---|
| `submissions` | `datum.web.api.endpoints.submissions=true`, `datum.web.api.endpoints.validate=true` |
| `submissions-test` | `datum.web.api.endpoints.test=true` |
| `forms` | `datum.web.api.endpoints.definition=true` |
| `inspect` | `datum.web.api.endpoints.inspect=true` |
| `data-sources` | `datum.web.api.endpoints.data-sources=true` |
| `problem-details` | `datum.web.api.problem-details=true`, `datum.web.api.endpoints.definition=true` and `datum.web.api.endpoints.submissions=true` |
| `assets` | `datum.web.assets.enabled=true` (and `datum.builder.enabled=true` for the builder's files) |
| `builder` | `datum.builder.enabled=true` and `datum.web.api.endpoints.definition=true` |
| `pdf` | `datum.web.api.endpoints.pdf`, `fill`, `sign`, `verify`, `certificate` set to `true` |
| `tsa` | `datum.tsa.enabled=true` |
| `passkeys` | `datum.webauthn.enabled=true` (and `datum.web.api.endpoints.submissions=true`, `datum.web.api.endpoints.validate=true` for the tests of a delivery's signature) |

The `flood` capability also needs throttle settings it can reach from one address: a per-form limit FLD-01 reaches within 120
posts and an address limit above the rest of a whole kit run that FLD-02 reaches within 400 bodies that do not parse. On
Spring Boot: `datum.web.throttle.limit=30` and `datum.web.throttle.address-limit=300` (a full kit run sends about 230 counted
requests before FLD-02, the PDF contract apart). FLD-04 waits for the window to end (`Retry-After`), so a flood run takes up
to a minute longer on the default `datum.web.throttle.window`, which may be two minutes at most. The inspect questions and the dry run are sent as the person (`person.header.<Name>`), for a
host that keeps those routes for some people; every other request of the flood contract is a visitor's. The dry-run, inspect,
conventions and host context contracts send every request as the person, and the hardening contract its dry run, for a host
that asks for a sign-in on those routes; a target that names none sends them as a visitor. FLD-04 has to spend the
whole address limit on inspect questions before one window ends. Where signing in checks a password hash each time, as HTTP Basic
does on the `webflux-pdf` example, run `flood` on a boot of its own with `datum.web.throttle.limit=10`,
`datum.web.throttle.address-limit=130` and `datum.web.throttle.window=2m`. Keep the address limit above 120: FLD-01 posts up to
120 submissions, and a lower address limit would answer them in place of a per-form limit that is missing. Boot a fresh deployment for it: the flood cases spend the address's budget.

The Spring examples under `integrations/jvm/examples` carry the switches they use in their `application.yml`; the CI job
boots the ui example with them passed explicitly.

## In a host's own tests

A test class implements the contracts of the capabilities it has and answers `target()`. The methods run by
`@Order`: `HostContract` declares `@TestMethodOrder(MethodOrderer.OrderAnnotation.class)`, which JUnit reads for
every implementing class, and a class that names another orderer is refused before its first test. The contracts
number theirs from 1100; a host's own tests use numbers below 1000. An own test without `@Order` runs after the
contracts and before the flood contract (`Order.DEFAULT + 9000` and `+ 9001`), so it is never throttled by it:

```java
@SpringBootTest(webEnvironment = RANDOM_PORT)
class MyFormsIT implements SubmissionsContract, FormsContract, AssetsContract {
    @LocalServerPort int port;
    @Override public HostTarget target() { return DatumTck.local(port); }
}
```

`DatumTck` comes with `datum-spring-boot-starter-test`; the Spring examples under `integrations/jvm/examples` run every
contract this way. `HostTarget` carries the paths a host changed, whether the builder is on and the server signs PDFs,
the forms the passkeys and builder contracts use, and a `RequestDecorator` that makes a request a signed-in person's
(a session cookie, a CSRF token, credentials).

## Against a deployed application

```sh
java -cp "datum-host-tck.jar:<junit-jupiter, junit-platform-launcher, assertj, jackson-databind, java-json-canonicalization>" \
  com.argusvane.datum.tck.HostTck \
  datum.tck.base-url=https://forms.example datum.tck.capabilities=submissions,forms,assets \
  datum.tck.person.header.Authorization="Bearer ..."
```

Keys: `datum.tck.base-url`, `capabilities`, `api-path`, `assets-path`, `tsa-path`, `webauthn-path`,
`builder-enabled`, `pdf-signing`, `pdf-bindings`, `pdf-layouts`, `pdf-seal`, `tsa-client-key`, `webauthn-origin`, `passkey-owners`, `signing-window`, `passkey-flood`, `revoke-path`, `signing-form`, `other-signing-form`, `build-form`, `header.<Name>`, `person.header.<Name>`,
`other-person.header.<Name>`, `csrf`, or `--config tck.properties`. Each capability runs as its own launcher execution in a
fixed order (flood last), without reading `junit-platform.properties` or `junit.*` system properties, so a CI
setting such as a random order cannot reorder the contracts. Exit 0 when every selected contract passed and each
named capability had at least one test succeed; 1 when a test failed; 2 for a usage error, including a capability
whose every test was skipped for a missing key (`builder` without `build-form`, `passkeys` without `signing-form`).
The PDF signing tests are skipped, not passed, unless `pdf-signing=true`. The layouts tests are skipped unless `pdf-layouts=true`: the host serves `DatumTck.PDF_LAYOUTS_FORM_LOCATION` and `DatumTck.PDF_CHOSEN_LAYOUTS_FORM_LOCATION`. With `pdf-seal=true` (the host has `datum.pdf.seal.enabled` on) a host with no signing key has to refuse every print, 503 `server.unavailable`, and the tests that need a print are skipped. The timestamp contract's test of a server for clients is skipped unless `tsa-client-key` names a key it knows, and leaves the address locked out until `datum.tsa.flood.window` ends. The per-route test (`twoRoutesOnOneHostGetEachRoutesCatalogPdfTheme`) is skipped unless `pdf-bindings=true`: the host serves the fixture form and its copy `datum-security-suite-b` (`DatumTck.FIXTURE_FORM_B_LOCATION`), `datum.bindings.*` routes the copy to a binding whose catalog PDF theme is the kit's `datum-host-check-pdf` (`DatumTck.FIXTURE_PDF_THEME_LOCATION` as `datum.bindings.pdf-themes.datum-host-check-pdf`) and the fixture form to one with another, and each PDF names its route's theme in `X-Datum-Pdf-Theme` and is drawn under it: the theme's text colour `#123456` is in the copy's content streams and not in the fixture form's.
`datum.tck.csrf=cookie:<cookie>:<header>` (for example `cookie:XSRF-TOKEN:X-XSRF-TOKEN`, Spring Security's cookie token) is the Node
kit's `--csrf` recipe: the token cookie any earlier reply set (else the cookie of a `GET <base-url>/`) is echoed as the header on every
write and as the cookie on every request, one token per person (visitor, person, other person), so a host that guards its writes can be
judged by the kit; a host that hands out no token fails the first write by name, and a value that is not `cookie:<name>:<header>`
is a usage error (exit 2).
The submissions, builder and passkeys contracts write (accepted documents, a saved version, passkeys);
run them against a test deployment. Each passkeys test removes the passkeys it registered, passed or failed; the host keeps one that
signed a stored submission, with its label cleared.
The passkeys contract signs with `SoftwareAuthenticator`, a test tool and never a person's passkey: a key and a credential id made anew for each
passkey, on the JCA, with no browser. Its origin is `webauthn-origin`, one of the host's own (the base URL's unless given). `passkey-owners=true`
says the host takes a signature from the passkey's owner alone, and `signing-window` how many seconds old or new a signature may be
(`datum.webauthn.window`): without them the two tests of those rules are skipped.
`revoke-path=/some/path` has the contract revoke a passkey with `POST <base-url>/some/path/<passkey id>` as its owner, any 2xx; `other-signing-form`
names a form whose passkeys do not sign the signing form. `passkey-flood=true` spends the host's limits, so later requests are 429
until the throttle's window ends. The per-form limit has to be under 120, and the address limit under 700 and more than twice the per-form limit
plus 20 (20 and 100, say), with room for what the other tests send in the same window: the order runs those two tests last, and a host of its own suits them best.

## And the security suite

The kit proves the positive wire contract a host promises. The security suite's endpoint mode
(`packages/conformance-suite`, `datum-security-check --endpoint <url> --form datum-security-suite --profile submissions`)
complements it from the other side: it sends attack vectors (forged outcomes, smuggled journey members, oversized and
malformed bodies, replays) at the same receiving routes and reports PASS or FAIL per vector. A release runs both
against the same packaged example: the kit for "answers as specified", the suite for "refuses what it must".
