# ADR 0184: Every delivery is a new record

## Status

Accepted. Supersedes ADR 0052 decision 8, ADR 0064 decision 5 and the idempotency bullet of ADR 0152 decision 7.

## Context

ADR 0052 decision 8 had the browser mint a submission key (a version 4 UUID) once per submit attempt and send it
beside the document, `{ document, submissionKey }`, and ADR 0064 decision 5 made the key what one submission is on
every host. A delivery without a key was a 400. A known key with the same digest was answered with the first record's
receipt and stored once. A known key with another digest was a 409 `submission.keyConflict`, looked up before the
document was judged. Two deliveries of one key in flight together shared one run (the TypeScript service's
`receiving` map, FastAPI's `_InFlight`, the JVM's `InFlightAttempts`) or waited for each other. The JVM and FastAPI
hosts kept the accepted keys in an idempotency store (`SubmissionIdempotencyStore`), in memory or, on Spring Boot,
in the `datum_submission_digest` table.

The feature cost more than it gave:

- **It promised what one process cannot keep.** The in-flight guard holds only inside one process. Across
  instances, two deliveries of one key that overlap both reach the handler, unless the store is shared and its write
  is atomic, and even then the handler has already run twice. ADR 0152 already said that a handler that must be
  exactly-once keeps its own unique constraint. So the guarantee a host could rely on was the one it built itself.
- **De-duplication is the host's to define.** What counts as "the same submission" differs by host: a broker's
  message id, a case number, a signed-in user and a form, a payment reference. A key minted by the page covers one of
  those (a double click or a proxy's repeat) and none of the others. Hosts with a real rule kept it in their own
  table anyway.
- **It made delivery harder than it needed to be.** Every channel had to make or carry a key: the page, a queue
  consumer, a JDBC batch, an import (which keyed on the file's hash). Every host carried a store SPI, its in-memory
  and SQL implementations, a table, a health detail, a replay event, a 409 code and an in-flight registry, with tests
  for each on three stacks.

## Decision

1. **Every delivery is judged and stored as a new record.** The browser sends `{ document }`, as it did before keys.
   The service judges it, runs the handler and keeps the record each time. A double click or a proxy's retry may make
   two records. There is no replay of an earlier receipt, no `submission.keyConflict` and no in-flight sharing or
   refusal. The browser still joins a second Submit press to the attempt in flight, so one press is one delivery.

2. **A host that needs de-duplication does it itself,** before or inside its handler, on the key that means "the
   same submission" to it: a unique constraint in its own table, a broker's message id, an idempotency header it
   defines. The digest says what was delivered, not whether it was delivered before: two people who give the same
   answers share one, so it is no such key.

3. **An older page's key is accepted and ignored.** A page still cached from before this change sends `submissionKey`
   beside the document. Every host accepts that body and reads nothing from the field, whatever it holds. A host that
   reads delivery bodies strictly (FastAPI refuses other members) lets this one member through. It is never stored,
   logged, handed to a handler or answered.

4. **The idempotency store is removed, with its table.** `SubmissionIdempotencyStore` and its implementations, the
   redelivered event and outcome, the `handled` member of the 200 body, the store's settings and its health detail go
   on the JVM and FastAPI hosts. The TypeScript records lose `submissionKey`, and the record filter loses it too. The
   table goes by a forward migration, `V201__datum_submissions.sql` (`DROP TABLE IF EXISTS
   datum_submission_digest`), for every dialect; `V200` stays as it shipped. The Spring Boot schema initializer has
   no submissions tables left to make.

5. **The passkey signature guard stays.** A signature's use is remembered (`SignatureUseStore` on the TypeScript
   service, the passkey use store on the JVM host), and the same signed document sent again is a replay: the
   TypeScript service stores it with its signature invalid, the JVM host refuses it (`signature.invalid`). That guard
   is about a signature's freshness, not about one submission. Before this change, a retry under the same key was
   answered before the guard ran; now it reaches the guard. (FastAPI has no passkey capability yet.)

6. **A PDF import still finds its record by digest.** `importPdf` answers with the accepted record whose digest the
   file carries, if the store has one, and notes it. That is the import's own reading of a file it can see whole,
   not a delivery from a page.

## Consequences

- The wire is simpler: one body, `{ document }`, and the 409 of `POST /submissions` is `form.outdated` only. The
  conformance suite's key cases are retired, not renumbered.
- A host upgrading from the key feature runs `V201` (Flyway does it), drops its idempotency store bean or setting,
  and moves any de-duplication it relied on into its handler.
- A page that retries a delivery after a network failure may make a second record. A host for which that matters
  de-duplicates on its own key.
- Handlers no longer receive a submission key. A handler that kept one in its own table keys on something the host
  defines instead.
