/**
 * The one sentence an error entry carries for its status and code, the same on every host: the table of
 * site/docs/codes.md ("What a host says with a code"), which the Java kit's WireRules holds too. A reply that says
 * something else, or nothing, breaks a rule every reply meets; since a sentence is fixed, no reply can repeat what the
 * request asked for. `401 unauthorized` and `403 access.denied` are not here: an
 * application's own security, or a hook, may word those.
 * tests/host-check/http.test.ts holds this table to the page and to the Java kit.
 */
export const HOST_MESSAGES: Readonly<Record<string, string>> = {
  "400 bad_document": "The request could not be read: it is not what this address takes.",
  "400 bad_request": "The request has a value that is not allowed.",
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
  "409 form.outdated": "The form has changed since it was loaded. Reload it and try again.",
  "409 signature.stale": "The form's signing settings have changed since it was loaded. Reload it and sign again.",
  "413 bad_document": "The body is larger than the limit.",
  "415 unsupported_media_type": "The Content-Type is not supported.",
  "422 definition.id.mismatch":
    "The form's id must stay the key it is saved under, because every submission carries it. Change it back in the Identity section.",
  "422 definition.number.nonFinite": "The definition has a number that JSON cannot write.",
  "422 definition.tooDeep": "The definition is nested too deep.",
  "422 definition.tooCostly":
    "The definition is too large or too complex to check in the time the server allows. Split it into smaller forms, or remove components, options or long paths.",
  "422 template": "The form's PDF layout cannot be used.",
  "422 render_limit": "The PDF would have more pages than its layout allows.",
  "422 unknown_component": "The form has a component that cannot be drawn in a PDF.",
  "422 conformance": "The PDF cannot meet the PDF/A level it is to have.",
  "422 attachment_budget": "The uploaded files cannot be put in the PDF.",
  "429 flood": "Too many requests. Try again later.",
  "501 forms.readOnly": "This server cannot save forms: its form repository is read-only.",
  "503 server.busy": "The site is busy right now. Try again in a moment.",
  "503 server.unavailable": "The site cannot do this right now. Try again later.",
  "503 validator_unavailable": "The answers cannot be checked right now. Try again later.",
  "503 data_source.unavailable": "The data source is not available right now.",
  "503 signing.not_set_up": "Passkeys are not set up on this site.",
  "503 wasm.execution_error": "The request could not be processed: the run did not finish.",
  "503 outcome_too_large": "The request could not be processed: its result is too large.",
  "503 definition.tooDeep": "The form could not be processed: it is nested too deep."
};
