/**
 * One layout's editing state in the PDF mode — its controller, the designer over it, what it was
 * built over — and a populated form's canvas surface: the status line, the stale-map line, the
 * Suggest mappings note and the page viewer, kept in step with the tree.
 */
import type { PdfLayoutDocument, PdfTemplateSource } from "../../core/schema/pdf-layout.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { escapeHtml } from "../../render/core/escape-html.js";
import type { PdfTemplateFieldInfo, PdfTemplateInfo } from "../../render/pdf/pdf-abi.js";
import type { PdfPageRasterizer } from "../../render/pdf/pdf-pages.js";
import type { BuilderController, BuilderControllerOptions } from "../controller/builder-controller.js";
import { collectIds } from "../controller/controller-tree-shape.js";
import type { BuilderTextOptions } from "../logic/builder-texts.js";
import { builderPlural, builderText } from "./pdf-mode-texts-en.js";
import type { PdfDesigner } from "./pdf-designer.js";
import type { PdfDesignerModule } from "./pdf-designer-loader.js";
import type { PdfTemplateDesigner } from "./pdf-template-designer.js";
import { templateProvenance } from "./pdf-template-source.js";
import type { TemplatePageViewer } from "./template-pages.js";

/** One layout's editing state: its controller, the designer over it, and what it was built over. */
export interface LayoutEntry {
  id: string;
  controller: BuilderController;
  kind?: PdfLayoutDocument["kind"] | undefined;
  designer?: PdfDesigner | undefined;
  template?: PdfTemplateDesigner | undefined;
  /** What the designer was built over; a change to any of it rebuilds or refreshes. */
  built?: { rootJson: string; valuesJson: string; template?: PdfTemplateSource | undefined } | undefined;
  token: number;
  /** Builds of its designer under way (`whenOpenReady` waits for them rather than starting another). */
  builds: number;
  /** The last build of its designer, or the last read of its PDF, failed; cleared when the next one starts. */
  failed?: boolean | undefined;
  /** The layout as last reported to the host, so a repaint that changed nothing (a draft keystroke) is not reported again. */
  reportedJson?: string | undefined;
  /** A populated form's canvas surface: a status line over the page viewer. */
  surface?: HTMLElement | undefined;
  statusEl?: HTMLElement | undefined;
  /** The builder's words the controller was last given, so other ones word it again; absent: to be given. */
  words?: BuilderTextOptions | undefined;
  /** The line under the status naming the widgets whose value map holds entries that match nothing; hidden when none. */
  staleEl?: HTMLElement | undefined;
  /** The note Suggest mappings leaves (what is mapped, placed and matched), with its Dismiss; hidden until a suggestion ran. */
  noteEl?: HTMLElement | undefined;
  viewer?: TemplatePageViewer | undefined;
  /** What the root's inspector notes about the layout's condition: the controller's `notes` hook, one per entry. */
  notes: NonNullable<BuilderControllerOptions["notes"]>;
  unsubscribe: () => void;
}

/** The layout as the tree stands, as the baseline the next change is measured against. */
export function refreshReported(entry: LayoutEntry): void {
  const designer = entry.designer ?? entry.template;
  entry.reportedJson = designer ? JSON.stringify(designer.layoutFrom(entry.controller.snapshot())) : undefined;
}

/** A message on a populated form's status line. */
export function setStatus(entry: LayoutEntry, text: string, tone: "info" | "error" = "info"): void {
  if (entry.statusEl) {
    entry.statusEl.textContent = text;
    entry.statusEl.dataset.tone = tone;
  }
}

/** The template's fields nothing fills on this layout: unmapped, or filled from a component `formRoot` does not hold. */
export function unmappedTemplateFields(
  entry: LayoutEntry,
  designer: PdfTemplateDesigner,
  formRoot: ComponentNode
): PdfTemplateFieldInfo[] {
  const tree = entry.controller.snapshot();
  const mapped = designer.mappedFieldsOf(tree);
  const unresolved = designer.unresolvedFieldsOf(tree, new Set(collectIds(formRoot)));
  return (designer.inspection?.fields ?? []).filter((field) => !mapped.has(field.name) || unresolved.has(field.name));
}

/** What a populated form's status line says once its PDF is read: pages, fields, and what the author should know of it. */
export function inspectionSummary(info: PdfTemplateInfo, source: PdfTemplateSource, words: BuilderTextOptions): string {
  const pages = builderPlural("pdf.summary.pages", info.pageCount, undefined, words);
  // A field the kernel could not put on a page has no box on the viewer: say so rather than leave the author looking for it.
  const unplaced = info.fields.filter((field) => field.page === undefined).length;
  return (
    builderText("pdf.summary.lead", { name: source.name, provenance: templateProvenance(source, words) }, words) +
    (info.fields.length === 0
      ? builderText("pdf.summary.noFields", { pages }, words)
      : builderPlural("pdf.summary.fields", info.fields.length, { pages }, words)) +
    (unplaced > 0 ? builderPlural("pdf.summary.unplaced", unplaced, undefined, words) : "") +
    (info.hasXfa ? builderText("pdf.summary.xfa", undefined, words) : "") +
    (info.encrypted ? builderText("pdf.summary.encrypted", undefined, words) : "") +
    // Scripts are kept through a fill and run only in a viewer: the author is told, not stopped.
    (info.warnings?.some((warning) => warning.code.startsWith("template.javascript"))
      ? builderText("pdf.summary.scripts", undefined, words)
      : "") +
    (info.pdfa
      ? builderText("pdf.summary.pdfa", { level: info.pdfa }, words)
      : builderText("pdf.summary.notPdfa", undefined, words))
  );
}

/** What {@link ensureTemplateSurface} reads of the mode. */
export interface TemplateSurfaceDeps {
  /** The page pictures for the viewer: the executor's rasterizer, once it is in. */
  pages: () => Promise<PdfPageRasterizer | undefined>;
  /** The builder's words. */
  text: () => BuilderTextOptions;
  /** The bar's Suggest mappings: focus goes back to it when its note is dismissed. */
  suggestButton: HTMLElement;
}

/** The surface a populated form shows on the canvas: a status line over the page viewer, built once per layout. */
export function ensureTemplateSurface(entry: LayoutEntry, kit: PdfDesignerModule, deps: TemplateSurfaceDeps): void {
  if (entry.surface && entry.viewer) {
    return;
  }
  const surface = document.createElement("div");
  surface.className = "dpd-template-surface";
  surface.setAttribute("data-template-surface", "");
  const status = document.createElement("p");
  status.className = "dpd-template-status";
  status.setAttribute("data-template-status", "");
  const controller = entry.controller;
  const viewer = kit.createTemplatePageViewer({
    rasterizer: deps.pages,
    escape: escapeHtml,
    text: deps.text,
    // A box on a page is a node in the tree: picking it selects the node, through the
    // inspector's unsaved-edits guard like a click on the canvas.
    onSelect: (id) => {
      controller.requestSelect(id);
    },
    onFieldClick: (name) => {
      const id = entry.template?.widgetIdFor(name);
      if (id) {
        controller.requestSelect(id);
      }
    },
    // A rectangle drawn on empty paper is a new area: one undo entry, page and rectangle included.
    onAreaCreate: ({ page, rect }) => {
      controller.requestAdd(kit.PDF_AREA_COMPONENT_TYPE, controller.rootId(), kit.PDF_TEMPLATE_AREAS_SLOT, {
        configuration: { page, rect }
      });
    },
    // Moved, resized or nudged: while the area's own draft is open the rectangle joins it
    // (landed by Save, with the rest), otherwise it lands at once as one undo entry.
    onAreaChange: (id, rect) => {
      if (controller.selectedComponentId() === id && controller.hasPendingChanges(id)) {
        controller.setDraftProperty(id, "rect", rect);
      } else {
        controller.setProperty(id, "rect", rect);
      }
    },
    onAreaRemove: (id) => {
      controller.remove(id);
    }
  });
  // Beside the status, not in it: the status is replaced by each message (a fill's summary, a
  // rename's warning), and a stale map is a standing condition of the layout, said until mended.
  const stale = document.createElement("p");
  stale.className = "dpd-template-status";
  stale.setAttribute("data-template-stale", "");
  stale.dataset.tone = "warn";
  stale.hidden = true;
  // What Suggest mappings found: a standing note the author reads and dismisses, in a live
  // region so a screen reader hears it arrive. The status line is replaced by every message, so it is no place for it.
  const note = document.createElement("div");
  note.className = "dpd-template-note note";
  note.setAttribute("data-template-summary", "");
  note.setAttribute("role", "status");
  note.hidden = true;
  const noteText = document.createElement("span");
  noteText.setAttribute("data-template-summary-text", "");
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "btn small";
  dismiss.setAttribute("data-template-summary-dismiss", "");
  dismiss.addEventListener("click", () => {
    note.hidden = true;
    noteText.textContent = "";
    // The note came of the bar's Suggest mappings: focus goes back to it rather than to nowhere.
    if (!deps.suggestButton.hidden) {
      deps.suggestButton.focus();
    }
  });
  note.append(noteText, dismiss);
  surface.append(status, stale, note, viewer.element);
  entry.surface = surface;
  entry.statusEl = status;
  entry.staleEl = stale;
  entry.noteEl = note;
  entry.viewer = viewer;
}

/** The page viewer over the tree as it stands (drafts laid over): the areas, and which fields are filled. */
export function syncTemplateViewer(entry: LayoutEntry, formIds: () => Set<string>): void {
  const designer = entry.template;
  const viewer = entry.viewer;
  if (!designer || !viewer || entry.kind !== "template") {
    return;
  }
  const root = entry.controller.previewSnapshot();
  const selected = entry.controller.selectedComponentId();
  const areas = designer.areasOf(root);
  viewer.setAreas(areas, selected !== undefined && areas.some((area) => area.id === selected) ? selected : undefined);
  // A field whose component the form lost is not filled: drawn as a warning, not as mapped.
  const unresolved = designer.missingSourcesOf(root, formIds());
  const mapped = designer.mappedFieldsOf(root);
  for (const name of unresolved.keys()) {
    mapped.delete(name);
  }
  viewer.setMapped(mapped, selected !== undefined ? designer.fieldNameOf(selected) : undefined, unresolved);
  // Value-map entries the form or the PDF has left behind: named for the whole layout, so
  // an author finds them without opening each widget. Advisory; the Values section has the button.
  if (entry.staleEl) {
    const said = designer.staleSummary(root);
    // Most edits leave the summary as it was: leave the DOM alone then.
    if (entry.staleEl.textContent !== (said ?? "")) {
      entry.staleEl.textContent = said ?? "";
    }
    if (entry.staleEl.hidden !== (said === undefined)) {
      entry.staleEl.hidden = said === undefined;
    }
  }
}
