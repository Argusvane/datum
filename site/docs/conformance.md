# Conformance suite

The conformance suite is three commands that check Datum's server side from outside:

- `datum-security-check` attacks the validation gate, the sandbox program that judges every submission.
- `datum-host-check` holds a server host to the wire contract of its endpoints.
- `datum-binding-check` holds a design-system binding to what the renderer asks of it.

Each prints a result per case, writes a report and ends with an exit code a CI job can act on.

All three come from the `@argusvane/datum-conformance-suite` package and need Node 22 or newer. Install it in the project the checks run from:

```sh
npm install --save-dev @argusvane/datum-conformance-suite
npx datum-host-check --endpoint https://forms.example --capabilities forms
```

Without installing it, `npx --package @argusvane/datum-conformance-suite <command>` fetches the package for one run.

To work on the suite itself, build it from a checkout of the repository with `npm run setup -- engine packages/*-wasm-host packages/pdf-kernel packages/submissions packages/conformance-suite`, then `npm run conformance-suite:build`. Run each command as `node packages/conformance-suite/bin/<command>.mjs` with the same arguments.

## Where each one fits

| Moment | Command |
|---|---|
| Before a deployment serves a form | `datum-security-check` against the program you ship, then against the running server |
| In CI, after every build | `datum-security-check --program`, and `datum-host-check` against a test deployment |
| Writing a host for a framework | `datum-host-check` until every capability passes |
| Writing a binding | `datum-binding-check` until every case passes |

The suite is not a penetration test. A pass means the gate or host behaved as the contract says on every case that ran, so read the skipped and pending cases before you quote one.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Every selected case passed |
| 1 | A case failed |
| 2 | Usage or configuration error, or a named capability asserted nothing |
| 3 | Inconclusive: the check could not finish (the server, a fixture form or a switch is missing, rate limited out) |
| 4 | The tool itself broke |

`datum-binding-check` has two cases of its own:

- **Code 3** is a failed preflight: Playwright, esbuild or the browser missing, or an asset out of reach. It is non-zero on purpose, so a CI job never reads "could not check" as a pass.
- **Code 2** is an assets file that is missing or is not JSON, a usage error.

## datum-security-check

It sends attack vectors at the validation gate: forged outcomes, answers a choice does not offer, smuggled journey members, oversized and malformed bodies, runaway rules, replays. Each vector has an id such as `ISO-03` and is reported PASS, FAIL, WARN, SKIP, XFAIL, XPASS or ERROR. Failures come first in the report, each with the expected and the observed result.

Run it against a built sandbox program, which needs nothing else, or against a live server.

```sh
datum-security-check --program packages/datum/dist/datum-sandbox-program.js --format json,md --out report/
datum-security-check --endpoint https://forms.example --form datum-security-suite --out report/
```

Endpoint mode needs one fixture form installed on the server. `datum-security-check fixture --format submissions` prints the body to create it, and `fixture` alone prints the definition.

- **Default.** Only the validate route is read.
- **`--allow-writes`.** It also posts submissions, and only to a form you vouch for with `--i-installed-the-suite-fixture`.
- **Never.** The suite never sends PUT or DELETE to a form route and never follows a redirect, apart from the builder profile below.

| Flag | Effect |
|---|---|
| `--program <file>` | Check this sandbox program. It runs on the engine of the page and the Node.js hosts |
| `--qjs-wasm <file>` `--qjs-sha256 <hex>` | Run the program on `qjs-wasi.wasm` instead, the engine of the Spring Boot and FastAPI hosts, as they run it: a fresh instance per call under node:wasi, behind the same run script and answer frame. The file is refused unless it has this SHA-256. The budget is the servers' default, 5 s, where a vector names none, and a call is held to the servers' fixed C stack: one that reaches its floor is no answer, as on a server |
| `--manifest <file>` | Check the program against its release `manifest.json` |
| `--abi-floor <x.y.z>` | Require a later sandbox interface version within the suite's major (1.0.0 is the floor) |
| `--budget-profile node\|browser` | The nominal evaluation budget the time bounds are multiples of: `node` (the default) or `browser` |
| `--golden <file>` | Judge against this golden file instead of the bundled one |
| `--plugins <module.js>` | Register this rule module in every sandbox. Repeatable. Use it to attack a host with the modules it really registers |
| `--parity` | Compare the in-browser engine with the program |
| `--all` | Program and parity together, plus the endpoint when given |
| `--pdf-program <file>`, `--pdf` | Render hostile answers through the PDF program and inspect the bytes |
| `--endpoint <url>` `--form <id>` | Attack a live server; `--form-version` defaults to `1` |
| `--public-definition-url <url>` | Where the public copy of the form is read. A form that carries the fixture marker there may be posted to under `--allow-writes`, as an alternative to `--i-installed-the-suite-fixture` |
| `--auth-header "Name: value"`, `--header`, `--cookie` | Credentials for the server; never printed |
| `--max-requests` `--delay-ms` `--timeout-ms` `--body-limit` | Request budget (defaults 400, 250, 30000, 1048576) |
| `--builder` | The builder profile: saves hostile definitions into a form of its own, then deletes it; needs `--allow-writes` |
| `--builder-form <id>` | The id of the form the builder profile makes |
| `--state-file <path>` | Where the builder run records what it made, so `builder-cleanup` can remove it (default `./.datum-security-run.json`) |
| `--definition-limit <bytes>` | The largest definition the builder profile saves (default 8 MiB) |
| `--max-saves N` | The most saves the builder profile makes (default 60) |
| `--dry-run` | Builder profile: print the requests it would send and send none |
| `--only`, `--skip` | Ids or classes, comma separated (`ISO-03`, `isolation`) |
| `--gate release\|full` | `release` is the default; `full` also runs pending and heavy vectors |
| `--fail-on fail\|warn` | `warn` makes a WARN or XPASS fail the run |
| `--heavy` | Add the vectors that need seconds and hundreds of megabytes |
| `--format json,md`, `--out <dir>` | Report formats (default `md`); `--out -` prints to stdout |
| `--quiet` | Print only errors |
| `--json`, `--help`, `--version` | `--json` goes with `list`; the others print usage and the version |

The vector classes are `abi`, `builder`, `canonical`, `context`, `control`, `definition`, `files`, `isolation`, `journey`, `options`, `output`, `parity`, `receiver`, `resource`, `secrecy` and `test`, and an id is the class's short code and a number.

Subcommands:

- `list [--json]` prints the vector catalogue.
- `explain <id>` shows what one vector sends and expects.
- `fixture` prints the fixture form.
- `builder-cleanup --endpoint <url>` removes what a killed builder run left.

The JSON report has a `schemaVersion` and a schema shipped with the package.

## datum-host-check

It checks that a host answers the endpoint catalog correctly:

- Status codes, error codes and bodies.
- The order of the receiving pipeline.
- That no reply is a 5xx other than a typed 503, or the 501 of a repository that cannot save.

It runs one group of cases per capability, always in the order of the table below, whatever order `--capabilities` names them in. `flood` is last because it spends the request budget.

| Group | What it holds the host to | What the host needs |
|---|---|---|
| `submissions` | The control documents, the journey check and its one verdict shape (`{accepted, errors, notes?}`, blocking errors only), a strict check request (`{document, scope, pageId?}`, else 400 `bad_document`), the refusals before the program (409, 415, 413, 400, 404), every delivery a new record (the same document posted twice is two receipts), a bare document or any other member beside the document refused (400 `bad_document`), a document out of shape, too deep or with an unusable locale, a signed document no passkey made (503 `signing.not_set_up`, or 422 `signature.invalid` on a host that verifies passkeys, which judges the answers first), a journey judged by the path its answers take | The fixture form installed; at least 20 submissions a minute from one address |
| `submissions-test` | `POST /submissions/test` reports the control values, and the report is one flat object of exactly 14 members, whether the document is accepted or refused; a bare document or any member beside the document is refused (400 `bad_document`), and so is what a delivery is refused for before any run; an unknown journey is a report with no run. Sent as the person (`--person-header`) | The dry-run route on |
| `inspect` | `POST /inspect` answers every op for a posted definition and a form by its key, refuses any other body (400 `bad_document`), and relays the program's own refusal in a 200. Sent as the person (`--person-header`) | The fixture form installed; the inspect route on. It is an author's route: a test deployment, unless it is restricted |
| `conventions` | How every JSON write route of the other named groups reads its body: only `application/json` in UTF-8 (415), strict JSON that is never echoed (400), an object (400), the body limit with a length and chunked (413), in that order. The author's copy is `no-store`. Sent as the person (`--person-header`), whatever the route | At least one of `submissions`, `submissions-test`, `inspect`, `pdf` or `builder` in the same run, and the default body limit |
| `forms` | The public copy under its key and `id@version`, its `ETag`, the conditional reads (304, 409 `form.outdated`), 404 `form.notFound`, 400 naming a parameter that is not valid, the translations, no `HEAD`, no CORS header, no write route with the builder off | The fixture form installed |
| `data-sources` | The items, the locale, form and other parameters reaching the provider, 404 `data_source.notFound`, 503 `data_source.unavailable` with nothing of the cause | A test deployment that wires a test-only provider for `datum-tck-echo` and `datum-tck-fails` ([what they answer](https://github.com/argusvane/datum/blob/main/docs/conformance-suite.md)) |
| `assets` | `host.json`, the immutable bundles and their `ETag`, the glue, the builder's files, no path out of the assets | `--builder-enabled` when the host serves the builder |
| `builder` | Only someone who may build saves or reads the author's copy, `If-Match` and 409, the program's 422s with their place and words, id rules, 409 `form.exists`, what a create answers, warnings, `X-Datum-Locale-Changes` and the languages a save removes, the translations read and saved | `--build-form`, and person headers for an author and a viewer. The cases put the form and its translations back; one leaves a new form named `datum-tck-<number>` |
| `builder-read-only` | Over a form repository that cannot save: the reads answer as ever, every create and save is 501 `forms.readOnly` and stores nothing, the checks that come before it still refuse, and a translations write is stored | A test deployment with a read-only repository (the default), the builder and the definition route on; `--build-form` and a person header |
| `pdf` | Posted answers print and refused or signed ones do not, `/pdf/sign` seals with the server's own key, the chain, every member of the verify report, a sealed PDF that was changed or added to, an RSA signature over each SHA-2 digest, the file's name, what the headers say of its seal and of a missing timestamp, a body with any other member refused (400 `bad_document`), the refusals (400, 404, 409, 413, 415, 422, and 503 with no key), a form's own layouts, the PDF theme per route | The fixture form; `--pdf-signing`, `--pdf-layouts` and `--pdf-bindings` for the cases that need them |
| `tsa` | A granted token under the server's policy, a rejection that says why, 403 for any cookie then 415 then 413, the certificates in PEM and DER. An open server reads no key; one for clients answers 401 without a key, and 429 to everything after too many wrong ones | The [timestamp server](/timestamps) on; `--tsa-client-key` when it is for clients only |
| `passkeys` | The signing block, who may ask for a challenge, the challenge's shape, the register refusals in order, a person's list, 404 for another person's passkey, the contexts of a request, what a token is bound to, 503 `signing.not_set_up` where passkeys are not set up, and what a form asks of the signature on a delivery. With a software passkey of its own the kit then registers, lists, checks and removes passkeys, and sends submissions that are signed, changed, replayed, signed for another form, or signed without user verification. Where the deployment is set up for it: a revoked passkey, a passkey made at another form, a challenge that has expired, and the 429s of the passkey routes | `--signing-form` (the kit's `datum-security-suite-b` for the deliveries), and person headers for two people; the second is not one of the site's testers. For Spring Boot also `--passkey-owners` and `--signing-window`. `--revoke-path`, `--other-signing-form` and `--passkey-flood` for the cases that need more of the deployment, and challenges that hold 30 seconds or less for the expiry case |
| `hardening` | A looping rule is cut, unbounded memory and a 40 MiB answer are refused, a rule that imports the engine's own module to print an answer refuses the run (HRD-04). A Node host on the page's sandbox does not pass HRD-04: the import is refused and nothing is printed, but the run still answers. A run that gave no verdict is a 503 with its code and no `Retry-After`, on a delivery, a journey check and a dry run; only a rule that threw (`validator.failed`) is a 422. A warning is a check's note, never an error. The dry run is sent as the person (`--person-header`), the rest as a visitor | A test deployment that registers the kit's hostile rule module for the fixture form |
| `runtime-down` | A runtime that could not prove its program answers 503 to every submission, to a journey check and, when they are on, to the PDF routes | A test deployment started with the stale program and fail-fast off |
| `problem-details` | A refusal as `application/problem+json` with the same `errors` list, whose `detail` is the first error's sentence | A test deployment with problem details on, and the definition and submissions routes |
| `host-context` | The host reads `host.` rules from a context it works out itself, never from one the client writes. A test header stands in for a session: `admin` makes `admin_note` required, `user` and no header do not, and a document that forges the context is read as the user's. Sent as the person (`--person-header`), whatever the route | A test deployment that serves the kit's host context form, has the dry run on, and wires a test-only provider for the `X-Datum-Test-Role` header |
| `flood` | 429 `flood` with `Retry-After`, from the per-form limit (FLD-01, on an inspect question, a print and a verify too where those routes are on) and from the address limit, which counts a body that does not parse (FLD-02) and comes before the size of a body on the PDF routes (FLD-03) and the inspect route (FLD-04, which waits for a new window and spends it on that route alone); last because it spends the request budget. The inspect questions and the dry run are sent as the person (`--person-header`), the rest as a visitor | A low per-form limit (the kit posts up to 120 times) and an address limit above the rest of a kit run and below 400 (the kit posts up to 400 bodies of `{`) |

Every reply in every group is also held to the same rules: no 5xx but a typed 503 and the 501 `forms.readOnly`; JSON on a JSON route; an error names at least one entry, each with `field`, `code` and `message` only, and the [host's sentence](/codes#what-a-host-says-with-a-code) for a code that has one; writes and errors are `Cache-Control: no-store`. A run that failed (`wasm.execution_error`, `outcome_too_large`, or a registered form nested too deep, `definition.tooDeep`) is such a 503, never a 422 or a 200 verdict. The routes are listed on [the wire](/wire).

```sh
datum-host-check fixtures --out kit/
datum-host-check --endpoint http://localhost:8000 --capabilities submissions,submissions-test,inspect,conventions,forms,assets,flood --out report/
```

`fixtures --out <dir>` writes:

- The fixture form and the golden file.
- The hostile rule module (`hardening-rules.js`).
- A stale program (`stale-program.js`) the `hardening` and `runtime-down` deployments need.
- `fixture-pdf-theme.json` for the PDF theme cases.
- `fixture-pdf-layouts-form.json` and `fixture-pdf-chosen-layouts-form.json` for the layouts cases: install both beside the fixture form and pass `--pdf-layouts`.
- `fixture-host-context-form.json` for the `host-context` deployment. That deployment installs the form beside the first, turns the dry run on, and wires a test-only provider that reads the role from `X-Datum-Test-Role`. Never wire that provider where real submissions are taken.

Before a run:

1. Install the fixture form on the host, and switch on the routes each capability needs, which your [Spring Boot](/spring-boot) or [FastAPI](/fastapi) page lists.
2. Aim the kit at a test deployment, because it writes records.
3. Start a fresh application for every run: a second run inside the throttle window fails with 429.
4. For the `flood` capability set the per-form limit to 30 and the address limit to 300 (Spring Boot: `datum.web.throttle.limit=30` and `datum.web.throttle.address-limit=300`; FastAPI: `DATUM_WEB__THROTTLE__LIMIT=30` and `DATUM_WEB__THROTTLE__ADDRESS_LIMIT=300`). The kit runs from one address, and every request counts against the address limit, so 300 leaves room for the rest of a kit run and is reached by FLD-02 within its 400 tries. With the `pdf` capability too, run `flood` against a deployment of its own. FLD-04 waits for the address limit's window to end, so keep the window at two minutes or less (the default is one minute). If your host keeps the inspect route or the dry run for some people, name one of them with `--person-header`. Of the `flood` requests, the kit signs in on those only. FLD-04 has to spend the whole address limit on inspect questions before one window ends. If your host checks passwords slowly, run `flood` against a deployment of its own with a per-form limit of 10, an address limit of 130 and a window of two minutes. Keep the address limit above 120: FLD-01 posts up to 120 submissions, and a lower address limit would answer them in place of a per-form limit that is missing.

| Flag | Effect |
|---|---|
| `--endpoint <url>` | The host's base URL with its context path |
| `--capabilities a,b,c` | What the host serves; required |
| `--api-path`, `--assets-path`, `--tsa-path`, `--webauthn-path` | Where the routes are, defaults `/api`, `/datum/assets`, `/tsa`, `/api/webauthn` |
| `--builder-enabled`, `--pdf-signing`, `--pdf-bindings`, `--pdf-layouts` | Say what the host has switched on, so the cases that need it run instead of being skipped |
| `--pdf-seal` | Says the host seals its PDFs (`datum.pdf.seal.enabled`). A host with no signing key then has to refuse every print, 503 `server.unavailable`. Without a key and without this flag, the kit checks that a layout which asks for a signature says it has none |
| `--tsa-client-key <key>` | A client key of a timestamp server for clients only. That run ends with the kit's address locked out until `datum.tsa.flood.window` ends |
| `--signing-form <key>`, `--build-form <key>` | The form the passkey and builder cases use |
| `--webauthn-origin <origin>` | The origin the kit's passkeys say they are used on, when it is not the endpoint's |
| `--passkey-owners` | Says the host takes a signature only from the passkey's owner, as Spring Boot and `@argusvane/datum-submissions` do |
| `--signing-window <seconds>` | How old or new a signature may be on the host, 600 unless you changed `datum.webauthn.window` on Spring Boot or `windowSeconds` in the TypeScript package |
| `--revoke-path <path>` | A route of your test deployment that revokes the caller's passkey: `POST <path>/<passkey id>`, any 2xx. Datum has none, since only your application may revoke a passkey and keep it |
| `--other-signing-form <key>` | Another form that makes passkeys, where a passkey signs only for the form it was made at (`datum.webauthn.passkeys=form` on Spring Boot) |
| `--passkey-flood` | Lets the passkey cases spend the host's throttle limits. The per-form limit has to be under 120, and the address limit under 700 and more than twice the per-form limit plus 20: 20 and 100, for example. Run them alone, with `--only PKY-26,PKY-27`: later requests are 429 until the throttle's window ends |
| `--header Name=Value` | On every request; repeatable |
| `--person-header`, `--other-person-header` | Headers of a signed-in person and of another one. The `submissions-test`, `inspect`, `conventions` and `host-context` cases are sent as the person, and so are the dry run of `hardening` and the other requests that need one. Without `--person-header` they are sent as a visitor |
| `--csrf cookie:<cookie>:<header>` | The cookie-token recipe, for Spring Security `cookie:XSRF-TOKEN:X-XSRF-TOKEN`. The kit fetches the cookie itself with `GET /`, so leave it out of a `Cookie` you pass with `--person-header` |
| `--only`, `--skip` | Case ids, comma separated |
| `--out <dir>` | Write `report.json` and `report.md` |
| `--timeout <ms>` | Per request (default 120000) |
| `--config <file.properties>` | Read the target options from a properties file. The keys are the Java kit's `datum.tck.<key>` names, so one file serves both kits |
| `datum.tck.<key>=<value>` | The same settings as arguments, one each |
| `--json`, `-h`, `--version` | Machine-readable output for `list` and `agent-tools`; usage; the version |

Subcommands:

- `list [--json]`.
- `explain <id>`.
- `agent-tools --tools <dump.json>` compares a page's assistant tool dump with the shipped catalogue and needs no server. Its exit codes differ from the table above: 0 for no finding, 1 for a finding, 2 when the dump cannot be read.

The other subcommands use the exit codes in the table above.

## datum-binding-check

It runs the renderer with a binding in headless Chromium and checks what Datum and the binding write or pass to each other:

- Mounting and the value round trip.
- Errors drawn and the error summary.
- Read-only fields and date parts.
- Data grids, tabs and journeys.
- Languages, and the print and PDF suggestions.

It never judges the design system's own quality. It needs Playwright with a browser (`npx playwright install chromium`), and esbuild for any binding but Datum's own.

```sh
datum-binding-check
datum-binding-check --binding gcds --report out/
datum-binding-check --binding ./my-binding.ts --assets ./my-binding/assets.json --offline
```

| Flag | Effect |
|---|---|
| `--binding <datum \| id \| path>` | `datum` is the default; an id names a `bindings/<id>` package; a path names a module exporting `createBinding(lit, datum)` |
| `--assets <file>` | The stylesheets, scripts and fonts the host loads, and the other settings of the binding |
| `--only` | Case ids or groups, for example `MNT,VAL,ERR-01` |
| `--baseline <report.json>` | Show which cases changed state since a known-good run |
| `--report <dir>` | Write `report.json`, `junit.xml`, `report.html` and a screenshot per failing case |
| `--offline` | Fail the run naming any request to a host the run does not answer |
| `--browser` | `chromium` (default), `firefox` or `webkit`; the cases are verified on Chromium |
| `--continue` | Run although preflight found a problem |
| `--list`, `--case-timeout <ms>` | List the cases; per-case timeout, default 60000 |
| `--jobs <n>` | How many cases run at once, each on its own page: half the machine's cores by default, 4 at most (2 in Firefox); `1` runs them one after another |
| `--port <n>` | The first port to try for the local server (default: any free one) |
| `--help`, `-h` | Print usage |

[Writing a binding](/writing-a-binding) shows what a binding provides and how to use these results.


