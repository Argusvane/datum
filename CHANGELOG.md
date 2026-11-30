# Changelog

All notable changes to Datum are recorded in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Before 1.0.0 the definition format and the program
contracts can change between 0.x releases, and every such change is listed here. One tag, such as `v0.1.0`, names a
release across npm, Maven Central and PyPI. 0.1.0 is published to npm only. What is published today is in
[Release status](https://datum.argusvane.com/docs/introduction#release-status).

## [Unreleased]

### Changed

- The definition's nesting caps now match the server hosts' sandbox, whose C stack is fixed at 64 KiB: a formula
  nests at most 10 levels (was 100), a rule written as a tree at most 40 JSON levels (was 200), and a field pattern's
  groups at most 16. `check`, and so the builder's Save and a host's registration, refuses a definition past one
  under every `formulaErrors` word, with the new codes `formula.tooDeep` and `component.pattern.tooDeep`, so a
  definition that could not be judged on a server is refused when it is saved. See
  [Limits](https://datum.argusvane.com/docs/limits#formulas).
- The copy a `between` or `in` makes of a long chain of terms, a keyed path read, and the answer the sandbox writes
  past 16 levels are loops, so a chain's length or a deep configuration costs the sandbox's stack nothing.
- The conformance suite's runner on `qjs-wasi.wasm` holds each call to the servers' stack check, so a run that
  would end as a trap on a server is no answer there either. The new vector DEF-17 checks the caps at their
  boundaries on every host.

## [0.1.0] - 2026-11-26

The first release, 0.1.0, contains the following.

### Added

- The form definition: one JSON file holding a form's components, data model, rules written as formulas, pages,
  journeys, translations, tests and PDF layouts.
- The form engine, in plain TypeScript with no framework: validation, rules, journeys and the builder's logic.
- `<datum-form>`, the web component that draws a form on any page, and `<datum-form-builder>`, the visual builder,
  as script-tag bundles with drafts, print, languages and agent tools for browser assistants. Datum's own look is
  built in and has light and dark schemes.
- The validation sandbox: the same validation program runs in the browser and on a server, in a WebAssembly sandbox
  with a time budget, a memory limit and a framed answer.
- The PDF kernel: PDFs rendered from a form's layouts or filled into a template, tagged for accessibility, PDF/A,
  signed (PAdES, with a timestamp), and verified.
- Signed submissions with a passkey (WebAuthn), and a local PIV signing agent for hardware tokens and certificate
  files. The agent runs from the repository.
- Form tests: scenarios kept with a form, run in the builder, from the command line (`@argusvane/datum-form-test`)
  and in a vitest suite.
- The conformance suite (`@argusvane/datum-conformance-suite`): `datum-security-check`, `datum-host-check` and
  `datum-binding-check`, which hold a sandbox program, a server host and a binding to their contracts.
- Server hosts: Spring Boot (Maven, group `com.argusvane`, with starters for submissions, UI, PDF, timestamp and
  passkeys) and FastAPI (PyPI, `argusvane-datum-*`), both tested on Linux. Other frameworks run the same two programs
  through the framework-free sandbox libraries (`datum-sandbox` on the JVM, `argusvane-datum-sandbox` in Python).
  In 0.1.0 they run from the repository; their Maven Central and PyPI packages come in a later release.
- An address limit on both hosts (`datum.web.throttle.address-limit`, default 600 per window; FastAPI
  `address_limit`). Every throttled request is counted by its address before its body is read, so a flood of bodies
  that never parse is refused with 429 `flood` as well. The per-form limit still counts after the parse. The host
  check has a new case, FLD-02, and a host running it sets `address-limit=200`.
- Nine reference design-system bindings (GC Design System, USWDS, GOV.UK, Bootstrap, Nova Scotia, Alberta, Québec,
  Ontario and Fluent UI), a binding kit that tests a binding, and the Font Awesome icon-set plugin. They are
  reference and demo material that is not published as packages.
- Air-gapped deployments: an offline bundle, with each binding's files packed, and a check that nothing reaches out.
- Documentation at https://datum.argusvane.com/docs/, including the threat model, and the project site with a live
  demo.
- Release assets: the bundles as plain script files on the GitHub Release, with their source maps.
