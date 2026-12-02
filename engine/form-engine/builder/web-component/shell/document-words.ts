/**
 * How the shell names a mode's documents: the noun a mode or a document uses for itself, and the
 * kind the bar's label shows. Pure, read by the bar, its menu and the phone's drawer alike.
 */
import type { BuilderWords } from "../../logic/builder-texts.js";
import { PRIMARY_BUILDER_MODE, type BuilderDocument, type BuilderMode } from "../builder-modes.js";

/**
 * A mode's word for one of its documents (`BuilderDocuments.noun`), lower case — the document's
 * own word first when it has one (`BuilderDocument.noun`); "document" when neither names one.
 */
export function documentNoun(mode: BuilderMode, document: BuilderDocument | undefined, words: BuilderWords): string {
  const noun = document?.noun?.trim() || mode.documents?.noun?.trim();
  return noun ? noun : words.text("shell.doc.noun");
}

/**
 * What kind of document the bar's label names: "Form" for the builder's own tree, "PDF layout"
 * for a layout, else the document's word capitalised ("Journey").
 */
export function documentKind(mode: BuilderMode, document: BuilderDocument | undefined, words: BuilderWords): string {
  if (mode.id === PRIMARY_BUILDER_MODE) {
    return words.text("shell.workspace.form");
  }
  const noun = documentNoun(mode, document, words);
  return mode.id === "pdf" && noun === "layout" ? words.text("shell.doc.kind.pdfLayout") : capitalized(noun);
}

export function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
