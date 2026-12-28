# The wire

Every host answers the same routes with the same bodies, statuses and codes. This page is that contract: what to send, what comes back, and what each refusal means. The Spring Boot and FastAPI hosts both hold to it, and [`datum-host-check`](/conformance#datum-host-check) tests a host against it. A host you write yourself should too.

The host pages say which setting switches each route on: [Spring Boot](/spring-boot#switching-routes-on) and [FastAPI](/fastapi#switching-routers-on). Every route is off by default. A route that is off answers as the framework answers any path it does not serve: its own 404, or its own 405 when the same path is served for another method. Those replies are the framework's, in its own format.

## Conventions

| Topic | Rule |
|---|---|
| Base paths | `/api` for the form, submission, builder and PDF routes. `/api/webauthn` for passkeys. The [timestamp server](/timestamps#the-routes) has its own base, `/tsa`, and its own page. Each base can be moved by a setting; `host.json` tells the page where they are. |
| Request bodies | `application/json` (letter case and parameters are ignored, but a `charset` must be UTF-8). Any other type, `application/*+json` included, is 415 `unsupported_media_type`. The two exceptions are the PDF verify route, which takes `application/pdf`, and the [timestamp route](/timestamps#post-tsa), which takes a timestamp query. |
| Body limits | A JSON body larger than the host's limit is 413 `bad_document`, refused from `Content-Length` before a byte is read and again while counting a chunked body. A `Content-Length` that is not a whole number is 400 (the web server may refuse it before Datum sees the request). The limit is `datum.web.api.max-body-size` (1 MiB by default), `datum.builder.max-definition-size` for the builder, and `datum.runtime.verify-max-bytes` for a PDF upload. |
| Strict JSON | A body is 400 `bad_document` when it is not exactly one JSON value, is not valid UTF-8 or starts with a byte order mark, names a member twice in one object, has a NUL character in a member's name (a text may hold one, written `\u0000`), is nested deeper than 256 levels, or holds a number JSON cannot carry (`1e999`) or a lone surrogate. The reply never echoes any of it. |
| Error body | `{ "errors": [ { "field": "fullName", "code": "...", "message": "..." } ] }`. `field` is the component id and is absent when the error belongs to no component; on `catalog.invalid` it is a [JSON Pointer](#put-api-forms-key-translations). `message` is text for a person: a hook's own, the form's wording for a broken rule, or the [host's sentence for the code](/codes#what-a-host-says-with-a-code), which is the same on every host and repeats nothing the caller sent. It is absent when there is none, and a client must not depend on it. A 500 carries neither `field` nor `message`. |
| Problem details | With `datum.web.api.problem-details` (Spring) or `datum.web.api.problem_details` (FastAPI) on, an error is `application/problem+json` instead: `type` (`about:blank`), `title`, `status`, `detail` and `code` (the first error's), the same `errors` list and, on a 500 only, `correlationId`. |
| Codes, never sandbox text | A code is stable and meant for a machine. The text of a failure in the sandbox or a rule never reaches a reply; it goes to the host's log. The one exception is a definition the builder is [refused](#what-a-refusal-says): its author is told what the kernel says is wrong. |
| Retry-After | Whole seconds. 429 carries the throttle's own wait. Of the 503s only `server.busy` carries it, as `datum.web.api.busy-retry-after` (5 seconds by default), and so does the [timestamp route's](/timestamps#post-tsa) own 503. |
| Correlation | A 500 is named in the host's log by the request id (`X-Request-ID` by default), and every 500 carries the same id in `X-Datum-Correlation-Id`, whatever the error format. In problem-details mode it is the `correlationId` too. No other status carries it. The request header's name is `datum.web.api.correlation-header` (Spring) or `datum.web.api.correlation_header` (FastAPI); a request without it gets an id of the host's own. |
| Caching | The reply to a write, an author's copy and every error are `Cache-Control: no-store`. Definition replies carry the host's `forms.cache.definition` (`no-store` by default). The translations are always `no-cache`: a browser may keep them, and asks each time whether they are current. |
| Conditional reads | `If-None-Match` and `If-Match` are honoured on both copies of a definition and on the translations. `If-None-Match` is `*` or a list of tags in quotes, weak (`W/"..."`) or strong: 304 when one is the current `ETag`. Any other value names nothing: a tag without its quotes, or a list that holds anything but tags. `If-Match` is read as [on a save](#put-api-forms-key) and before `If-None-Match`: 409 `form.outdated`, with the current `ETag`, when it names another copy. |
| HEAD | The `/api` and `/tsa` routes do not answer `HEAD`: 405, with `Allow`. The [asset routes](#assets-and-host-json) do. |
| Content negotiation | `Accept-Language` picks the locale a hook sees for a definition. |
| Access | Who may call a route is the application's security. The hosts add no access policy, no CORS headers and no CSRF check of their own. |

### Codes that any route can answer

| Status | Code | When |
|---|---|---|
| 400 | `bad_document` | The body is not usable JSON, or is not the shape the route reads (for a submission: not an object, or members besides the ones listed below). A builder body that is JSON but no form definition is a 422, since the body is the definition itself. |
| 400 | `bad_request` | A path or query parameter is not valid. `field` names it. |
| 401 | `unauthorized` | The application's security wants a sign-in first. The code is there when the application uses the host's handler, as for a 403. |
| 403 | `access.denied` | The application's security refused the caller. The code is there when the application uses the host's handler for its refusals (`DatumSecurityResponses` on Spring Boot, `access_errors` on FastAPI, for Datum's routes only) or a Datum hook refused; other security answers in its own format. |
| 413 | `bad_document` | The body is over the limit. |
| 415 | `unsupported_media_type` | The `Content-Type` is not accepted. |
| 422 | various | The request was understood and refused. The `errors` say why. |
| 429 | `flood` | Throttled, by the address limit or the per-form limit. `Retry-After` says how long to wait. Only POST routes are throttled. |
| 500 | `internal` | An unexpected failure. Nothing of the cause is in the reply. |
| 503 | `server.busy` | Every sandbox slot is in use. Try again after `Retry-After`. |
| 503 | `server.unavailable` | The sandbox or the host is not ready, or a run was interrupted. No `Retry-After`. |

### The order of checks

On a throttled JSON route (submit, validate, test, inspect, the PDF routes and the passkey routes listed below) the host judges, in this order:

1. The application's own security.
2. The `Content-Type` (415).
3. The address limit (429).
4. The length (400, then 413).
5. The body read (413).
6. The strict parse (400).
7. The per-form throttle (429).
8. The hooks (403, 409, 422).
9. The work.

A refusal early in the list never reaches a later step. On those routes every request that passes the `Content-Type` check is counted by its address before its body is read, whether or not the body later parses or fits the size limit. The builder writes and the translations `PUT` are not counted: they have no address limit and no per-form throttle. The per-form throttle counts after the parse, because its key names the form and the form is read from the body. An inspect counts with the dry runs of the form it asks about. A posted definition counts under its own `id` when that is a form key, and as one that names no form otherwise. Both refuse the same way: 429 `flood` with `Retry-After`.

## Forms

### GET /api/forms/{key}/definition

The form's definition as the page draws it, with the rules marked `server-secret` taken out. `key` is a form id, or `id@version` for one version. `?public=false` asks for the author's copy, with every rule: it is for someone who may build, always `no-store`, and a 404 while the builder is off. The parameter takes `true` or `false`. The route serves the current version only: a request that asks for one by its hash (`?sha256=`) is refused, so the caller never takes another version for the one it named.

| Part | Content |
|---|---|
| Request | `If-None-Match` and `If-Match`, as a [conditional read](#conventions). |
| 200 | The definition JSON. Headers: `ETag` (the SHA-256 of the definition's canonical JSON, in quotes) and `Cache-Control`. |
| 304 | The `ETag` matched. |
| 400 | `bad_request`. `field` is `public` when that parameter is neither `true` nor `false`, and `sha256` when there is a `sha256` parameter, whatever its value. |
| 403 | `access.denied`. |
| 404 | `form.notFound`. No such form or version, or the key is not a form key. |
| 409 | `form.outdated`, with the current `ETag`: `If-Match` names another copy. |
| 422 | `definition.tooDeep`. The stored definition is nested too deep to serve. |
| 503 | `server.unavailable` or `server.busy`. |

### GET /api/forms/{key}/translations

The host's translation catalogue for the form, in the shape the builder saves it in. `key` is the form's id alone: a catalogue belongs to the form, so `id@version` is 404. Honours `If-None-Match` and `If-Match`, as a [conditional read](#conventions).

| Status | Body |
|---|---|
| 200 | `{ "catalog": { ... } }`, with `ETag` and `Cache-Control: no-cache`. `{ "catalog": {} }` for a form with no translations. |
| 304 | The `ETag` matched. The same two headers. |
| 403, 404 | `access.denied`, `form.notFound`. |
| 409 | `form.outdated`, with the current `ETag`: `If-Match` names another catalogue. |

### GET /api/data-sources/{id}

The options of a data source a form names. Query parameters: `locale` (a language tag such as `fr-CA`; when it is missing or is no language tag, the negotiated language is used), `form` (the form key, so a hook can decide whether that form may read the source) and any others. The provider gets the locale, the form key and the other parameters. Replies are `Cache-Control: private, no-cache`.

| Status | Body |
|---|---|
| 200 | `{ "items": [ { "value": "...", "label": "..." } ] }` |
| 403 | `access.denied`. |
| 404 | `data_source.notFound`. |
| 503 | `server.unavailable`, `server.busy` or `data_source.unavailable`. Only `server.busy` carries `Retry-After`. |

## Submissions

### The delivery

A submission is the form's envelope in a wrapper. Every delivery is judged and stored as a new record.

```json
{
  "document": {
    "versionContext": { "form": { "id": "intake", "version": "1" } },
    "submission": { "locale": "en", "values": { "fullName": "Ada Lovelace" } }
  }
}
```

| Member | Meaning |
|---|---|
| `document` | The envelope the form emits. It must name its form in `versionContext.form.id` and `version`, both strings, and hold the answers as the object `submission.values`. `submission.locale` is a language tag of up to 32 letters, digits and hyphens (`en` when absent; `null` is not absent, and is refused). `submission.journey` names the journey the answers came through. |
| `scope`, `pageId` | Only on `POST /api/submissions/validate`: a check of the whole journey or of one page. `scope` is required and is `journey` or `page`; `pageId` is required with `page` and refused (400) with `journey`, `null` included. |

The wrapper holds no other member: anything else beside the document is 400 `bad_document`. A check adds its `scope` and `pageId`, which are never members of the envelope itself: one there is 400 `bad_document` on every route. `POST /api/submissions`, `POST /api/submissions/validate` and `POST /api/submissions/test` always want the wrapper: a bare envelope is 400 `bad_document`.

The document is at most 64 levels deep, counted from `document`: a number, a text, `true`, `false` or `null` is one level, and an object or a list is one more than its deepest member (an empty one is two). A deeper one is 400 `bad_document`.

The shape is read before the form is looked up, so a document out of shape is 400 whether or not its form exists.

A document is signed when it is the wrapper `{ format, payload, signatures }`, whatever its list holds, or an envelope whose own `signatures` list is not empty. A host that has no passkey verification answers a signed document 503 `signing.not_set_up` on submit, the check, the dry run and the PDF routes, and never judges it as though it were unsigned. That is every FastAPI host today, and a Spring Boot host without the passkey module or its `rp-id` and `origins`. An envelope with an empty `signatures` list is unsigned; a `signatures` member that is not a list is 400 `bad_document`. The payload of a wrapper is held to the envelope's shape too, before anything is said of its signature. A host with passkey verification accepts a signed document only when it holds one signature, that signature covers what the form asks for and it verifies. The answers are judged first, so a document whose answers are refused too gets the errors of its answers. Then the first of these that applies refuses it:

| Status | Code | When |
|---|---|---|
| 422 | `signature.invalid` | The document is signed, and the form's signing mode is `off`. |
| 422 | `signature.sign_in` | A visitor signed the document, or sent it to a form whose mode is `required`, on a host where only people who are signed in may sign. |
| 422 | `signature.required` | The form's signing mode is `required` and the document is not signed. On a host where passkeys are not set up it is `signature.unavailable`. |
| 422 | `signature.invalid` | The document holds more than one signature (the list in a wrapper's payload counts) or one that no passkey made, it is a wrapper with an empty list, or, in a signing format the host reads, the signature's two signing times (`signedAt` and `webauthn.signedAt`) are more than 60 seconds apart. |
| 409 | `signature.stale` | The signature is in another signing format, over another scope or over another signing statement than the form's. |
| 422 | `signature.unknown` | The host does not know the passkey. |
| 422 | `signature.unusable` | The passkey was revoked, or was removed and kept for the submissions it signed; it was made for another form; it belongs to another person; or it answered with another user handle than its own. |
| 422 | `signature.invalid` | The signature does not verify, its signer was not verified where the form asks for that, it was used before, its counter did not go up, or it was made outside the host's signing window: more than ten minutes before it arrives or after, unless the host sets another. A passkey that keeps no counter reports 0 each time, and that is not refused. |

A signature is one for the form, and the version of it, that it was made for, whatever its scope: the signed text is the [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) form of `{ "document": <what the scope names>, "form": { "id", "version" }, "statement": <the words, or null> }`, with `form` from the envelope's `versionContext.form`, and its SHA-256 is the challenge the passkey signed. So one made for another form or version is 422 `signature.invalid`, though the answers are the same. The dry run reports the same refusals at stage `signature`. The check judges the answers alone and says nothing of a signature. A server built on the TypeScript package `@argusvane/datum-submissions` follows the same rules once it is given an `envelopeVerifier`, and answers 503 `signing.not_set_up` until then.

Where each host takes these rules from:

| Rule | Spring Boot | The TypeScript package |
|---|---|---|
| Who is submitting | The request's principal | `person`, given to `receive` with each delivery; without one the sender is a visitor |
| Whether visitors may sign | `datum.webauthn.anonymous`, off by default | `anonymousSigning`, off by default |
| Whose the passkey is, its form, whether it was revoked | The host's passkey repository | What `envelopeVerifier.credentials` answers for the passkey: `owner`, `formId`, `revoked` and `userHandle`. An answer without one of them is 503 `server.unavailable` |
| The signing window | `datum.webauthn.window`, 600 seconds | `envelopeVerifier.windowSeconds`, 600 |
| Whether the signer must be verified | The form's `user-verification`, `preferred` by default | The form's `signing.userVerification`, `preferred` by default |

With `preferred`, a signature made with a touch alone is accepted. A form that needs the person checked (a fingerprint, a face, a PIN) must say `required`.

A signature's time is the page's claim, outside the signed text, so the window catches a slow delivery or a wrong clock and proves nothing. The TypeScript package asks for every member a page writes: a signature without a `participantId`, or with a `signedAt` that is not in milliseconds, is `signature.invalid` there, where Spring Boot does not read the first and takes ISO 8601 text for the second. In Spring Boot the 60 seconds are `datum.webauthn.signed-at-skew`. See [Signing](/signing).

A form page in a browser that has no passkeys sends an unsigned submission with the request header `X-Datum-Signing: unavailable`. On a form whose mode is `required`, a host with passkey verification takes it where the form's `unavailable` is `accept`; where that is `refuse`, or the header holds anything else, the answer is 422 `signature.required`. A visitor who must sign in to sign still gets `signature.sign_in`, whatever the header says. A form whose mode is `optional` takes an unsigned submission with or without the header. Beside a signature the header changes nothing. Where passkeys are not set up, a form that says `accept` takes an unsigned submission without the header too, from a visitor only on a host where visitors may sign. A server built on the TypeScript package reads the header with `saysPasskeysUnavailable` and passes the answer to `receive` as `passkeysUnavailable`.

### POST /api/submissions

Validates the submission with the sandbox program, hands it to the application's handler and returns its receipt.

| Status | Body and meaning |
|---|---|
| 200 | `{ "id", "reference", "status": "accepted", "digest", "receipt"?, "warnings"? }`. `id` and `reference` come from the handler's receipt. `digest` is the SHA-256 of the canonical document. The same document delivered twice is two records, with two ids and one digest. `receipt` is any data the handler returned for the page. `receipt` and `warnings` are left out when there is nothing in them. `warnings` lists `{ field?, code, message? }` entries: what the host's own validators found and did not block on. The sandbox's warnings are not listed; the dry run and the check show them. |
| 400 | `bad_document`: no `{ document }` wrapper, another member beside the document, a missing form id, version or answers, an unusable locale, a document too deep. |
| 403 | `access.denied`, or a pre-check or hook refusal with the code it chose. |
| 404 | `form.notFound`. |
| 409 | `form.outdated`: the form's version is no longer served. Also a conflict a hook chose, and `signature.stale` for a signature made over other signing settings than the form has now. |
| 413, 415, 429 | As above. |
| 422 | The submission was judged and refused: one error per entry, with the codes of the [validation reference](/validation), or a `signature.*` code when the answers pass and the signature is refused. Only what blocks is listed. `journey.unknown` (the form has no such journey) and `journey.required` (the document names none and the form needs one) are answered here too, before the answers are judged and with no `field`; so is `journey.exit`, when the answers lead to a page that ends the journey. |
| 503 | `server.busy` (with `Retry-After`), `server.unavailable` (a host context provider or a data source that fails is one), `validator_unavailable` or `signing.not_set_up`, none of the others with `Retry-After`. A run that gave no verdict is a 503 too, with the run's own code and no `Retry-After`: `wasm.execution_error` (the run was stopped or failed), `outcome_too_large`, or `definition.tooDeep` when the form itself is nested too deep. It says nothing about the answers. A submitted document nested too deep is the caller's: 400 `bad_document`. |

A pre-check can map its refusal to another status (403 for every code by default). A refusal outside the table carries the same error body and no `Retry-After`.

### POST /api/submissions/validate

The same delivery, without storing or calling the handler. Use it for a live check, or for a journey's page check.

| Status | Body |
|---|---|
| 200 | `{ "accepted": true, "errors": [ ... ], "notes": [ ... ] }`. `errors` holds only what blocks, as `{ field?, code, message? }` entries, and is empty when accepted. `field` is left out when a finding names no field. `notes` is left out when empty and otherwise holds `{ field?, code, severity, message? }` entries for what does not block (`warning` or `info`). A verdict of "not accepted" is still a 200. |
| 403, 404, 409 | As on submit. 409 is `form.outdated`. |
| 400 | `bad_document`: the same refusals as submit, and a request that is not `{ document, scope, pageId? }` (no wrapper, no `scope`, a `pageId` with `scope: "journey"`, no `pageId` with `scope: "page"`, or a page that is not one of the journey's). |
| 413, 415, 429 | As above. |
| 503 | A run that failed is no verdict, so it is never answered as a 200 or a 422. It is a 503 with the run's own code (`wasm.execution_error`, `outcome_too_large`, or `definition.tooDeep` when the form itself is nested too deep) and no `Retry-After`, as on submit. The other 503s are `server.busy` (with `Retry-After`), `server.unavailable`, `validator_unavailable` or `signing.not_set_up`. A submitted document nested too deep is the caller's: 400 `bad_document`. |

A whole-journey check of answers that lead to an exit page is not accepted, with `journey.exit`. A journey the form does not have, and one it needs and the document does not name, is a verdict too: `accepted: false` with `journey.unknown` or `journey.required`.

A form's `validate-url` posts this delivery: `{ document, scope, pageId }`, with `scope` always set and `pageId` on a page's check. The document is the envelope Submit would emit for the answers so far. Point `validate-url` at this route. How the form reads the reply is on [Journeys](/journeys#checking-between-pages-on-the-server).

### POST /api/submissions/test

The dry run, for authoring tools. It takes the same `{ document }` as a delivery, and nothing beside it, and answers what each stage did, without storing anything. It is off by default and should be restricted to authors. How much a run logs is the host's setting, `datum.host.log-level`. The reply is one flat report, the same on every host.

| Status | Body |
|---|---|
| 200 | The report below, whether the document would be accepted or not. |
| 400, 403, 404, 409, 413, 415, 429, 503 | As on submit. A document refused with one of these gets no report. |

The members come in this order, and each is always present:

| Member | Holds |
|---|---|
| `outcome` | `"accepted"` or `"rejected"`. |
| `stage` | Where a rejection happened: `journey`, `sandbox`, `signature` or `server`. `null` when accepted. |
| `errors` | Every finding, in the order found, as `{ field, code, message, severity, stage, source }`. All six members are there on each finding, `null` where unknown. `severity` is `error` when none was given. Warnings and info sit here beside the blocking errors, so an accepted document can still list findings. There is no separate `notes` member. |
| `sent` | The answers as the caller sent them. |
| `values` | The sanitised answers the run kept. `null` when it kept none or never ran. |
| `clientDerived`, `clockDependent`, `serverRules`, `visibilitySkipped` | Four lists of strings, described below. |
| `document` | The canonical text that was digested. `null` when no run happened. |
| `digest` | The SHA-256 of that text, in hex. `null` when no run happened. |
| `logs` | The run's log entries. Empty when it logged none. |
| `sandbox` | `{ elapsedMs, rules, unknownFields, logLevel }`: the run's time in milliseconds, the ids of the rule modules it loaded, and the two settings it ran with. `null` when no run happened. |
| `signature` | The signature check's verdict. `null` when no check ran. |

A refusal before any run, such as an unknown journey, still answers 200 with the findings and `sent`. Everything else is `null` or empty.

The four lists are always arrays of strings, and empty when nothing applies:

| Member | Holds |
|---|---|
| `clientDerived` | Value paths of the fields whose answers were worked out in the browser. The server keeps them as sent. |
| `clockDependent` | Fields and pages whose rules read the clock. |
| `serverRules` | Fields whose `server` or `server-secret` rules the run applied. |
| `visibilitySkipped` | Fields whose own `visibleWhen` the server could not replay. The server treats them as hidden when it checks what is required. |

### POST /api/inspect

Asks the sandbox a question about a definition. It is off by default and should be restricted to authors.

```json
{ "op": "check", "definition": { "id": "intake", "…": "the definition" } }
```

| Member | Meaning |
|---|---|
| `op` | `public`, `check`, `inspect` or `test`, as described under [the inspect and test ops](/server-programs#asking-questions-of-a-definition). |
| `definition` | The definition to ask about, an object. |
| `form` | In place of `definition`: the id of a form the host serves. Its current definition is asked about, server rules included. |

- The body holds `op` and exactly one of `definition` and `form`, and nothing else. The op's extra request keys (`tests`, `types` and the rest) are for a caller of the program, not of this route. Any other body, and any other `op`, is 400 `bad_document`.
- The reply is the program's answer as it gave it, with status 200. The program's own refusal (`ok: false` with `invalid_request` or `abi_mismatch`) is inside that body too, never a 503.
- A `form` the host does not serve is 404 `form.notFound`.
- The other statuses are 403, 413, 415 and 429. A flood of questions is refused as a flood of deliveries is, by the address limit and by the per-form limit.
- A run that fails is a 503 with the run's code (`wasm.execution_error`, `outcome_too_large`), or `definition.tooDeep` for a registered form nested too deep, and no `Retry-After`.
- A posted definition nested too deep is the caller's 422.

## PDF

The three routes that print judge the answers in the posted `document` as a submission would, keep nothing, and answer the PDF program's file. Verify reports on a file you send. All are off by default. The three that print are guarded by the application's security; verify and the certificate are public.

### POST /api/pdf, /api/pdf/fill, /api/pdf/sign

Request body, `application/json`:

```json
{
  "document": { "…": "the envelope, as for a submission" },
  "layoutId": "summary",
  "locale": "fr",
  "options": { "fonts": "standard", "tagged": true }
}
```

| Member | Meaning |
|---|---|
| `document` | Required. The envelope, as for a submission. |
| `layoutId` | The layout to print, at most 128 characters. Required on fill, where it names a template layout. Optional on render and sign: without it the form's definition chooses. `default` is the layout made for a form that declares none. A layout named here is the one printed, or the answer is a refusal. |
| `locale` | The language to print in: letters, digits and hyphens, at most 32. Without it, the document's own. |
| `options.fonts` | The font pack: `default`, `standard` or `all`. Without it, `datum.pdf.fonts`. |
| `options.compact` | `true` for a smaller file that takes longer to write. |
| `options.tagged` | `true` or `false` in place of the layout's `accessibility.tagged`. |
| `options.pdfa` | The [PDF/A](/pdf#pdf-a) level to declare (`2b`, `2u`, `2a`, `3b`, `3u` or `3a`), or `false` for an ordinary PDF whatever the layout says. |

Every member but `document` may be left out or null. Any other member, in the body or in `options`, is 400 `bad_document`.

- `/pdf` renders.
- `/pdf/fill` writes the answers into the layout's fillable template. The template comes from the form or the host, never from the request.
- `/pdf/sign` renders and always seals with the server's key.

With `datum.pdf.seal.enabled` on, the files of `/pdf` and `/pdf/fill` are sealed too. That seal is made with a throwaway test certificate, because the answers were posted and not stored, unless `datum.pdf.seal.posted-answers` (`posted_answers` on FastAPI) lets the server's key vouch for them. A host with no signing key seals nothing: every file it would seal, every file whose layout says its signature is `required`, and every `/pdf/sign`, is 503 `server.unavailable`, never an unsealed file and never one sealed with a test certificate in the key's place. On FastAPI, an application that gives `TestSealSigner()` as its `pdf_signer` asks for the test certificate by name, for development: posted answers are then sealed with it, and `/pdf/sign` stays the 503.

The program makes a layout of its own from the form when it cannot use one, such as a template layout with no template in it. For a layout you named that is 422 `template`, on all three routes. When you named none, that layout is printed and `X-Datum-Layout` says `default`.

| Status | Meaning |
|---|---|
| 200 | `application/pdf`, `Cache-Control: no-store`, with the headers below. |
| 400 | `bad_document`; `bad_request` for a `Content-Length` that is not a whole number; `layout.notTemplate` on fill when the layout is not a template. |
| 403 | `access.denied`, or a hook refusal. |
| 404 | `form.notFound` or `layout.notFound`. |
| 409 | `form.outdated`: the document was made for a version of the form the host does not have. A hook may refuse with 409 too. |
| 413, 415, 429 | As above. |
| 422 | The answers were refused, with the submission's codes; or the program refused the form: `template` (on any of the three routes, the layout named cannot be used: its definition is incomplete, or its template cannot be read or is not inline in the form), `render_limit`, `unknown_component`, `conformance`, `attachment_budget`. |
| 500 | `signature` when a seal could not be made; `internal`. |
| 503 | `server.busy` (with `Retry-After`); `server.unavailable`, which is also the answer for a file to be sealed on a host that holds no signing key; `signing.not_set_up` for a document signed with a passkey on a host that cannot check one. A run that gave no answer is a 503 too, with the run's own code (`wasm.execution_error`, `outcome_too_large`, or `definition.tooDeep` for a form nested too deep) and no `Retry-After`. |

The headers of a print:

| Header | Meaning |
|---|---|
| `Content-Disposition` | `attachment; filename="<form>-<layout>.pdf"`, with `-filled` or `-signed` before `.pdf` on fill and sign. Any run of characters other than letters, digits, `.`, `_` and `-` is one `-`. |
| `X-Page-Count` | The number of pages. |
| `X-Datum-Layout` | The layout that was printed: the one named in `layoutId`, or the one the form's definition chose when none was named. It is `default` when the program had to make one. |
| `X-Datum-Pdf-Theme` | The PDF theme the form's binding suggests. Left out when it suggests none. |
| `X-Signed-By` | The signing certificate's common name, when the file is signed. |
| `X-Signature-Field` | The signature's field, when the file is signed. |
| `X-Timestamped` | `true` or `false`, when the file is signed: whether the signature carries a timestamp. |
| `X-Datum-Seal-Note` | What the file's seal lacks, as one of the codes below. A signed file whose `X-Timestamped` is `false` always has it, and one whose `X-Timestamped` is `true` never does. |

A layout with a `signature` block of its own (on the layout, or, for a generated layout without one there, on its root's `configuration`, where the builder writes it) is sealed on a host that holds a key, whatever `datum.pdf.seal.enabled` and `datum.pdf.seal.layouts` say, whether it is named, the default, or the one the answers choose. What the block says (`reason`, `location`, `commitment` and the rest) wins over the host's seal settings, with two exceptions. For `certify` the stricter of the two is used: `noChanges`, then `formFilling`, then `annotations`, then no certification. So a layout can tighten the host's lock and never loosen it, and `"certify": false` does not switch off a certification `datum.pdf.seal.certify` asks for. For `timestamp` the host decides: `true` in the block asks for a timestamp, and `false` does not switch off one that `datum.pdf.seal.timestamp` asks for. The host's settings apply to the layouts its seal covers, and on `/pdf/sign` to every layout; elsewhere the block's own `certify` is used. A `commitment.statement` that is blank or not a text counts as none. `/pdf` and `/pdf/fill` seal it with a test certificate, whose reason is always `Test PDF, not a submission`, unless `datum.pdf.seal.posted-answers` is on. On a host with no key, a layout whose block says `required` is a 503, and one that does not is printed unsigned.

The codes of `X-Datum-Seal-Note`:

| Code | The file |
|---|---|
| `timestamp.testSeal` | Signed with a test certificate, which is never timestamped. |
| `timestamp.off` | Signed without a timestamp because none is asked for: `datum.pdf.seal.timestamp` is off, or the seal is the layout's own and does not ask for one. |
| `timestamp.notSetUp` | Signed without a timestamp because the host has no timestamp server and no authority of its own. |
| `timestamp.unavailable` | Signed without a timestamp because the timestamp server did not answer, refused, or sent no token with its grant. |
| `timestamp.unusable` | Signed without a timestamp because the token that came does not hold: it is over other data or under another policy, its signature does not verify, or it is signed in a way the host does not check. |
| `seal.missing` | Not signed, though its layout asks for a signature with `signature` settings that do not say `required`, and this host has no key to sign it with. |

Every value but the file's name is percent-encoded UTF-8: every byte but a letter, a digit and `-._~`, so a space is `%20`.

A program refusal with any other word, such as `font`, is a 500 `internal`; the cause is in the host's log.

### POST /api/pdf/verify

The request body is the PDF itself, `Content-Type: application/pdf`, up to `datum.runtime.verify-max-bytes` (20 MiB on both hosts by default). The route is public and counts the throttle by address.

| Status | Body |
|---|---|
| 200 | The report, below, `Cache-Control: no-store`. |
| 400 | `pdf.notAPdf` (no `%PDF-` in the first 1,024 bytes), or `pdf.unreadable` (it starts as a PDF and the program cannot read it). |
| 413, 415, 429 | As above. |
| 503 | `server.busy` (with `Retry-After`), `server.unavailable`, or a failed run: `wasm.execution_error` or `outcome_too_large`, with no `Retry-After`. |

The report holds:

- `sha256` and `bytes` of the file.
- `signatures`, one entry per signature.
- `documentId` and `documentIdSource` (`signed` or `current`), both null when the file carries no document key.
- `warnings`, a list of texts. The timestamp of an intact signature that is not counted, because its `problem` is not null, is one.
- `attachments`, one entry per file embedded in the PDF: `name`, `sha256` of its bytes (base64), `size` in bytes and, when the file names one, `relationship` (its `/AFRelationship`, such as `Data`). An entry without a relationship has no such member.
- `trustPolicy` (`name`, `revocationChecking`, `validationTime`).

Text the file holds that is not well formed, such as bytes that are not UTF-8, is told with U+FFFD for each part that does not read, here and in an inspect report. It never fails the run. A certificate with such a name [does not read](#a-certificate-that-reads), so its signature has no `signer` and is not `intact`.

Each signature carries every member below, on every host; one that has nothing to say is null. Ignore a member you do not know.

| Member | Meaning |
|---|---|
| `field` | The signature field, empty when no field links it any more. |
| `subFilter` | The signature's format (`/SubFilter`), such as `ETSI.CAdES.detached`. Empty when the file names none. |
| `byteRange` | The integers of its `/ByteRange`: the parts of the file that were signed. |
| `value` | `valid`, `invalid` or `unchecked`: the signature value under the signer's key. A signature that names an algorithm its key is not for, such as an RSA one over an EC key, is `invalid`. One is `unchecked` when it carries no certificate that reads or no signed attributes, names an algorithm outside RSA (PKCS #1 v1.5) and ECDSA over SHA-256, SHA-384 and SHA-512, or when the public key the PDF program reports is not its certificate's; the identifier of a key type (`1.2.840.10045.2.1`) is no signature algorithm. An RSA signature whose algorithm names no digest (`rsaEncryption`, as `openssl cms` writes it) is tried with SHA-256, SHA-384 and SHA-512. |
| `valueDetail` | Why the value is `unchecked`, a sentence for a person. Null for `valid` and `invalid`. |
| `digestMatches` | The file still hashes to what was signed, over the digest the signature names: SHA-256, SHA-384 or SHA-512. A signature over any other digest reads `false`, with a warning. |
| `certificateMatches` | The signed attributes name the signer's certificate, by its SHA-256, SHA-384 or SHA-512. |
| `coversDocument` | Nothing was appended after the signature. |
| `intact` | Digest, binding and value all hold, and nothing follows the signature, or its certification permits what does and every later signature that rests on is intact. Always false when `certificationState` is `broken` or `changed`. |
| `signer` | The certificate the signature is checked under: `subject` and `issuer` (`CN=…, O=…`, the most specific first), `commonName` (the whole subject when it has none), `serial` (upper-case hex, an even number of digits, after a `-` for a negative one), `notBefore` and `notAfter` (Unix seconds) and `fingerprint` (its SHA-256, lowercase hex). An empty subject is an empty text, and an `x500UniqueIdentifier` is `2.5.4.45=#` and the hex of its DER. Null when there is no certificate that [reads](#a-certificate-that-reads). |
| `signerSource` | Where that certificate came from: `signature` (the signature carries it) or `known` (the host holds it). Null without one. |
| `trust` | `site` (the server's own key), `site_retired`, `trusted` (a configured anchor, or a chain from one to a certificate that may sign documents), `self_signed` or `unknown`. A signature that is not intact is always `unknown`. |
| `signedDocumentId` | The document key in the revision the signature covers, or null. |
| `reason`, `location`, `name` | What the signature says of itself (`/Reason`, `/Location`, `/Name`), or null. The signer's claims. |
| `signingTime` | The signer's claim of when (`/M`), ISO 8601, or null. |
| `details` | Where the four members above and `certification` were read: `signed` (the revision this signature covers) or `current` (that revision could not be read, so they are what the file says now). |
| `changedAfter` | The entries of the signature that a later update rewrote, each name with its value now, or null for one it removed. `{}` when none was. |
| `trustedAt` | When the chain was judged, ISO 8601, for a signature whose `trust` is `trusted`; null for any other. |
| `certification` | What the signature certifies the file against: `noChanges`, `formFilling` or `annotations`. Null for a signature that certifies nothing. |
| `timestamp` | The signature's RFC 3161 token, or null: `time` (ISO 8601, empty when it cannot be read), `tsa` (the authority it names, or null), `coversSignature`, `verified` (the token is over this signature and its own signature holds), `trust` (its authority: `site`, `trusted` or `unknown`; `invalid` for a token that does not hold), `site` (`true` for the server's own authority), `signer` (`subject`, `commonName` and `fingerprint` of the authority's certificate, or null), `signerSource` (`token`, `known` or null) and `problem` (null for a token that holds, else the first thing wrong with it, [below](#what-is-wrong-with-a-timestamp)). The token is judged for itself, also in a signature that is not intact. |
| `laterRevisions` | What the updates after the signature changed, or null when it covers the whole file or they could not be judged: `revisions` (how many), `changes` (each with `ref`, `kind` and `detail`), `permitted` (whether the certification permits all of them, null for a signature that certifies nothing) and `reliedOnSignatures` (`field` and `byteRange` of each later signature that judgement rests on). |
| `laterSignaturesHold` | Whether every later signature the judgement of those changes rests on holds. `true` when there is none. |
| `certificationState` | Whether a certification still holds: `kept` (nothing follows it), `allowed` (it permits what follows), `broken` (it does not, the signature's own dictionary was changed, or a later signature it rests on does not hold; after `noChanges` any added byte breaks it, a comment included), `changed` (what follows could not be judged, never a pass). Null for a signature that certifies nothing. |
| `commitment` | What the signature commits its signer to, or null: `type` (a known type's name, else its OID) and `statement` (text or null). |

So the first of two ordinary signatures on one file is not `intact`, and its `trust` is `unknown`, though its `value` is `valid`: nothing says that its signer allowed what was added. The first is `intact` when it certifies the file for `formFilling` or `annotations`, only that was done after it, and the signature that did it is `intact` too. `laterSignaturesHold` and `certificationState` ask of the later signatures only that their digest, binding and value hold. Read `coversDocument`, `laterRevisions` and `certificationState` for what followed a signature that does not cover the whole file.

#### What is wrong with a timestamp

A `timestamp` that does not hold names one `problem`, the first of these that is true of its token. Every host names the same one.

| `problem` | The token |
| --- | --- |
| `unreadable` | does not read: it is not DER in the structure of RFC 3161, it has no signer or several, it has no signed attributes, or a certificate it carries does not read. |
| `imprint` | is over another value than this signature's, or names it by a digest other than SHA-256, SHA-384 and SHA-512. |
| `signature` | is not shown to be its authority's: neither the token nor the host holds the certificate it names its signer by, the digest or the signature does not verify, or the signature algorithm is not one to rely on. That is any algorithm but RSA (PKCS #1 v1.5) and ECDSA (P-256, P-384, P-521) over SHA-256, SHA-384 or SHA-512, one the certificate's key is not for, and one that names another digest than the token does. |
| `binding` | names, in its signed attributes, another certificate than its signer's, or none. |
| `time` | says a time outside its signer's certificate's validity. |

A token the PDF program cannot take apart at all leaves `timestamp` null, with an entry in `warnings`.

#### A certificate that reads

Every host reads a signer's certificate, and each one a timestamp's token carries, by one rule. It is DER in the structure of RFC 5280, and:

- each part of a name is text, well formed in the encoding of its string type (a UniversalString is UTF-32, so it holds no half of a surrogate pair), but for an `x500UniqueIdentifier`, which may be a BIT STRING. The issuer is not empty. The subject may be empty when a critical `subjectAltName` names it.
- an RSA key has NULL parameters. An elliptic curve key is an uncompressed point on P-224, P-256, P-384, P-521, secp256k1 or a Brainpool `r1` curve of 256, 384 or 512 bits.
- no extension comes twice, and each one a path is judged by (key usage, basic constraints, names, policies) has the structure its type defines.

### GET /api/server/certificate

The server's signing certificate chain, PEM (`application/x-pem-file`), signer first, `Cache-Control: no-cache`, named `server-certificate.pem` in `Content-Disposition`. 404 `certificate.notFound` when the host holds no signing key. The page reads it so that a viewer can tell the site's own signature.

## Builder

- These routes are on only with `datum.builder.enabled`. With it off there is no such route: the application's own 404 (or a 405 where the path has a read, as the translations have).
- A host whose form repository cannot save answers a definition create or save 501 `forms.readOnly`, at its place in [the order of checks](#the-order-of-checks-on-a-builder-write). The reads answer as usual, and a translations write is stored all the same: the catalogue has a store of its own.
- They are guarded by the application's security, which refuses before the form is looked for: someone who may not build cannot tell which forms exist.
- A write goes through the application's customizer and validator hooks and the kernel's check, then is stored.
- Every reply is `Cache-Control: no-store`.

How the builder uses them to save is covered on [Embedding the builder](/embedding-the-builder).

### GET /api/forms/{key}/definition?public=false

The author's copy, with the server-secret rules in it. It is the version a save builds on. The reply is the definition with its `ETag`. Honours `If-None-Match`: 304, with the `ETag` and no body. An `If-Match` that names another copy is 409 `form.outdated` with the current `ETag`. 404 `form.notFound` for a form nobody has and for a text that is not a form key.

### POST /api/forms

Creates a form from the definition in the body; its `id` becomes the form's key. The body limit is `datum.builder.max-definition-size`.

| Status | Body |
|---|---|
| 201 | `{ "key", "version", "sha256", "savedAt", "catalog", "warnings", "kernelWarnings", "removedLocales" }`. Headers: `ETag` (the new SHA-256, in quotes) and `Location` (the author's copy). |
| 400, 413, 415 | `bad_document` and `unsupported_media_type`. |
| 403 | `access.denied` or a hook refusal. |
| 409 | `form.exists`, or a hook refusal. |
| 422 | The definition is refused. See [What a refusal says](#what-a-refusal-says). |
| 501 | `forms.readOnly`: the repository cannot save. |
| 503 | `server.busy` (with `Retry-After`) or `server.unavailable`: the kernel could not check the definition, so nothing is stored. |

The body of a create and a save:

| Member | Content |
|---|---|
| `key`, `version` | The form's key and the version stored. |
| `sha256` | The SHA-256 of the definition stored, 64 hexadecimal digits: the `ETag` without its quotes. |
| `savedAt` | When it was stored: UTC, to the second, `2026-01-02T03:04:05Z`. |
| `catalog` | The form's translation catalogue as it is after the save. `{}` on a create. |
| `warnings` | Sentences for the author, in this order: the kernel's, the hooks', the storage's. A warning never stops a save. The kernel's sentences are about the form's structure; a warning about a formula is in `kernelWarnings` only. Past ten of the kernel's, one sentence says how many more there are. |
| `kernelWarnings` | All the kernel's warnings, for a program: `{ "code", "where" }`, 200 at most, such as `component.type.unknown` at `root > content > name` or `condition.notBoolean` at `rules:name:visibleWhen`. |
| `removedLocales` | The languages whose translations this save removed. `[]` when there are none, and always on a create. |

### PUT /api/forms/{key}

Replaces a form. `key` is the form's id without a version: `id@version` is 404. Send the `ETag` you loaded as `If-Match`.

| Status | Body |
|---|---|
| 200 | As the create reply, without `Location`. `X-Datum-Removed-Locales` lists the languages in `removedLocales`, separated by a comma and a space; it is absent when there are none. |
| 404 | `form.notFound`. |
| 409 | `form.outdated`: someone saved first. The reply carries the current `ETag`. Or a hook refusal. |
| 422, 501, 503, 403, 400, 413, 415 | As on create. |

`If-Match` is read strictly, on a definition save and on a translations save:

- A missing header or `*` saves without a check.
- One strong tag, or a list of them separated by commas, saves when one of them is the current `ETag`.
- Anything else is 409 `form.outdated` with the current `ETag`, never 412: a stale tag, an empty value, a tag without its quotes, `"*"` in quotes, or text that is not a list of tags. A weak tag (`W/"..."`) never matches.

`If-None-Match` and the date headers are not read on a write.

### The order of checks on a builder write

1. The application's own security.
2. The form named exists (404). A create has no such step.
3. The `Content-Type` (415).
4. The length (413).
5. `If-Match` (409). A create does not read it.
6. The strict parse (400).
7. The repository can save (501).
8. The definition's shape, then its id (422), then, on a create, that no form has the id (409).
9. `X-Datum-Locale-Changes` (400).
10. The hooks and the kernel's check (403, 409, 422, 503).
11. The store. A save that lost a race to another is 409 `form.outdated` (`form.exists` on a create).

A translations write has steps 1 to 6, then the catalogue's own check (422).

### What a refusal says

A 422 on a create or a save has `errors`, one `{ "code", "message" }` for each problem, and `kernel`, one `{ "code", "where" }` for each, in the same order. `where` is the place in the definition: `definition`, `definition.id`, `root > content > name` for a component, or `rules:name:visibleWhen` for a rule. The one refusal without `kernel` is `definition.tooCostly`, which has no place to name.

This is the one place where a message may carry the kernel's own words, which may quote the rule or the pattern that is wrong. Its reader is the author who wrote the rule. `definition.tooDeep` and `definition.tooCostly` have the [host's sentence](/codes#what-a-host-says-with-a-code) as their message, and the place that is too deep is in `kernel`.

| Code | When |
|---|---|
| `definition.id.invalid`, `definition.version.invalid`, `definition.schemaVersion.invalid` | The member is missing, blank (nothing but white space, a no-break space included) or not text. `definition.id.invalid` is also the answer to a create whose id is not a form key: 1 to 128 letters, digits, dots, hyphens or underscores. |
| `definition.id.mismatch` | The definition's id is not the key in the path. |
| `definition.version.tooLong` | The version is longer than 64 characters. |
| `definition.notRecord`, `definition.root.missing`, `definition.root.type` | The body is not an object; it has no root; the root is not a `form`. |
| `definition.tooDeep` | Components nest more than 32 levels deep. |
| `definition.tooManyComponents`, `option.tooMany`, `option.total.tooMany` | More than 10,000 components, 2,000 options in one component or 50,000 in all. |
| `pdf.layout.invalid` | A PDF layout's id is not 1 to 128 letters, digits, dots, colons, hyphens or underscores: it is part of the PDF's address. `where` is `pdf`. The kernel uses the code too, for a layout without an id, a kind or its content. |
| `definition.tooCostly` | The kernel could not check the definition within its budget. |
| Any other | The kernel's own finding, such as `pattern.risky` or `component.id.duplicate`, or a hook's. |

At most 200 problems are listed.

### X-Datum-Locale-Changes

A save may say which languages the author removed or renamed, so that the translation catalogue follows. The value is strict JSON, read as a body is: a member named twice, a number too large for a double or half a surrogate pair is not valid.

```json
{ "removed": ["fr"], "renamed": [{ "from": "en", "to": "en-CA" }] }
```

- Both members are optional. Members the host does not know are ignored. A missing or blank header is no change.
- A code is two to eight letters, then any number of `-` and one to eight letters or digits, 190 characters at most.
- A code is removed or renamed once at most. A language is not renamed to itself, and no two are renamed to the same code.
- The value is at most 8 KiB, nests at most 16 levels and names at most 64 languages.

Anything else is 400 `bad_document`, and nothing is stored. So is the header sent twice.

A language the stored definition declared and the new one does not is removed from the catalogue whether or not the header names it. The header is needed for a rename, which moves the texts to the new code, and for a language the definition never declared. When the catalogue could not be changed the definition is saved all the same, a warning says so, and `removedLocales` is empty.

On a create the header is only checked: a new form has no catalogue to change.

### PUT /api/forms/{key}/translations

Replaces the form's translation catalogue. The body is `{ "catalog": { ... } }` or the catalogue itself; it is unwrapped only when `catalog` is its one member. `If-Match` works as on a definition save, against the catalogue's `ETag`.

| Status | Body |
|---|---|
| 200 | `{ "catalog", "savedAt" }`, with the new `ETag`. `catalog` is what was stored: keys sorted, blank texts left out. |
| 404, 403 | `form.notFound`, `access.denied`. |
| 409 | `form.outdated`, with the catalogue's current `ETag`. |
| 422 | `catalog.invalid`, one error per problem, 200 at most. `field` is the JSON Pointer of what is wrong, such as `/fr/components/name/label`; it is absent when the problem is the whole catalogue. `message` is a fixed sentence for the kind of problem, the same on every host, and repeats nothing of the catalogue. |
| 400, 413, 415 | `bad_document` and `unsupported_media_type`. |

A catalogue holds at most 64 languages and 10,000 texts. A text is at most 16 KiB, a key at most 190 UTF-16 units (as JavaScript counts a text: an emoji is two), and keys nest at most 12 levels below the form or the owner of a text.

## Passkeys

On with `datum.webauthn.enabled` on a host that has the passkey module. Spring Boot serves these routes; the FastAPI host does not.

- Bodies are JSON up to 64 KiB.
- Replies are `Cache-Control: no-store`.
- A passkey is named in a path by its credential id (base64url).

The challenge, register and check-challenge routes are throttled; the others on this page are not. The checks on a throttled route run in this order (check-challenge has no body, so it has no steps 1 and 3):

1. The `Content-Type` (415).
2. The address limit (429).
3. The body (413, 400).
4. The form named (404).
5. Passkeys not set up (503).
6. The person's right to make a passkey here (403): the sign-in, then the context, then whether forms make passkeys.
7. The per-form throttle (429).
8. The work.

A passkey that was revoked is 409 on the check routes, after step 5 and before its challenge is looked at. The application's own registration hooks may refuse a challenge or a registration with 403, 409 or 422 and codes of their own.

| Route | Request | Success |
|---|---|---|
| `POST /api/webauthn/challenge` | `{ "context"?, "form"?, "label"? }`. With `form`, `context` is `submit` (the default), `amend` or `test`. Without `form`, it is `account` (the default), and the passkey is made ahead of time on a signed-in account. | 200. The registration options for the browser's `create()`: `challenge`, `token`, `expires`, `rp`, `user`, `userVerification`, `residentKey`, `excludeCredentials`, `pubKeyCredParams`, `attestation`. `expires` is in epoch seconds. |
| `POST /api/webauthn/register` | `{ "token", "form"?, "label"?, "credential", "context"? }`. The token is the challenge's, single-use and signed. It serves only the person, the form and the context it was issued for. | 201. `{ "id", "transports", "algorithm", "publicKey", "label", "createdAt" }`. |
| `GET /api/webauthn/passkeys?form=` | With `form`: what the page needs to sign that form. Without: the caller's own list. | 200. With `form`: `{ "passkeys": [ { id, transports, algorithm, publicKey } ], "signing": { mode, scope, placement, userVerification, statement?, unavailable, rpId, ready, register, signIn, signedIn, labelPath? } }`. Without: `{ "passkeys": [ { id, transports, algorithm, publicKey, label, formId, origin, browser, createdAt, lastUsed, revoked } ] }`; `createdAt` and `lastUsed` are ISO 8601 text, and `lastUsed` is `null` for a passkey never used. |
| `DELETE /api/webauthn/passkeys/{id}` | none | 200. `{ "id", "status": "deleted" or "removed" }`. A passkey that has signed a stored submission is kept with its label cleared, so the signature can still be checked. |
| `POST /api/webauthn/passkeys/{id}/check-challenge` | none | 200. `{ challenge, token, expires, rpId, allowCredentials, userVerification }`, a challenge to test that passkey with. |
| `POST /api/webauthn/passkeys/{id}/check` | `{ "token", "assertion" }` | 200. `{ "ok": true, "lastUsed": <epoch seconds> }`. |

A read with `form` answers 200 on a host where passkeys are not set up: `ready` is `false`, and the page decides by `mode` and `unavailable`. A visitor's `passkeys` is always `[]`.

A passkey your application revoked stays in its owner's list with `revoked: true`, and no form's list has it. With `datum.webauthn.passkeys=form`, a passkey made at a form is in that form's list only and signs only for it; one made on the account is in every form's list.

Only the owner may list, remove or check a passkey; one that is not yours is 404 `passkey.notFound`, as one that does not exist.

| Status | Code | When |
|---|---|---|
| 400 | `passkey.bad_request`, `passkey.challenge` | The body is not the expected shape, or names a context other than `account` with no form; the challenge expired, was already used, or was issued for another person, form or context. |
| 403 | `access.denied`, `signing.sign_in`, `signing.context`, `signing.register_off` | Anonymous caller where a sign-in is needed; a context that is not allowed here (`test` is open only to `datum.webauthn.test-roles`); the site does not make passkeys at its forms. |
| 404 | `signing.off`, `form.notFound`, `passkey.notFound` | The form is not signed, or nobody has it; the text is not a form key; no such passkey of yours. |
| 409 | `passkey.exists`, `passkey.revoked` | The credential is already registered, or its key is under another credential id; the passkey was revoked. |
| 422 | `passkey.invalid`, `passkey.check`, `passkey.counter` | The registration did not verify; the test assertion did not verify; the signature counter did not go up, which happens when a passkey is copied (one that keeps no counter reports 0 each time, and that is not refused). |
| 429 | `flood` | Throttled, with `Retry-After`. |
| 503 | `signing.not_set_up` | `datum.webauthn.rp-id` and `origins` are not set. No `Retry-After`. |

How a form requires a signature, and what the submission carries, is on [Signing a form with a passkey](/passkey-signing).

## Assets and host.json

Served by the UI starter, outside the endpoint catalogue.

| Route | Reply |
|---|---|
| `GET /datum/assets/host.json` | JSON, `Cache-Control: no-cache`. See below. |
| `GET /datum/assets/datum-host.js` | The page glue, `no-cache`. See [Server hosts](/server-hosts#the-page-glue). |
| `GET /datum/assets/{buildId}/{path}` | A bundle file. `ETag` is the file's SHA-256 (a host may send it as a weak tag, `W/"..."`, to a request that accepts compression), `Cache-Control` is immutable and long-lived, and a matching `If-None-Match` is 304. An unknown build id or path is 404. |

`host.json` holds:

| Member | Meaning |
|---|---|
| `buildId` | The id of the build the host serves. It is part of every bundle URL, so a new build never meets a stale cache. |
| `assetsBase` | The URL prefix of the bundle files, build id included. |
| `apiBase` | The base of the API routes. |
| `csrf` | `headerName`, `cookieName` and `metaName`: where the page finds the CSRF token and which header carries it back. |
| `bindings` | `default`, `routes` (a form key to a binding id) and `catalog` (`id`, `label`, `pdfTheme?`): which design-system binding draws each form. |
| `paths` | Where optional capabilities live, such as `webauthn` and `tsa`. Absent when none is on. |

## Management routes (FastAPI)

The FastAPI host also ships probes:

- `GET /livez` answers while the process does, with no body.
- `GET /readyz` is 200 when the runtime is up and 503 otherwise, with no body.
- `GET /health` reports the runtime and the stores: 200 when all are up, 503 with the same report when one is down.
- `GET /info` reports the versions and the settings the host runs with.
- `POST /recheck` (off unless `datum.web.management.recheck`) runs the runtime check again.

`/health`, `/info` and `/recheck` stand behind the dependencies the application gives the management router; the two probes answer anyone.

Spring Boot serves the same through its actuator: the health endpoint and its groups for liveness, readiness and the stores, `info.datum` on the info endpoint, and the `datum` endpoint, where a read is the status and the settings and a write runs the check again.
