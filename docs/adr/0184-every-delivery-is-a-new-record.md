# ADR 0184: Every delivery is a new record

## Status

Accepted. Supersedes ADR 0052 decision 8, ADR 0064 decision 5 and the idempotency bullet of ADR 0152 decision 7.
Amended: decision 5 (the TypeScript service stored a replay with its signature invalid), decision 3 (a key was
accepted and ignored; the JVM hosts and FastAPI took a bare envelope, and the JVM hosts' dry run a `logLevel`) and
decision 4 (a second script dropped the table).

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

3. **The body is `{ document }` and nothing else.** A check adds its `scope` and `pageId`; the dry run
   (`POST /submissions/test`) adds nothing. A bare envelope, and any other member beside the document (`submissionKey`
   and `logLevel` included), is refused with 400 `bad_document` by the TypeScript service's routes, the JVM hosts and
   FastAPI alike, so a page and a host that disagree about the body find out at once. No
   page that sends a key was ever in use, so none is let through.

4. **The idempotency store is removed, with its table.** `SubmissionIdempotencyStore` and its implementations, the
   redelivered event and outcome, the `handled` member of the 200 body, the store's settings and its health detail go
   on the JVM and FastAPI hosts. The TypeScript records lose `submissionKey`, and the record filter loses it too. The
   script that made the table, `V200__datum_submissions.sql`, is deleted for every dialect: no server package was ever
   published, so no database in use has the table and no forward migration drops it. The other modules' scripts keep
   their numbers. The Spring Boot schema initializer has no submissions tables left to make.

5. **The passkey signature guard stays.** A signature's use is remembered (`SignatureUseStore` on the TypeScript
   service, the passkey use store on the JVM host), and the same signed document sent again after it was
   accepted is a replay: both refuse it (`signature.invalid`, 422) and keep no record (ADR 0064 decision 12). That guard
   is about a signature's freshness, not about one submission. Before this change, a retry under the same key was
   answered before the guard ran; now it reaches the guard. (FastAPI has no passkey capability yet.)

6. **A PDF import still finds its record by digest.** `importPdf` answers with the accepted record whose digest the
   file carries, if the store has one, and notes it. That is the import's own reading of a file it can see whole,
   not a delivery from a page.

## Consequences

- The wire is simpler: one body, `{ document }`, and the 409 of `POST /submissions` is `form.outdated` only. The
  conformance suite's key cases are retired, not renumbered.
- A development database that already ran `V200` or `V201` has to be recreated: Flyway's validation refuses an applied
  script that is no longer there.
- The host kits hold every host to decision 3 on a delivery and a check with a case of their own (SUB-09), to the
  wrapper on a delivery with another (SUB-10), and to both on the dry run (DRY-04).
- How much a run logs is the host's setting (`datum.host.log-level`) or a hook's word for one form, never the body's.
  The in-process dry run takes no level either: `SubmissionService.test` has no such argument in Java or in Python.
- A page that retries a delivery after a network failure may make a second record. A host for which that matters
  de-duplicates on its own key.
- Handlers no longer receive a submission key. A handler that kept one in its own table keys on something the host
  defines instead.
