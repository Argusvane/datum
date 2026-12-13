/**
 * English for the Tests panel's wording of results (tests-words.ts, tests-accept.ts): a lazy chunk the builder loads
 * on first opening Tests, kept out of the eager table in
 * `logic/builder-texts.ts` so the builder entry carries none of it (to keep the eager bundle small). Every key here is read only by code in that chunk, through this module's
 * `builderText` and its kin (or `areaWords`): the lookup is the builder's one, this table only
 * supplies the English. `engine/tests/builder/builder-texts.test.ts` holds each key to exactly one table
 * and each table to its own readers.
 *
 * The engine reports codes and data, never sentences, so a sentence here is a
 * template for one code. A failed expectation is two halves, `what` (the thing expected) and
 * `found` (what the form did), joined by `tests.word.expected` for the full sentence and by
 * `tests.word.expectedShort` for the one-line summary under a list entry, so a translation can
 * order them as its language does. Field, page and layout names are the form's own words and
 * arrive in the slots already named.
 */
import { areaText } from "../logic/builder-texts.js";

export const TESTS_EN = {
  // --- the frame of a failed expectation ---------------------------------------------------
  "tests.word.expected": "Expected {what}; {found}.",
  "tests.word.expectedShort": "{what}; {found}.",
  "tests.word.inRow": "{label} (row {row})",
  "tests.word.nothing": "nothing",
  "tests.word.errorItem": "{field} ({code})",
  "tests.word.noPages": "no pages",
  "tests.word.cannotRun": "Step could not run: {reason}.",
  "tests.word.cannotRun.plain": "Step could not run.",
  "tests.word.notJudged": "Not judged here: {reason}.",
  "tests.word.notJudged.plain": "Not judged here.",
  "tests.word.unknownCode": "This step came to {code}.",

  // --- state expectations (expect x visible, required, ...) ----------------------------------
  "tests.word.state.toBe": "{field} to be {state}",
  "tests.word.state.itIs": "it is {state}",
  "tests.word.state.visible": "shown",
  "tests.word.state.hidden": "hidden",
  "tests.word.state.required": "required",
  "tests.word.state.optional": "optional",
  "tests.word.state.enabled": "enabled",
  "tests.word.state.disabled": "disabled",
  "tests.word.state.readonly": "read only",
  "tests.word.state.editable": "editable",
  "tests.word.state.empty.what": "{field} to be empty",
  "tests.word.state.empty.found": "it has an answer",
  "tests.word.state.notEmpty.what": "{field} to have an answer",
  "tests.word.state.notEmpty.found": "it is empty",
  "tests.word.side.empty": "empty",
  "tests.word.side.hasAnswer": "has an answer",

  // --- values, formulas, errors ---------------------------------------------------------------
  "tests.word.value.what": "{field} to be {value}",
  "tests.word.value.found": "it is {value}",
  "tests.word.value.foundNone": "it has no answer",
  "tests.word.value.none.what": "{field} to have no answer",
  "tests.word.value.not.what": "{field} not to be {value}",
  "tests.word.value.not.found": "it is",
  "tests.word.value.not.side": "not {value}",
  "tests.word.formula.what": "{formula} to hold",
  "tests.word.formula.found": "it came to {value}",
  "tests.word.formula.failed": "Could not work out {formula}.",
  "tests.word.formula.side": "true",
  "tests.word.error.what": "an error on {field} ({code})",
  "tests.word.error.whatAny": "an error on {field}",
  "tests.word.error.none": "there was none",
  "tests.word.error.has": "it has {errors}",
  "tests.word.error.side": "an error ({code})",
  "tests.word.error.sideAny": "an error",
  "tests.word.error.sideNone": "no error",
  "tests.word.message.what": "the message {message} on {field}",
  "tests.word.message.found": "it shows {messages}",
  "tests.word.message.none": "it shows no message",
  "tests.word.noError.on.what": "no error on {field}",
  "tests.word.noError.on.found": "it has {errors}",
  "tests.word.noError.any.what": "no errors",
  "tests.word.noError.any.found": "found {errors}",
  "tests.word.noError.side": "no error",

  // --- the verdict and what went out ------------------------------------------------------------
  "tests.word.verdict.what": "the form to be {verdict}",
  "tests.word.verdict.found": "it was {actual}",
  "tests.word.verdict.accepted": "accepted",
  "tests.word.verdict.refused": "refused",
  "tests.word.noVerdict.found": "nothing was submitted or checked before this line",
  "tests.word.notSubmitted": "Nothing was submitted or checked before this line, so there is nothing to compare.",
  "tests.word.submitted.what": "{field} to be sent as {value}",
  "tests.word.submitted.found": "it was sent as {value}",
  "tests.word.submitted.foundNone": "it was left out of the submission",
  "tests.word.submitted.side": "sent as {value}",
  "tests.word.submitted.sideNone": "left out of the submission",
  "tests.word.withheld.what": "{field} to be left out of the submission",
  "tests.word.withheld.found": "it was sent",
  "tests.word.withheld.foundValue": "it was sent as {value}",
  "tests.word.withheld.side": "left out of the submission",
  "tests.word.withheld.sideSent": "sent",
  "tests.word.withheld.sideValue": "sent as {value}",
  "tests.word.rows.what": "{field} to have {rows}",
  "tests.word.rows.found": "it has {rows}",
  "tests.word.rows.one": "{count} row",
  "tests.word.rows.other": "{count} rows",

  // --- journeys and layouts -------------------------------------------------------------------------
  "tests.word.noJourney":
    "This test expects a page or path, but the form is not running a journey. Add a `given journey` line.",
  "tests.word.page.what": "page {page}",
  "tests.word.page.found": "the form is on {actual}",
  "tests.word.path.what": "the path {pages}",
  "tests.word.path.found": "it was {pages}",
  "tests.word.pathEnd.what": "the path to end by {how}",
  "tests.word.pathEnd.found": "it ends by {how}",
  "tests.word.how.end": "running off the end",
  "tests.word.how.exit": "stopping at {page}",
  "tests.word.how.exitAny": "stopping at an exit page",
  "tests.word.how.none": "not ending",
  "tests.word.onPath.on.what": "page {page} to be on the path",
  "tests.word.onPath.on.found": "it is off it",
  "tests.word.onPath.off.what": "page {page} to be off the path",
  "tests.word.onPath.off.found": "it is on it",
  "tests.word.onPath.side.on": "on the path",
  "tests.word.onPath.side.off": "off the path",
  "tests.word.unknownPage": "The journey has no page {page}.",
  "tests.word.layout.what": "the PDF layout {layout}",
  "tests.word.layout.found": "the answers choose {actual}",
  "tests.word.layout.none": "none",

  // --- a statement the judge could not read ------------------------------------------------------
  "tests.word.unknownField": "The form has no field {path}.",
  "tests.word.unknownField.row": "{path} names a row the form does not have.",
  "tests.word.unknownField.noRowScope": "The formula reads {path}, but a test has no row to read it from.",
  "tests.word.unknownField.id": "The formula reads {path}, which is not a field id; use {id}.",
  "tests.word.badState": "{field} cannot be judged in that state.",
  "tests.word.badStatement": "This test has an expectation this version does not know.",

  // --- why a scenario, or a step, was not judged or could not run -------------------------------------
  "tests.reason.unreplayable.host": "its rule reads a host value; add a `given host.` line",
  "tests.reason.unreplayable.server": "its rule runs only on the server",
  "tests.reason.unreplayable.secret": "its rule uses a server secret",
  "tests.reason.unreplayable.clock": "its rule reads today's date; add a `given today` line",
  "tests.reason.unreplayable.browser": "its rule runs only in the browser",
  "tests.reason.unreplayable.clientDerived": "a calculation reads an answer the server took as sent",
  "tests.reason.refused.rows.max": "the section already holds the most rows it may",
  "tests.reason.refused.rows.min": "the section would fall below the fewest rows it may hold",
  "tests.reason.refused.operations.add": "the section does not allow adding rows",
  "tests.reason.refused.operations.remove": "the section does not allow removing rows",
  "tests.reason.refused.rowOutOfRange": "that row is not there",
  "tests.reason.refused.unknownCollection": "the form has no such section",
  "tests.reason.refused.change.notReview": "the test is not on a Check answers step",
  "tests.reason.refused.change.off": "the Check answers step has its Change links off",
  "tests.reason.refused.change.notListed": "the Check answers step does not list that answer",
  "tests.reason.refused.change.unreachable": "the step that asks it cannot be opened yet",
  "tests.reason.refused.other": "the form turned it down ({reason})",
  "tests.reason.refused.plain": "the form turned it down",
  "tests.reason.actionFailed": "an action failed: {message}",
  "tests.reason.actionFailed.plain": "an action failed before the test could run",
  "tests.reason.snapshotFailed": "the form's state could not be read after the last action: {message}",
  "tests.reason.snapshotFailed.plain": "the form's state could not be read after the last action",
  "tests.reason.clockUnset": "Needs a day: add a `given today` line",
  "tests.reason.unknownJourney": "The form has no journey {journey}.",
  "tests.reason.badGiven.locale": "The form does not offer the language {locale}.",
  "tests.reason.badGiven.options.unknownField": "Given options names {path}, which the form does not have.",
  "tests.reason.badGiven.options.noSource":
    "The choices of {field} do not come from a data source, so options cannot be given for it.",
  "tests.reason.badGiven.path": "The given {given} for {path} could not be applied.",
  "tests.reason.badGiven.named": "The given {given} could not be applied.",
  "tests.reason.badGiven.plain": "A given could not be applied.",
  "tests.reason.formulaInvalid.one": "A formula in the form does not compile, so there is nothing to test.",
  "tests.reason.formulaInvalid.other": "{count} formulas in the form do not compile, so there is nothing to test.",
  "tests.reason.driverFailed": "The form could not be set up to run this test.",
  "tests.reason.tooManySteps": "A test may have at most {max} statements.",
  "tests.reason.startFailed": "The test could not start.",
  "tests.reason.errored": "The test ended in an error.",
  "tests.reason.skipped": "Skipped.",
  "tests.reason.skipped.author": "Skipped: {reason}",

  // --- the line under a list entry, and the status words ---------------------------------------------------
  "tests.summary.line": "Line {line}: {text}",
  "tests.summary.unrun": "Not run yet",
  "tests.summary.running": "Running…",
  "tests.summary.passed": "Passes",
  "tests.summary.stale": "Not run since the last change",
  "tests.summary.failed": "Failed",
  "tests.summary.invalid": "Does not parse",
  "tests.summary.skipped": "Skipped",
  "tests.summary.error": "Could not run",
  "tests.status.invalid": "Does not parse",
  "tests.status.unrun": "Not run yet",
  "tests.status.running": "Running",
  "tests.status.stale": "Out of date",
  "tests.status.passed": "Passed",
  "tests.status.failed": "Failed",
  "tests.status.skipped": "Skipped",
  "tests.status.error": "Could not run",

  // --- parse problems (the engine's codes; the line comes in front) ----------------------------------------------
  "tests.problem.line": "Line {line}: {sentence}",
  "tests.problem.unknownStatement": 'Unknown statement "{word}".',
  "tests.problem.unknownStatement.plain": "This line is not a statement.",
  "tests.problem.expectedName": 'A test needs a name in quotes: test "name".',
  "tests.problem.duplicateName": 'Another test is already called "{name}"; give each test its own name.',
  "tests.problem.expectedPath": "Expected a field name{token} (for example total or items[0].qty).",
  "tests.problem.expectedValue":
    'Expected a value{token} (text in quotes, a number, true, false, null or a date like @"2026-01-31").',
  "tests.problem.expectedValue.list": "Expected a list in brackets, like (1, 2).",
  "tests.problem.expectedPage": "Expected a page{token}.",
  "tests.problem.expectedNumber": "Expected a whole number{token}.",
  "tests.problem.expectedEquals": 'Expected "=" here.',
  "tests.problem.expectedKeyword": 'Expected the word "{expected}".',
  "tests.problem.expectedKeyword.found": 'Expected the word "{expected}" but found "{token}".',
  "tests.problem.badState":
    'Unknown state "{word}"; use visible, hidden, required, optional, enabled, disabled, readonly, editable, empty or not empty.',
  "tests.problem.badCode": "An error code is letters, digits, dots, underscores and hyphens.",
  "tests.problem.badCode.found": 'An error code is letters, digits, dots, underscores and hyphens, not "{code}".',
  "tests.problem.badGiven": "A given sets today, locale, journey, host.<name> or options for <field>.",
  "tests.problem.badGiven.key":
    "A given sets today, locale, journey, host.<name> or options for <field>; the value for {key} is not usable.",
  "tests.problem.givenAfterStep": "A given belongs at the top of the test, before any action or expectation.",
  "tests.problem.duplicateGiven": "This test already sets {key}.",
  "tests.problem.skipAfterStep": "skip belongs directly under the test name, before any given or step.",
  "tests.problem.stepOutsideTest": 'This statement is outside a test; start with test "name".',
  "tests.problem.unterminatedString": "A quoted text has no closing quote.",
  "tests.problem.unterminatedString.curly": "A curly quote is not a quote here; use straight quotes.",
  "tests.problem.unclosedList": 'A list is not closed with ")".',
  "tests.problem.unclosedList.tooDeep": "The list nests too deeply.",
  "tests.problem.badFormula": "This is not a formula the language reads.",
  "tests.problem.badFormula.why": "This is not a formula the language reads: {why}",
  "tests.problem.trailingText": "There is text after the end of this statement{token}.",
  "tests.problem.tooLong": "The tests are longer than {max} characters.",

  // --- lints: advice beside a scenario that still runs (the line comes in front, as for a problem) -----------
  "tests.lint.unknownPath":
    "No field stores an answer at {path}, so the form keeps nothing there; the step still runs.",
  "tests.lint.changeUnknownPath":
    "No field stores an answer at {path}, so no Check answers step lists it; the step is refused.",

  // --- Accept new behaviour: why no rewrite is offered ------------------------------------------------------------
  "tests.accept.refused.formula": "A formula expectation cannot be rewritten for you; change the line yourself.",
  "tests.accept.refused.noActual":
    "What the form does now cannot be written as a value here; change the line yourself.",
  "tests.accept.refused.notExpectation": "Only a failed expectation can be accepted.",
  "tests.accept.refused.action": "A step that could not run cannot be accepted; fix the step first.",

  // --- Write a test: the names a scaffold gives its scenarios (tests-scaffold.ts) ------------------
  // Each name is the rule said as a fact about the target ("{target} is shown when {condition}") and its
  // counterpart. A test name is a quoted line, so the slots arrive as one line of text.
  "tests.scaffold.name.show.holds": "{target} is shown when {condition}",
  "tests.scaffold.name.show.fails": "{target} is hidden unless {condition}",
  "tests.scaffold.name.hide.holds": "{target} is hidden when {condition}",
  "tests.scaffold.name.hide.fails": "{target} is shown unless {condition}",
  "tests.scaffold.name.require.holds": "{target} is required when {condition}",
  "tests.scaffold.name.require.fails": "{target} is optional unless {condition}",
  "tests.scaffold.name.enable.holds": "{target} is enabled when {condition}",
  "tests.scaffold.name.enable.fails": "{target} is disabled unless {condition}",
  "tests.scaffold.name.readonly.holds": "{target} is read-only when {condition}",
  "tests.scaffold.name.readonly.fails": "{target} is editable unless {condition}",
  "tests.scaffold.name.validate.holds": "{target} is accepted when {condition}",
  "tests.scaffold.name.validate.fails": "{target} is refused unless {condition}",
  "tests.scaffold.name.calculate": "{target} is calculated as {formula}",
  "tests.scaffold.name.minRows.holds": "{target} is accepted at the minimum of {rows}",
  "tests.scaffold.name.minRows.fails": "{target} is refused below the minimum of {rows}",
  "tests.scaffold.name.maxRows.holds": "{target} is accepted at the maximum of {rows}",
  "tests.scaffold.name.maxRows.fails": "{target} is refused above the maximum of {rows}",
  "tests.scaffold.name.route": "{from} goes on to {target} when {condition}",
  "tests.scaffold.name.pdfLayout": "{target} is printed when {condition}",
  // The comment on a `set` line whose value the formula could not give: the author picks it.
  "tests.scaffold.pick.true": 'pick a value that makes "{formula}" true',
  "tests.scaffold.pick.false": 'pick a value that makes "{formula}" false',
  "tests.scaffold.note.pick": "Some values could not be chosen from the rule; fill in the lines marked with a comment.",
  "tests.scaffold.note.unsupported": "This rule has nothing a test can read yet; no test was written.",
  "tests.scaffold.note.route":
    "Continue only leaves a page whose answers are valid; add the answers of the pages before this one above the Continue.",
  "tests.scaffold.note.rows": "The row limit is too large to write out row by row, so only the other case is here.",
  "tests.scaffold.note.maxRows":
    "The form refuses a row past the maximum, so a test cannot reach the error; only the case at the limit is written.",
  "tests.scaffold.pick.rows": 'pick answers that make "{formula}" a limit above 0',
  // The comment where a row-limit case must fill its rows and no cell takes an answer the scaffold can write.
  "tests.scaffold.pick.fill": "give every row an answer: a row left empty does not count toward the minimum"
} as const satisfies Record<string, string>;

export const { builderText, builderPlural, builderTemplateParts, formatListText, areaWords } =
  /* @__PURE__ */ areaText(TESTS_EN);
