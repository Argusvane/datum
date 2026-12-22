/**
 * The English of the inspector's dialogs: the options and messages editor, its discard question and
 * the larger text editor, in the lazy chunk the inspector loads the first time one is opened
 * (inspector-dialogs.ts), kept out of the eager table in `logic/builder-texts.ts` (to keep the
 * eager bundle small). Read only by the dialogs' code (inspector-options-dialog.ts,
 * inspector-text-dialog.ts, shared/dialog-markup.ts) through this module's lookups; a host catalog
 * words them by key as any other. The rows' own buttons (Edit options…, Edit messages…, Open
 * larger) are drawn with the panel, so their keys are the core table's.
 * `engine/tests/builder/builder-texts.test.ts` holds each key to exactly one table and each table to
 * its own readers.
 */
import { areaText } from "../../logic/builder-texts.js";

export const INSPECTOR_DIALOGS_EN = {
  "optionsEditor.options.noun": "option",
  "optionsEditor.options.keyHeader": "Key",
  "optionsEditor.options.textHeader": "Label",
  "optionsEditor.options.hint":
    "Each row is one choice: the key is what the form stores when it is picked, the label is what the person filling the form reads — per language, with the default as the fallback. Descriptions adds a line of help under each option. Pasting a list makes one option per line.",
  "optionsEditor.discard.title.one": "Discard 1 change?",
  "optionsEditor.discard.title.other": "Discard {count} changes?",
  "optionsEditor.discard.body":
    "What you changed in this dialog has not been applied. Discard closes it and keeps the list as it was.",
  "optionsEditor.discard.keep": "Keep editing",
  "optionsEditor.err.rowUnfinished":
    "Row {n} is not finished: it has a key but no label. Add a label, or clear the key.",
  "optionsEditor.options.empty": "No options yet — add one below, or import a list.",
  "optionsEditor.options.newKeyPlaceholder": "Key (stored value)",
  "optionsEditor.options.newTextPlaceholder": "Label",
  "optionsEditor.options.addLabel": "Add option",
  "optionsEditor.options.exportTitle": "Download the options as JSON",
  "optionsEditor.options.importTitle": "Replace the options with a JSON file",
  "optionsEditor.options.close": "Close options editor",
  "optionsEditor.messages.noun": "message",
  "optionsEditor.messages.keyHeader": "Code",
  "optionsEditor.messages.textHeader": "Message",
  "optionsEditor.messages.hint":
    "Every code this component's own checks can raise is a row, with what it means beside it; a blank row keeps the page's or engine's wording, shown greyed in the cells — Use default copies it in to edit from. A message is what the person filling the form reads when that check fails — per language, with the default as the fallback — and may carry the error's details in braces, such as {minLength}. Any other code a server or a rule returns can be added below; the chips under the table list the rest.",
  "optionsEditor.messages.empty": "No messages yet — add one below, or import a list.",
  "optionsEditor.messages.newKeyPlaceholder": "Code (required, minLength, …)",
  "optionsEditor.messages.newTextPlaceholder": "Message",
  "optionsEditor.messages.addLabel": "Add message",
  "optionsEditor.messages.exportTitle": "Download the messages as JSON",
  "optionsEditor.messages.importTitle": "Replace the messages with a JSON file",
  "optionsEditor.messages.close": "Close messages editor",
  "optionsEditor.meaning": "Meaning",
  "optionsEditor.description": "Description",
  "optionsEditor.descriptions": "Descriptions",
  "optionsEditor.descriptionsTitle": "A line of help under each option, shown beside its label on the form",
  "optionsEditor.descriptionOf": "Description of {noun} {n}",
  "optionsEditor.partOf": "{part} of {noun} {n}",
  "optionsEditor.messageOf": "{code} {part}",
  "optionsEditor.newPart": "New {noun} {part}",
  "optionsEditor.moveUpLabel": "Move {noun} {n} up",
  "optionsEditor.moveDownLabel": "Move {noun} {n} down",
  "optionsEditor.useDefault": "Use default",
  "optionsEditor.useDefaultLabel": "Use the page's wording for {noun} {n}",
  "optionsEditor.useDefaultTitle": "Copy the page's wording in, to edit from",
  "optionsEditor.clearLabel": "Clear {noun} {n}",
  "optionsEditor.clearTitle": "Drop this code's wording; the page's or engine's applies again",
  "optionsEditor.removeLabel": "Remove {noun} {n}",
  "optionsEditor.source":
    "This field currently takes its options from the data source {source}; the list here applies only once no source is set.",
  "optionsEditor.chip.details": "Details a message may quote: {names}.",
  "optionsEditor.chip.taken": "Already has a row.",
  "optionsEditor.chip.free": "Click to put it in the code box.",
  "optionsEditor.titleOptions": "Options — {name}",
  "optionsEditor.titleMessages": "Validation messages — {name}",
  "optionsEditor.group.engine": "Other engine codes",
  "optionsEditor.group.page": "Named by the page",
  "optionsEditor.group.other": "Other codes",
  "optionsEditor.err.messageNoCode": "Message {n} has no code.",
  "optionsEditor.err.codeDup": 'Code "{code}" is used more than once.',
  "optionsEditor.err.messageEmpty": 'The message for "{code}" is empty.',
  "optionsEditor.err.optionNoKey": "Option {n} has no key.",
  "optionsEditor.err.keyDup": 'Key "{key}" is used more than once.',
  "optionsEditor.err.enterCode": "Enter the validation code the message is for (required, minLength, …).",
  "optionsEditor.err.enterKey": "Enter a key for the option (what the form stores when it is picked).",
  "optionsEditor.err.codeHasMessage": 'Code "{code}" already has a message.',
  "optionsEditor.err.keyExists": 'Key "{key}" already exists.',
  "optionsEditor.err.downloads": "Downloads are not available in this environment.",
  "optionsEditor.err.notJson": '"{file}" is not valid JSON.',
  "optionsEditor.err.notMessages": '"{file}" is not a messages map (expected { "code": "text", … }).',
  "optionsEditor.err.notOptions": '"{file}" is not an options list (expected [{ "value", "label" }, …]).',
  "optionsEditor.err.unreadable": '"{file}" could not be read.',
  "optionsEditor.err.tooLarge": '"{file}" is too large: at most {max} options and 2 MiB.',
  "optionsEditor.err.tooMany": "A list holds at most {max} options.",
  // The larger text editor (Open larger): drawn in the same frame, with the same discard question.
  "textEditor.done": "Done",
  "textEditor.discard.body":
    "What you changed in this dialog has not been applied. Discard closes it and keeps the text as it was."
} as const;

export const { builderText, areaWords } = /* @__PURE__ */ areaText(INSPECTOR_DIALOGS_EN);
