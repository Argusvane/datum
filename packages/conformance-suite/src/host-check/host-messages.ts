/**
 * The one sentence an error entry carries for its status and code, the same on every host: the table of
 * site/docs/codes.md ("What a host says with a code"), which the Java kit's WireRules holds too. A reply that says
 * something else, or nothing, breaks a rule every reply meets; since a sentence is fixed, no reply can repeat what the
 * request asked for. `403 access.denied` is not here: an application's own security or hook may word that one.
 * tests/host-check/http.test.ts holds this table to the page and to the Java kit.
 */
export const HOST_MESSAGES: Readonly<Record<string, string>> = {
  "400 layout.notTemplate": "The layout to fill is not a template layout.",
  "400 pdf.notAPdf": "The file is not a PDF.",
  "400 pdf.unreadable": "The PDF cannot be read for verification.",
  "404 form.notFound": "There is no such form.",
  "404 layout.notFound": "The form has no such PDF layout.",
  "404 data_source.notFound": "There is no such data source.",
  "404 certificate.notFound": "This server has no PDF signing certificate.",
  "404 signing.off": "This form is not signed.",
  "404 passkey.notFound": "There is no such passkey.",
  "409 form.exists": "A form with this id exists already: open it to change it, or give this one another id.",
  "413 bad_document": "The body is larger than the limit.",
  "415 unsupported_media_type": "The Content-Type is not supported.",
  "429 flood": "Too many requests. Try again later.",
  "503 server.busy": "The site is busy checking other submissions. Try again in a moment.",
  "503 server.unavailable": "Submissions cannot be checked right now. Try again later.",
  "503 validator_unavailable": "Submissions cannot be checked right now. Try again later.",
  "503 data_source.unavailable": "The data source is not available right now.",
  "503 signing.not_set_up": "Passkeys are not set up on this site.",
  "503 wasm.execution_error": "The form could not be processed: the run did not finish.",
  "503 outcome_too_large": "The form could not be processed: its result is too large.",
  "503 definition.tooDeep": "The form could not be processed: it is nested too deep."
};
