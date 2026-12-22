import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import { renamePdfReferences, type PdfRenameUnparsed } from "../references/rewrite-pdf.js";
import type { ValuePathMoves } from "../formula/rename.js";

/**
 * A form component renamed from `from` to `to`: every layout's `when` with the
 * paths that lead with `from` renamed (`renameInRuleSource`: a formula string over the parser's
 * spans), a template layout's field and area `expression`
 * sources the same way, and the ids of the layouts that changed. The configuration itself when
 * none did. PDF bindings follow too: a generated layout's `pdf-field` `componentId` and the
 * `collectionPath` of a `pdf-repeat` or `pdf-table`, a template layout's `component` and `path`
 * sources; and so do the `{{path}}` placeholders of a `pdf-text`'s text, a `pdf-signature`'s
 * caption and a template layout's `template` fills (`renamePlaceholderPaths`), and the paths of a
 * `pdf-text`'s `expression` tree. Nor is a `when`
 * or an expression that names no such path rewritten. A formula the
 * parser rejects is left as written; `unparsed` lists those that spell the old id, for the
 * rename to report. The references are the reference index's (`renamePdfReferences`); `formIds`
 * are the form's ids, which tell a field bound by a bare data key from one bound by an id.
 */
export function renamePdfLayoutConditions(
  configuration: PdfConfiguration,
  from: string,
  to: string,
  dataPath?: ValuePathMoves,
  formIds?: ReadonlySet<string>
): { configuration: PdfConfiguration; renamed: string[]; unparsed: PdfRenameUnparsed[] } {
  return renamePdfReferences(configuration, from, to, dataPath, formIds);
}
