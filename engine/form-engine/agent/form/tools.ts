/**
 * The renderer catalogue: the twelve tools a browser agent
 * calls over a `<datum-form>`, the session hooks the registrar drives, and the per-target
 * plumbing (summary, readiness, revision watch, reset, events, provenance). Everything reaches
 * the form through the `FormAgentHost` seam, so the catalogue is pure over a `FormRuntime` and
 * never touches the DOM.
 *
 * This module assembles the catalogue. The tools live beside it by family (reads.ts, writes.ts,
 * navigation.ts, submit.ts, undo.ts, drafts.ts, download-pdf.ts), the session hooks in
 * session.ts, and what they all share (the store, the per-call reading, the bus, the writing
 * guard, provenance) in context.ts, store.ts and refusals.ts.
 *
 * The registrar (registrar.ts) owns the envelope, the shared codes, the order guards, per-target
 * serialisation and `retryable`; a tool here returns its own fields and throws `ToolRefusal` for
 * the catalogue's codes, each with the exact hint of that
 * table. Descriptions are static English, byte for byte the documented ones.
 *
 * `drafts` and `download_pdf` are consequential (a draft or a file leaves the page or cannot be
 * taken back). The tools write a journey presentation's own fields where the person sees them,
 * journal the writers before each write so an undo gives a value back to whoever wrote it, and
 * keep the page's provenance account (`provenance(by)`).
 */
import { resolveLocalizedText } from "../../core/localization/localized-text.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { AgentCatalogue } from "../tool-types.js";
import { titleNow, createFormShared } from "./context.js";
import { pdfTool } from "./download-pdf.js";
import { draftsTool } from "./drafts.js";
import type { FormAgentHost } from "./host.js";
import { navigationTools } from "./navigation.js";
import { readTools } from "./reads.js";
import { formSessionHooks } from "./session.js";
import { createStore } from "./store.js";
import { submitTool } from "./submit.js";
import { undoReplay, undoTool } from "./undo.js";
import { writeTools } from "./writes.js";

export type { Field, Page, PageRef, WordedError, LocaleOption, FieldRows, Structure, SubmitInfo } from "./describe.js";
export type { FieldColumn, Option, UnfillableKind, WhyNotWritable } from "../answers/index.js";
export type { FieldKind } from "../../registry/kinds.js";
export type { Refusal } from "./coerce.js";
export type { JournalEntry, UndoScope, Kept, KeptReason, WritersBefore } from "./journal.js";
export type { DraftsResult } from "./drafts.js";
export type { DownloadPdfToolResult } from "./download-pdf.js";
export {
  READ_BUDGET_MS,
  CHECK_BUDGET_MS,
  NAVIGATE_BUDGET_MS,
  SUBMIT_BUDGET_MS,
  ANSWERS_CAP,
  PATHS_CAP,
  VALUES_ROW_CAP,
  NAVIGATE_FIELDS_CAP,
  DEFAULT_FIELDS_LIMIT,
  DEFAULT_ANSWERS_LIMIT,
  DEFAULT_OPTIONS_LIMIT,
  DRAFTS_BUDGET_MS,
  PDF_BUDGET_MS,
  PDF_WARNINGS_CAP,
  PROVENANCE_PATHS_CAP,
  AUTOSAVE_NOTE
} from "./context.js";
export { RESTORED_IN_SESSION_WARNING } from "./session.js";

function fieldCount(root: ComponentNode): number {
  let count = 0;
  const walk = (node: ComponentNode, inRow: boolean): void => {
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        const collection = child.collection !== undefined;
        if (!inRow && !["button", "html", "image"].includes(child.type)) {
          count += 1;
        }
        walk(child, inRow || collection);
      }
    }
  };
  walk(root, false);
  return count;
}

export function createFormAgentTools(host: FormAgentHost): AgentCatalogue<FormAgentHost> {
  const shared = createFormShared(host);
  const { subscribe } = shared;
  const undo = undoReplay(shared);
  const session = formSessionHooks(shared, undo);

  // ---- the catalogue ----------------------------------------------------------------------------------------

  const catalogue: AgentCatalogue<FormAgentHost> = {
    host,
    tools: [
      ...readTools(shared),
      ...writeTools(shared),
      ...navigationTools(shared),
      submitTool(shared),
      undoTool(shared, undo),
      draftsTool(shared),
      pdfTool(shared)
    ],
    sessionHooks: session.hooks,
    summary() {
      const runtime = host.runtime();
      if (runtime === undefined) {
        return { title: "", fields: 0, pages: 0, locale: "" };
      }
      subscribe(runtime);
      const state = runtime.state();
      const root = runtime.formRoot();
      const view = runtime.journeyView();
      const steps = runtime.wizardSteps().length;
      return {
        formId: runtime.formId(),
        title: titleNow(runtime),
        fields: fieldCount(root),
        pages: view !== undefined ? view.path.length : steps,
        locale: state.locale
      };
    },
    readiness() {
      if (!host.connected()) {
        return { state: "removed" };
      }
      const build = host.buildState();
      if (build === "loading") {
        return { state: "loading" };
      }
      if (build === "failed") {
        const notice = host.notice?.();
        const runtime = host.runtime();
        const message =
          notice !== undefined
            ? resolveLocalizedText(notice.message ?? notice.title, runtime?.state().locale ?? "en")
            : undefined;
        return message !== undefined ? { state: "failed", message } : { state: "failed" };
      }
      const runtime = host.runtime();
      if (runtime === undefined) {
        return { state: "loading" };
      }
      subscribe(runtime);
      return { state: "ready" };
    },
    watch(report) {
      shared.store.report = report;
      const runtime = host.runtime();
      if (runtime !== undefined) {
        subscribe(runtime);
      }
      return () => {
        if (shared.store.report === report) {
          shared.store.report = undefined;
        }
        shared.store.unsubscribe?.();
        shared.store.unsubscribe = undefined;
        shared.store.subscribedTo = undefined;
      };
    },
    reset() {
      shared.store.unsubscribe?.();
      shared.store = createStore(shared.store);
      // A rebuild after the agent wrote: the marks are gone, so the account is no longer complete.
      if (shared.store.involved) {
        shared.store.lossy = true;
      }
      session.forget();
      const runtime = host.runtime();
      if (runtime !== undefined) {
        subscribe(runtime);
      }
    },
    emit(type, detail) {
      host.emit(type, detail);
    },
    link(next) {
      shared.link = next;
    },
    provenance(by) {
      return shared.provenanceOf(by);
    },
    access() {
      return shared.accessNow();
    }
  };
  return catalogue;
}

/** The twelve tool names in catalogue order (the session pair is the registrar's). */
export const FORM_AGENT_TOOL_NAMES = [
  "describe_form",
  "get_answers",
  "get_options",
  "check",
  "set_answers",
  "edit_rows",
  "navigate",
  "set_locale",
  "submit",
  "undo_agent_changes",
  "drafts",
  "download_pdf"
] as const;

export { GUIDANCE } from "./describe.js";
