/**
 * The Journeys designer's English (its checks, panels and palette: the designer's lazy chunk), kept out of the eager table in `logic/builder-texts.ts` so the builder entry
 * carries none of it (to keep the eager bundle small). Every key here is read only by code
 * in that chunk, through this module's `builderText` and its kin (or `areaWords`, the builder words reading this table): the lookup is the builder's
 * one (`builderText`), this table only supplies the English. `engine/tests/builder/builder-texts.test.ts`
 * holds each key to exactly one table and each table to its own readers.
 */
import { areaText } from "../logic/builder-texts.js";

export const JOURNEY_EN = {
  "journey.designer.ui.journey": "Journey",
  "journey.designer.ui.validation": "Validation",
  "journey.designer.ui.wording": "Wording",
  "journey.designer.ui.page-id": "Step id",
  "journey.designer.ui.what-routes-and-a-submission-s-record-name-the-pag":
    "What routes and a submission's record name the step by: unique in the journey, and never the id of one of the form's components. Blank: the builder names it.",
  "journey.designer.ui.page": "Step",
  "journey.designer.ui.page-count": "Progress",
  "journey.designer.ui.whether-each-questions-page-is-captioned-with-wher":
    "Each questions step is captioned with where it sits on the path, unless this is None. Not drawn while the step heading is hidden.",
  "journey.designer.ui.page-heading": "Step heading",
  "journey.designer.ui.each-page-s-own-heading-with-the-form-s-title-as-a":
    "Each step’s own heading, with the form’s title as a caption over it. Hidden: the form’s title heads the step as it heads the whole form, so a one-step journey looks like the form.",
  "journey.designer.ui.answers-on-pages-the-path-skips": "Answers off the path",
  "journey.designer.ui.a-component-s-own-setting-for-hidden-answers-wins-":
    "A component's own setting for hidden answers wins over this.",
  "journey.designer.ui.checking-on-continue": "On Continue",
  "journey.designer.ui.every-page-unless-the-page-says-otherwise": "Every step, unless the step says otherwise.",
  "journey.designer.ui.ask-the-host-s-server-on-continue": "Ask the host's server",
  "journey.designer.ui.sends-every-answer-so-far-the-host-supplies-the-wa":
    "Sends every answer so far; the host supplies the way to its server.",
  "journey.designer.ui.the-check-when-the-person-submits": "The check when the person submits",
  "journey.designer.ui.a-preview-in-this-builder-never-asks-the-server":
    "A preview in this builder never asks the server.",
  "journey.designer.ui.kind": "Kind",
  "journey.designer.ui.form-component": "Form component",
  "journey.designer.ui.which-of-the-form-s-components-the-page-asks-a-gro":
    "Which of the form's components the step asks; a group brings everything in it.",
  "journey.designer.ui.goes-to": "Goes to",
  "journey.designer.ui.where-the-person-goes-when-this-route-is-taken-rou":
    "Where the person goes when this route is taken. Routes are tried in order and only go forward; set the condition in Logic (none: always).",
  "journey.designer.ui.none": "None",
  "journey.designer.ui.count-the-pages-page-2-of-5": "Count the steps: Step 2 of 5",
  "journey.designer.ui.shown": "Shown",
  "journey.designer.ui.hidden-the-form-s-title-heads-each-page": "Hidden (the form’s title heads each step)",
  "journey.designer.ui.kept-for-the-person-not-submitted": "Kept for the person, not submitted",
  "journey.designer.ui.kept-and-submitted": "Kept and submitted",
  "journey.designer.ui.cleared": "Cleared",
  "journey.designer.ui.check-each-page-on-continue": "Check each step on Continue",
  "journey.designer.ui.move-on-check-at-the-end": "Move on, check at the end",
  "journey.designer.ui.no": "No",
  "journey.designer.ui.yes-after-the-page-s-own-checks": "Yes, after the step's own checks",
  "journey.designer.ui.stay-on-the-page-asking-to-try-again": "Stay on the step, asking to try again",
  "journey.designer.ui.go-on-without-the-server": "Go on without the server",
  "journey.designer.ui.in-the-browser-then-the-sandbox": "In the browser, then the sandbox",
  "journey.designer.ui.also-ask-the-host-s-server": "Also ask the host's server",
  "journey.designer.ui.questions": "Questions",
  "journey.designer.ui.exit-content-only-the-journey-stops-here": "Exit: content only, the journey stops here",
  "journey.designer.ui.check-the-page-on-continue": "Check the step on Continue",
  "journey.designer.ui.ask-the-host-s-server": "Ask the host's server",
  "journey.designer.ui.do-not-ask-the-server": "Do not ask the server",
  "journey.designer.ui.count-written-out": "Count the steps: Step 2 of 5 (written out)",
  "journey.designer.ui.shown-written-out": "Shown (written out)",
  "journey.designer.ui.kept-for-the-person-not-submitted-written-out":
    "Kept for the person, not submitted (written out)",
  "journey.designer.ui.check-each-page-on-continue-written-out": "Check each step on Continue (written out)",
  "journey.designer.ui.move-on-check-at-the-end-written-out": "Move on, check at the end (written out)",
  "journey.designer.ui.no-written-out": "No (written out)",
  "journey.designer.ui.stay-on-the-page-written-out": "Stay on the step (written out)",
  "journey.designer.ui.in-the-browser-then-the-sandbox-written-out": "In the browser, then the sandbox (written out)",
  "journey.designer.ui.questions-written-out": "Questions (written out)",
  "journey.designer.ui.as-the-journey-says": "As the journey says",
  "journey.designer.hint.pages": "No steps yet: add a Step from the palette.",
  "journey.designer.hint.content":
    "Nothing asked on this step yet: add a Form field from the palette, or drag one here from another step.",
  "journey.designer.hint.routes":
    "No routes: the person goes on to the next step. Add a Route from the palette to send them elsewhere.",
  "journey.designer.choose": "— choose —",
  "journey.designer.component.ref": "{label} ({id})",
  "journey.designer.route.kept": "{page} (kept as written)",
  "journey.designer.route.missingKept": "Missing step “{page}” (kept as written)",
  "journey.designer.route.behind": "{reference} ({detail}: ignored)",
  "journey.designer.question.notChosen": "Question (not chosen)",
  "journey.designer.route.arrow": "Route → {target}",
  "journey.designer.pageId.end": "“{end}” names the end of the journey, so a step cannot take it.",
  "journey.designer.pageId.taken": "Another step of this journey has the id “{id}”; routes would reach only the first.",
  "journey.designer.pageId.component": "“{id}” is the id of a component of the form; give the step an id of its own.",
  "journey.designer.pageId.field":
    "“{id}” is the id of a page-only field of this journey; give the step an id of its own.",
  "journey.designer.palette.page": "Step",
  "journey.designer.palette.field": "Form field",
  "journey.designer.palette.route": "Route",
  "journey.designer.help.journeyId":
    "The journey's id: what a host names to open it and what a submission records. It is set when the journey is added and stays when the journey is renamed.",
  "journey.designer.questions.one": "{count} question",
  "journey.designer.questions.other": "{count} questions",
  "journey.designer.add.hint":
    "A new journey starts as one empty step. Fill it from the Form fields panel, and add steps from the map.",
  "journey.designer.add.name": "Name",
  "journey.designer.add.start": "Start with",
  "journey.designer.add.empty": "One empty step",
  "journey.designer.add.onPageNow": "On the step now",
  "journey.designer.add.copy": "A copy of it",
  "journey.designer.new.label": "New journey",
  "journey.designer.new.button": "New journey…",
  "journey.designer.empty.title": "No journeys yet",
  "journey.designer.empty.lead":
    "A journey asks the form another way: a step at a time, skipping steps and branching on the answers. It starts as one empty step; the questions, their rules and their answers stay the form's.",
  "journey.designer.empty.form": "The form has {questions}, to put on the steps from the Form fields panel.",
  "journey.check.errors.one": "{count} error",
  "journey.check.errors.other": "{count} errors",
  "journey.check.warnings.one": "{count} warning",
  "journey.check.warnings.other": "{count} warnings",
  "journey.check.laterJourneys.one": "A later journey",
  "journey.check.laterJourneys.other": "{count} later journeys",
  "journey.check.duplicate.one":
    '{journeys} in the definition also has the id "{id}"; only this one can be opened. It is kept as written.',
  "journey.check.duplicate.other":
    '{journeys} in the definition also have the id "{id}"; only this one can be opened. They are kept as written.',
  "journey.check.unreadable.one":
    "One journey in the definition cannot be read{problem}, so no host can open it. It is kept as written and not listed here.",
  "journey.check.unreadable.other":
    "{count} journeys in the definition cannot be read{problem}, so no host can open them. They are kept as written and not listed here.",
  "journey.check.routeRisky":
    'The pattern "{pattern}" in this rule\'s condition repeats a repeat (or a back-reference), which can take very long on some text, so the form refuses it unless the host allows risky patterns. With formula mistakes set to Fail, the form does not open.',
  "journey.check.routeRefused":
    "The form refuses this rule's condition when it runs: {problem} With formula mistakes set to Fail, the form does not open.",
  "journey.check.routeNotBoolean":
    'This rule\'s condition comes to a number or text, not yes or no, so it never holds and the rule is never followed. Compare it, for example with > 0 or = "yes".',
  "journey.designer.limit.routes": "A step can have at most {max} Go to rules.",
  "journey.designer.limit.pages": "The journeys can have at most {max} steps in all.",
  "journey.check.unwritable":
    "This journey cannot be saved as it stands ({problems}), so the last version that could is kept. Undo the change, or fix it in the JSON tab.",
  "journey.designer.noJourney": "No journey yet",
  "journey.designer.fix.optionalNamed": "Make {field} optional on the form",
  "journey.designer.fix.optionalIt": "Make it optional on the form",
  "journey.designer.fix.ask": "Ask it here",
  "journey.designer.fix.remove": "Remove",
  "journey.designer.fix.removeWorkedOut": "Remove this worked-out value",
  "journey.designer.fix.fill": "Fill a form field…",
  "journey.designer.askDifferently": "Ask differently here…",
  "journey.designer.findings.requiredLeftOut":
    "{field} is required and is not asked in this journey. A submission is refused.",
  "journey.designer.findings.notAsked": "{field} is not asked in this journey.",
  "journey.designer.route.end": "End of the journey",
  "journey.designer.route.thisPage": "this step",
  "journey.designer.route.earlierPage": "an earlier step",
  "journey.designer.route.ignored": "{reference} ({detail}: ignored, routes only go forward)",
  "journey.designer.route.missing": "missing step “{page}”",
  "journey.designer.route.none": "Choose where this route goes (ignored until then)",
  "journey.designer.page.ref": "Step {number} · {name}",
  "journey.designer.page.refExit": "Exit · {name}",
  "journey.designer.stakes":
    "Any journey saved here is accepted by the server as a way to submit the form. The server holds every answer to the form's rules, asked or not: a required field left out blocks every submission, unless a default answers it or only the host decides whether it is shown or required.",
  "journey.designer.route.earlierChoice": "earlier step",
  "journey.designer.route.missingChoice": "Missing step “{page}”",
  "journey.designer.step.drawnTwice": "{ids} already on this step ({by}): not drawn again here. Place it once.",
  "journey.designer.step.newTitle": "Step {n}",
  "journey.designer.ui.check-answers": "Check answers",
  "journey.designer.review.section": "Answers listed",
  "journey.designer.review.listed": "Listed from the steps",
  "journey.designer.review.listed.description":
    "What this step will show, taken from the steps before it. To change what is listed, change the steps; to word a row, click it on the step.",
  "journey.designer.review.listed.none": "Nothing to list yet: ask a question on an earlier step.",
  "journey.designer.review.listed.count.one": "{count} answer listed",
  "journey.designer.review.listed.count.other": "{count} answers listed",
  "journey.designer.review.empty": "When an optional answer is blank",
  "journey.designer.review.emptyNotProvided": "Show “Not provided”",
  "journey.designer.review.emptyNotProvided-written-out": "Show “Not provided” (written out)",
  "journey.designer.review.emptyOmit": "Leave it out",
  "journey.designer.review.change": "Show Change links",
  "journey.designer.review.change.description":
    "A link beside each answer takes the person back to its step, and Continue there brings them back here.",
  "journey.designer.review.rowWording": "Wording of {field}",
  "journey.designer.review.rowWording.description": "What this row calls the answer. Blank: the field's own label.",
  "journey.designer.fix.moveEnd": "Move to the end",
  "journey.designer.fix.questions": "Make it a questions step",
  "journey.step.review.answer": "Answer",
  "journey.step.takeOff": "Take it off this step",
  "journey.step.takeOffBar": "Take off this step",
  "journey.step.fields.review": "A Check answers step lists the answers. It asks no form field.",
  "journey.step.fields.exit": "An ending sends nothing, so a form field on it would never be checked.",
  // A step's Logic tab: its Go to rules in the order they are tried, each opened in the Logic editor.
  "journey.rules.note": "Tried in order: the first rule that holds is taken. Each opens in the Logic editor.",
  "journey.rules.never":
    "Its rules are never tried: an ending stops the journey, and a Check answers step goes on to the end.",
  "journey.rules.route": "{number} · Go to {target}",
  "journey.rules.otherwise": "Otherwise · Go to {target}",
  "journey.rules.when": "Go to {target} when {condition}",
  "journey.rules.always": "Go to {target} always",
  "journey.rules.end": "the end",
  "journey.rules.new": "New rule"
} as const;

export const { builderText, builderPlural, builderTemplateParts, formatListText, areaWords } =
  /* @__PURE__ */ areaText(JOURNEY_EN);
