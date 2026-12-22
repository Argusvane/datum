/**
 * A populated form filled from the form: Suggest mappings (each template field matched to a form
 * component by name or label) and Create form fields (a form field built for every template field
 * nothing fills, then filled from it), both over the layout on the page.
 */
import type { TextSources } from "../../core/localization/translations.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { BuilderController, InsertComponentsResult } from "../controller/builder-controller.js";
import { collectIds } from "../controller/controller-tree-shape.js";
import { hold } from "../held.js";
import type { BuilderTextKey, BuilderTextOptions } from "../logic/builder-texts.js";
import { builderPlural, builderText, formatListText } from "./pdf-mode-texts-en.js";
import type {
  CreateFormFieldsOptions,
  CreateFormFieldsResult,
  SuggestMappingsOptions
} from "./pdf-builder-mode-types.js";
import type { PdfDesignerModule } from "./pdf-designer-loader.js";
import { setStatus, unmappedTemplateFields, type LayoutEntry } from "./pdf-layout-entry.js";
import type { TemplateFormFieldsPlan } from "./template-mode.js";

/** What a fill reads of the mode, taken as the fill starts; the functions are read live. */
export interface TemplateFillHost {
  /** The entry of the layout on the page, if any. */
  entry: LayoutEntry | undefined;
  /** The designer's chunk, if it is in. */
  kit: PdfDesignerModule | undefined;
  /** The form's own controller (the `form` option). */
  form: () => BuilderController | undefined;
  /** The form the layouts print, as it stands now. */
  formRoot: () => ComponentNode;
  locale: () => string;
  textSources: () => TextSources;
  words: () => BuilderTextOptions;
  /** The form changed under the populated form's designer: its pickers follow. */
  refreshTemplateComponents: (entry: LayoutEntry, root: ComponentNode) => Promise<void>;
}

/** See `PdfBuilderMode.suggestMappings`. */
export function suggestMappings(host: TemplateFillHost, options: SuggestMappingsOptions = {}): number {
  const { entry, kit } = host;
  const designer = entry?.template;
  if (!entry || !designer?.inspection || !kit) {
    return 0;
  }
  const run = options.around ?? ((step: () => void): void => step());
  // The form as it stands now: a field added, or one removed, since the designer was built.
  const formRoot = host.formRoot();
  const unmapped = unmappedTemplateFields(entry, designer, formRoot);
  const edits: Array<{ componentId: string; propertyPath: string; value: unknown }> = [];
  let count = 0;
  for (const mapping of kit.suggestFieldMappings(
    unmapped,
    kit.bindableComponents(formRoot, host.locale(), host.textSources())
  )) {
    const id = designer.widgetIdFor(mapping.pdfField);
    if (!id) {
      continue;
    }
    // A checkbox's source and checked value are one guess, so one edit.
    const pair = [
      { componentId: id, propertyPath: "source", value: { ...mapping.source } },
      ...(mapping.checkedValue !== undefined
        ? [{ componentId: id, propertyPath: "checkedValue", value: mapping.checkedValue }]
        : [])
    ];
    if (options.batch) {
      edits.push(...pair);
    } else {
      run(() => entry.controller.setProperties(pair));
    }
    count += 1;
  }
  if (edits.length > 0) {
    run(() => entry.controller.setProperties(edits));
  }
  // Said, not silent: the click gave no sign it had done anything, nor which
  // form fields the PDF leaves out. Counted from the tree as the suggestions left it.
  if (entry.noteEl) {
    const coverage = designer.coverageOf(entry.controller.snapshot(), formRoot);
    const textEl = entry.noteEl.querySelector<HTMLElement>("[data-template-summary-text]");
    const dismiss = entry.noteEl.querySelector<HTMLElement>("[data-template-summary-dismiss]");
    if (textEl && dismiss) {
      textEl.textContent = kit.mappingSummary(coverage, count, host.words());
      dismiss.textContent = builderText("shell.file.dismiss", undefined, host.words());
      entry.noteEl.hidden = false;
    }
  }
  return count;
}

/** See `PdfBuilderMode.createFormFields`. */
export async function createFormFields(
  host: TemplateFillHost,
  options: CreateFormFieldsOptions = {}
): Promise<CreateFormFieldsResult> {
  const form = host.form();
  const { entry, kit } = host;
  const text = (key: BuilderTextKey, params?: Record<string, string | number>): string =>
    builderText(key, params, host.words());
  const designer = entry?.template;
  const run = options.around ?? ((step: () => void): void => step());
  const refuse = (
    error: string,
    errorCode: NonNullable<CreateFormFieldsResult["errorCode"]>
  ): CreateFormFieldsResult => {
    if (entry) {
      setStatus(entry, error, "error");
    }
    return { added: [], mapped: 0, matched: 0, skipped: [], error, errorCode };
  };
  if (!form || !entry || !designer?.inspection || !kit) {
    return {
      added: [],
      mapped: 0,
      matched: 0,
      skipped: [],
      error: text("pdf.fill.noForm"),
      errorCode: "no-form"
    };
  }
  // A PDF with no fields at all has nothing to build from (the bar hides the button then): not "every field is filled already".
  if (designer.inspection.fields.length === 0) {
    setStatus(entry, kit.noFillableFieldsText(host.words()));
    return { added: [], mapped: 0, matched: 0, skipped: [] };
  }
  const editing = form.selectedComponentId();
  if (editing !== undefined && form.hasPendingChanges(editing)) {
    return refuse(text("pdf.fill.formUnsaved", { id: editing }), "form-unsaved");
  }
  // This layout's own unsaved edits too: a source chosen and not saved is the author's
  // answer for that field, which the fill must neither overwrite nor build a field beside.
  if (entry.controller.hasPendingChanges()) {
    const open = entry.controller.selectedComponentId();
    return refuse(
      open !== undefined && entry.controller.hasPendingChanges(open)
        ? text("pdf.fill.layoutUnsavedNamed", { id: open })
        : text("pdf.fill.layoutUnsaved"),
      "layout-unsaved"
    );
  }
  // A field filled from a component the form no longer has (an undo on the Form tab, say)
  // prints nothing: it is built for again like a field nothing fills.
  const unmapped = unmappedTemplateFields(entry, designer, form.snapshot());
  // The layout the fields are made for: its designer disposed or rebuilt across the waits below gets no mappings.
  const ticket = hold(() => entry.token);
  let plan: TemplateFormFieldsPlan | undefined;
  // Set in the callback below, which the narrowing from this assignment cannot see.
  let held = false as boolean;
  const inserted = await new Promise<InsertComponentsResult>((resolve) => {
    // Set in the callback below, which the narrowing from this assignment cannot see.
    let ran = false as boolean;
    run(() => {
      ran = form.requestInsertComponents(
        () => {
          const root = form.snapshot();
          plan = kit.planTemplateFormFields(
            unmapped,
            root,
            kit.bindableComponents(root, host.locale(), host.textSources()),
            {
              // What a journey's page-only fields hold: no field built takes it.
              takenIds: form.claimedIds(),
              hasType: (type) => form.hasComponentType(type),
              template: (type) => form.componentTemplate(type)
            },
            host.words()
          );
          return plan.entries;
        },
        // The author stays on the layout, watching its fields fill; the Form tab's selection stays put.
        { select: "none", onResult: resolve }
      );
    });
    if (!ran) {
      // Held for a prompt the Form tab would show: let it go, so nothing lands unmapped later.
      held = true;
      form.answerUnsavedChangesPrompt("stay");
      resolve({ ok: false, ids: [], error: text("pdf.fill.holding") });
    }
  });
  if (!inserted.ok || !plan) {
    return refuse(
      text("pdf.fill.refused", { reason: inserted.error ?? text("pdf.fill.refusedDefault") }),
      held ? "holding" : "refused"
    );
  }
  // The pickers a widget is filled from list the fields just added before any names one.
  if (ticket()) {
    await host.refreshTemplateComponents(entry, form.snapshot());
  }
  if (!ticket()) {
    // The layout's designer went meanwhile (the mode removed, the layout replaced): the fields
    // are in the form, and nothing on this layout is filled from them.
    return { added: inserted.ids, mapped: 0, matched: 0, skipped: plan.skipped };
  }
  const current = entry.template ?? designer;
  const tree = entry.controller.snapshot();
  const edits: Array<{ componentId: string; propertyPath: string; value: unknown }> = [];
  const treeIds = new Set(collectIds(tree));
  let filled = 0;
  for (const mapping of plan.mappings) {
    const id = current.widgetIdFor(mapping.pdfField);
    if (!id || !treeIds.has(id)) {
      continue;
    }
    edits.push({ componentId: id, propertyPath: "source", value: { ...mapping.source } });
    if (mapping.checkedValue !== undefined) {
      edits.push({ componentId: id, propertyPath: "checkedValue", value: mapping.checkedValue });
    }
    filled += 1;
  }
  run(() => entry.controller.setProperties(edits));
  const result: CreateFormFieldsResult = {
    added: inserted.ids,
    mapped: filled,
    matched: plan.matched,
    skipped: plan.skipped
  };
  setStatus(entry, createFieldsSummary(result, kit.pdfFieldOwnName, host.words()));
  return result;
}

/** The status line after "Create form fields": what was added and filled, and which fields were left out. */
function createFieldsSummary(
  result: CreateFormFieldsResult,
  ownName: (name: string) => string,
  words: BuilderTextOptions
): string {
  const names = result.skipped.map((entry) => ownName(entry.pdfField));
  // Signature, button and read-only fields, mostly; each one's reason is in the result. Three are named, the rest counted.
  const list = formatListText(
    names.length > 3 ? [...names.slice(0, 3), builderText("pdf.fill.more", { count: names.length - 3 }, words)] : names,
    { ...words, type: "conjunction" }
  );
  if (result.added.length === 0 && result.mapped === 0) {
    return names.length > 0
      ? builderText("pdf.fill.nothingLeft", { list }, words)
      : builderText("pdf.fill.nothingAll", undefined, words);
  }
  return builderText(
    "pdf.fill.done",
    {
      added: builderPlural("pdf.fill.formFields", result.added.length, undefined, words),
      filled: builderPlural("pdf.fill.pdfFields", result.mapped, undefined, words),
      had: result.matched > 0 ? builderText("pdf.fill.had", { count: result.matched }, words) : "",
      left: names.length > 0 ? builderText("pdf.fill.left", { list }, words) : ""
    },
    words
  );
}
