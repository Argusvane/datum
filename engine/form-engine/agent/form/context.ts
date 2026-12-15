/**
 * What every renderer tool shares: the budgets and the schema fragments, the per-call reading
 * of the form ({@link Reading}), the helpers that read it, and {@link FormToolsShared}, the
 * catalogue's plumbing over its one store: the bus subscription (revision reports, the
 * last-writer map, the answer memo's invalidation), the writing guard, what a write does after
 * it lands (paint, reveal, announce, scroll), the access state, the actions the catalogue
 * emits itself and the provenance account. The tool modules take the shared object and never
 * hold per-target state of their own.
 */
import { FormEventType } from "../../core/events/event-types.js";
import type { AgentProvenance } from "../../core/events/hooks.js";
import type { FormTextResolver } from "../../core/localization/form-texts.js";
import { addressOf, resolveText } from "../../core/localization/translations.js";
import { readAgentToolsSetting } from "../../core/schema/agent-tools-setting.js";
import type { FormState } from "../../core/state/form-state.js";
import { stringifyComponentPath } from "../../core/tree/component-path.js";
import type { RenderComponentModel } from "../../render/core/component-model.js";
import type { FormRuntime } from "../../runtime/browser/form-runtime.js";
import { kindOf } from "../answers/index.js";
import {
  ToolRefusal,
  type AgentAccessState,
  type AgentActionPartial,
  type CatalogueLink,
  type ToolContext,
  type ToolData
} from "../tool-types.js";
import {
  ERRORS_CAP,
  currentPageIds,
  ensureMemo,
  fieldModels,
  isBlocking,
  onCurrentPage,
  pageContext,
  textResolver,
  type FieldContext,
  type PageContext,
  type PageRef,
  type RenderMemo,
  type WordedError
} from "./describe.js";
import type { FormAgentDrafts, FormAgentHost, FormAgentPdf } from "./host.js";
import { storedValues } from "./journal.js";
import { wordErrors, type MessageContext } from "./messages.js";
import { checkSignal } from "./refusals.js";
import { type Store, createStore } from "./store.js";

// ---- budgets  -------------------------------------------------------------------------

export const READ_BUDGET_MS = 5_000;
export const CHECK_BUDGET_MS = 20_000;
export const NAVIGATE_BUDGET_MS = 20_000;
export const SUBMIT_BUDGET_MS = 30_000;
export const ANSWERS_CAP = 200;
export const PATHS_CAP = 200;
export const VALUES_ROW_CAP = 100;
export const NAVIGATE_FIELDS_CAP = 50;
export const DEFAULT_FIELDS_LIMIT = 100;
export const DEFAULT_ANSWERS_LIMIT = 200;
export const DEFAULT_OPTIONS_LIMIT = 50;
export const DRAFTS_BUDGET_MS = 15_000;
export const PDF_BUDGET_MS = 60_000;
export const PDF_WARNINGS_CAP = 20;
export const PROVENANCE_PATHS_CAP = 2_000;

/** The one-time note on the first write result per target when the draft autosaves to the site. */
export const AUTOSAVE_NOTE = "This form saves the answers as a draft on the site as they change.";

/** The events that move the renderer revision, with the paths each one names. */
const REVISION_EVENTS: ReadonlySet<string> = new Set([
  FormEventType.COMPONENT_CHANGED,
  FormEventType.COLLECTION_CHANGED,
  FormEventType.NAVIGATION_COMPLETED,
  FormEventType.PAGE_CHANGED,
  FormEventType.LOCALE_CHANGED,
  FormEventType.ERRORS_CHANGED,
  FormEventType.DRAFT_LOADED,
  FormEventType.SUBMISSION_COMPLETED,
  FormEventType.SUBMISSION_FAILED,
  FormEventType.FORM_INITIALIZED
]);

export const HANDLE_PROPERTY = {
  form: {
    type: "string",
    description:
      "Which form, when the page has more than one: a handle from describe_form. Leave it out when there is one form."
  }
} as const;

export const EXPECTED_REVISION = {
  type: "integer",
  minimum: 1,
  description:
    "Optional. The revision from your last result; the call is refused with code 'stale' if the person or the page changed the form since, so you can re-read before writing."
} as const;

export const EXPECTED_REVISION_SHORT = {
  type: "integer",
  minimum: 1,
  description: "Optional. The revision from your last result; refused with code 'stale' if the form changed since."
} as const;

export const SERVER_NOTE = "These are the form's own checks; a server may run more when you submit.";
export const ELSEWHERE_NOTE =
  "Some fields are on other pages or steps; they were written in place and their page checks run when you navigate there.";

export type Input = Record<string, unknown>;
export type Ctx = ToolContext<FormAgentHost>;

export function nonEmpty(value: unknown): boolean {
  return (
    value !== undefined &&
    value !== null &&
    value !== "" &&
    !(Array.isArray(value) && value.length === 0) &&
    !(typeof value === "number" && Number.isNaN(value))
  );
}

// ---- per-call reading -------------------------------------------------------------------------

export interface Reading {
  runtime: FormRuntime;
  memo: RenderMemo;
  state: FormState;
  locale: string;
  pages: PageContext;
  texts: FormTextResolver;
  fields: FieldContext;
}

export function scopeModels(reading: Reading, scope: "page" | "visible" | "all"): RenderComponentModel[] {
  const all = fieldModels(reading.memo);
  if (scope === "all") {
    return all;
  }
  if (scope === "visible") {
    return all.filter((model) => model.visible);
  }
  const ids = currentPageIds(reading.memo, reading.pages);
  return all.filter((model) => model.visible && (ids === undefined || ids.has(model.id)));
}

export function defaultScope(pages: PageContext): "page" | "visible" {
  return pages.structure === "single" ? "visible" : "page";
}

export function wordedShown(reading: Reading): { errors: WordedError[]; more: number } {
  const shown = reading.runtime.errors().filter(isBlocking);
  const worded = wordErrors(shown.slice(0, ERRORS_CAP), reading.memo, reading.fields.messages, reading.pages);
  return { errors: worded, more: Math.max(0, shown.length - ERRORS_CAP) };
}

export function missingRequired(reading: Reading): Array<{ path: string; id: string; label: string; page?: string }> {
  // The stored values, not formValues(): a presentation's own fields keep their answers under
  // `@` keys that formValues() strips, and they are first-class fields here.
  const values = storedValues(reading.runtime);
  const out: Array<{ path: string; id: string; label: string; page?: string }> = [];
  for (const model of fieldModels(reading.memo)) {
    const kind = kindOf(model, reading.memo.kinds);
    if (!model.visible || !model.accessibility.required || kind === "group" || kind === "collection") {
      continue;
    }
    const value = Object.prototype.hasOwnProperty.call(values, model.valuePath) ? values[model.valuePath] : undefined;
    if (nonEmpty(value)) {
      continue;
    }
    const entry: { path: string; id: string; label: string; page?: string } = {
      path: model.valuePath,
      id: model.id,
      label: model.label
    };
    const page = reading.pages.pageOf(model.id);
    if (page !== undefined) {
      entry.page = page;
    }
    out.push(entry);
  }
  return out;
}

export function pageRefOf(pages: PageContext): PageRef | undefined {
  return pages.current;
}

/** The ids written sorted into the current page and elsewhere. */
export function elsewhereOf(
  reading: Reading,
  entries: Array<{ path: string; id: string }>
): Array<{ path: string; id: string; page?: string; step?: string }> {
  const out: Array<{ path: string; id: string; page?: string; step?: string }> = [];
  for (const entry of entries) {
    if (onCurrentPage(reading.memo, reading.pages, entry.id)) {
      continue;
    }
    const where = reading.pages.pageOf(entry.id);
    const item: { path: string; id: string; page?: string; step?: string } = { path: entry.path, id: entry.id };
    if (where !== undefined) {
      if (reading.pages.structure === "steps") {
        item.step = where;
      } else {
        item.page = where;
      }
    }
    out.push(item);
  }
  return out;
}

/**
 * The rows a collection may hold now: its own bounds as the runtime resolved them, the most
 * never above the runtime's row cap (`FormRuntime.rowsCap`, the host's number or 500), which is
 * what the runtime itself refuses an added row at.
 */
export function rowsCapOf(reading: Reading, model: RenderComponentModel): { min: number; max: number } {
  const bounds = reading.fields.bounds[model.id];
  const cap = reading.runtime.rowsCap();
  const own = bounds?.maxRows;
  return { min: bounds?.minRows ?? 0, max: own !== undefined && own < cap ? own : cap };
}

/** A collection's own most rows (a data grid's, as resolved), `null` where it names none: what a refusal below the least reports. */
export function ownMaxOf(reading: Reading, model: RenderComponentModel): number | null {
  return reading.fields.bounds[model.id]?.maxRows ?? null;
}

/** The form's title as the listing gives it (the root's label in the form's locale, else the definition's id). */
export function titleNow(runtime: FormRuntime): string {
  const configuration = runtime.formRoot().configuration as { label?: unknown } | undefined;
  const label =
    typeof configuration?.label === "string"
      ? resolveText(configuration.label, addressOf.form("label"), runtime.state().locale, {
          translations: runtime.translations(),
          catalog: runtime.translationCatalog()
        })
      : undefined;
  return label !== undefined && label !== "" ? label : runtime.definition().id;
}

// ---- the shared plumbing ------------------------------------------------------------------------

/**
 * The catalogue's plumbing, one per `createFormAgentTools` call. `store` is replaced by
 * `reset()`, so a tool reads it through here every time, never from a copy held across an await.
 */
export interface FormToolsShared {
  store: Store;
  readonly host: FormAgentHost;
  /** The registrar's link, once `link()` gave it. */
  link: CatalogueLink | undefined;
  /** Empties the journal while its seqs and calls keep counting. */
  resetJournal(): void;
  /** A saved draft replaced the answers, whoever restored it. */
  restored(): void;
  /** Follows the runtime's bus, once per runtime. */
  subscribe(runtime: FormRuntime): void;
  /** The runtime, subscribed; refuses `form-not-ready { state: "removed" }` when the form left the page. */
  liveRuntime(): FormRuntime;
  messageContext(runtime: FormRuntime, locale: string): MessageContext;
  read(ctx: Ctx, budgetMs?: number): Promise<Reading>;
  announce(text: string): void;
  painted(): Promise<void>;
  afterWrite(ctx: Ctx, reading: Reading, touchedIds: readonly string[], text: string): Promise<string[]>;
  draftsSeam(): FormAgentDrafts | undefined;
  pdfSeam(): FormAgentPdf | undefined;
  noteAutosave(result: ToolData): void;
  writing<T>(work: () => T): T;
  dryRun(ctx: Ctx, reading: Reading, ids: ReadonlySet<string>, paths: ReadonlySet<string>): Promise<WordedError[]>;
  accessNow(): AgentAccessState;
  emitAction(partial: AgentActionPartial, known?: { revision?: number; sessionId?: string | undefined }): void;
  provenanceOf(by: "agent" | "page"): AgentProvenance;
}

export function createFormShared(host: FormAgentHost): FormToolsShared {
  let store = createStore();

  // ---- the bus: revision reports, the last-writer map, the answer memo's invalidation ----------

  /**
   * Empties the journal while its seqs and calls keep counting: a restore and an accepted submit
   * both start a new record, and the session boundaries fixed at begin (the registrar's and the
   * store's own) must stay below every later entry, or a write after the reset would fall
   * outside the session's Undo all.
   */
  const resetJournal = (): void => {
    store.journal = { entries: [], nextSeq: store.journal.nextSeq, nextCall: store.journal.nextCall };
  };

  /**
   * A saved draft replaced the answers, whoever restored it: the
   * journal's entries and the last-writer map no longer describe what is on screen, so both are
   * emptied (`undo_agent_changes` then answers `draft-restored`), and a page the agent had
   * written on can no longer trace those writes (`lossy`). The journal keeps counting its
   * seqs and calls, so the registrar's session boundary stays below every later entry; an open
   * session's own boundary moves to here, so its Undo all reaches only what came after.
   */
  const restored = (): void => {
    resetJournal();
    store.lastWriter.clear();
    store.reshapedAt.clear();
    store.restoredAt = Date.now();
    store.restoreSuperseded = false;
    if (store.involved) {
      store.lossy = true;
    }
    if (store.session !== undefined) {
      store.session.boundary = store.journal.nextSeq;
      store.session.restored = true;
    }
  };

  const subscribe = (runtime: FormRuntime): void => {
    if (store.subscribedTo === runtime) {
      return;
    }
    store.unsubscribe?.();
    store.subscribedTo = runtime;
    store.unsubscribe = runtime.events().subscribe("*", (event) => {
      if (store.submitEvents !== undefined) {
        store.submitEvents.push(event);
      }
      if (event.type === FormEventType.LOCALE_CHANGED || event.type === FormEventType.DATA_SOURCE_RESOLVE_FAILED) {
        store.memo.answerMemo.clear();
        store.memo.memo = undefined;
      }
      if (!REVISION_EVENTS.has(event.type)) {
        return;
      }
      // The agent's own submit is attributed to it through its submission events alone: the
      // `writing` flag is never held across the await, so a keystroke the person's form commits
      // while the submission is out (flushPendingChanges, a beforeSubmit hook) stays theirs.
      const ownSubmission =
        store.submitEvents !== undefined &&
        (event.type === FormEventType.SUBMISSION_COMPLETED || event.type === FormEventType.SUBMISSION_FAILED);
      const by: "agent" | "other" = store.writing || ownSubmission ? "agent" : "other";
      const paths: string[] = [];
      if (event.type === FormEventType.COMPONENT_CHANGED && event.path !== undefined) {
        const path = stringifyComponentPath(event.path);
        if (path !== "") {
          paths.push(path);
          store.lastWriter.set(path, by);
          if (by === "other" && path.startsWith("@")) {
            // The worked-out copy of the agent's input is the agent's only while every input is
            // (the one exception to the per-path marks). The person rewriting an own field recomputes
            // the target in the presentation overlay with no change event of its own, so the
            // target's mark is lifted here, from the own key the event names.
            const index = runtime.presentationIndex();
            const id = index?.idOfKey(path);
            if (index !== undefined && id !== undefined) {
              for (const mapping of index.workedOut) {
                if (mapping.sourceIds.includes(id) && store.lastWriter.get(mapping.targetPath) === "agent") {
                  store.lastWriter.set(mapping.targetPath, "other");
                }
              }
            }
          }
        }
      } else if (event.type === FormEventType.COLLECTION_CHANGED) {
        const data = event.data as { collectionPath?: unknown; action?: unknown } | undefined;
        if (typeof data?.collectionPath === "string") {
          const collection = data.collectionPath;
          paths.push(collection);
          store.collections.add(collection);
          store.lastWriter.set(collection, by);
          // The cells' marks drive `person-data` and the undo replay, so a reshape never
          // drops them. The person removing, moving or replacing rows makes the table theirs: the
          // agent's marks go (one left on a cell now empty would make a stale index look like the
          // agent's row) and every non-empty cell is marked `other`. The agent's own remove /
          // reorder leave the marks to the caller, which remaps them by index (edit_rows, the
          // replay); its whole-table replace starts the marks afresh and set_answers marks the
          // cells it filled right after.
          if (data.action !== "add") {
            if (by === "other" || data.action === "replace") {
              const prefix = `${collection}[`;
              for (const path of [...store.lastWriter.keys()]) {
                if (path.startsWith(prefix)) {
                  store.lastWriter.delete(path);
                }
              }
            }
            if (by === "other") {
              // The indexes the journal holds for this table are stale from here on (the replay's
              // `rows-added` guard reads the seq).
              store.reshapedAt.set(collection, store.journal.nextSeq);
              runtime.rows(collection).forEach((row, index) => {
                for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
                  if (nonEmpty(value)) {
                    store.lastWriter.set(`${collection}[${index}].${key}`, "other");
                  }
                }
              });
            }
          }
        }
      }
      if (
        by === "agent" &&
        paths.length > 0 &&
        (event.type === FormEventType.COMPONENT_CHANGED || event.type === FormEventType.COLLECTION_CHANGED)
      ) {
        // An agent write changed an answer; sticky.
        store.involved = true;
        store.lastWriteAt = Date.now();
        store.restoreSuperseded = true;
      }
      if (event.type === FormEventType.DRAFT_LOADED) {
        restored();
      }
      if (event.type === FormEventType.SUBMISSION_COMPLETED) {
        store.submittedClean = true;
        store.submittedAt = Date.now();
        store.restoreSuperseded = true;
        resetJournal();
        store.reshapedAt.clear();
      } else if (
        event.type === FormEventType.COMPONENT_CHANGED ||
        event.type === FormEventType.COLLECTION_CHANGED ||
        event.type === FormEventType.DRAFT_LOADED
      ) {
        // Only an answer-bearing event lifts `already-submitted`: a locale switch, a page move or a
        // check (ERRORS_CHANGED) leaves the submitted answers as they were.
        store.submittedClean = false;
      }
      store.report?.({ paths, by });
    });
  };

  const liveRuntime = (): FormRuntime => {
    const runtime = host.runtime();
    if (runtime === undefined || !host.connected()) {
      throw new ToolRefusal("form-not-ready", "The form has left the page.", "The form is gone; stop.", {
        state: "removed"
      });
    }
    subscribe(runtime);
    return runtime;
  };

  // ---- per-call reading -------------------------------------------------------------------------

  const messageContext = (runtime: FormRuntime, locale: string): MessageContext => ({
    locale,
    messages: host.messages?.(),
    texts: host.texts?.(),
    translationCatalog: runtime.translationCatalog(),
    translations: runtime.translations(),
    pack: host.languagePack?.()
  });

  const read = async (ctx: Ctx, budgetMs = READ_BUDGET_MS): Promise<Reading> => {
    const runtime = liveRuntime();
    ctx.state.set("renderer", store);
    const memo = await ensureMemo(store.memo, host, runtime, ctx.revision(), budgetMs);
    checkSignal(ctx);
    const state = runtime.state();
    const locale = state.locale;
    const pages = pageContext(runtime, memo, state, locale);
    const texts = textResolver(host, runtime, locale);
    const rowsCache = new Map<string, Record<string, unknown>[]>();
    const fields: FieldContext = {
      runtime,
      memo,
      pages,
      locale,
      texts,
      messages: messageContext(runtime, locale),
      lastWriter: store.lastWriter,
      rowsOf: (collection) => {
        let rows = rowsCache.get(collection);
        if (rows === undefined) {
          rows = runtime.rows(collection);
          rowsCache.set(collection, rows);
        }
        return rows;
      },
      bounds: runtime.dataGridRowBounds(),
      ...(host.capabilitiesOf !== undefined ? { capabilitiesOf: (type: string) => host.capabilitiesOf?.(type) } : {})
    };
    return { runtime, memo, state, locale, pages, texts, fields };
  };

  const announce = (text: string): void => {
    try {
      host.announce(text);
    } catch (error) {
      console.error("[datum-agent] announce", error);
    }
  };

  /**
   * Waits for the paint after the latest change; a paint that fails (RE's `painted()` chains on
   * `rebuilding`, so one failed rebuild rejects every later paint promise) is logged and never
   * changes the result of a write that has already landed.
   */
  const painted = async (): Promise<void> => {
    try {
      await host.painted();
    } catch (error) {
      console.error("[datum-agent] painted", error);
    }
  };

  /** After a successful write: paint, reveal on the current page only, announce, scroll. */
  const afterWrite = async (
    ctx: Ctx,
    reading: Reading,
    touchedIds: readonly string[],
    text: string
  ): Promise<string[]> => {
    await painted();
    const onPage = touchedIds.filter((id) => onCurrentPage(reading.memo, reading.pages, id));
    // The host's reveal and scroll are presentation: a failure there is logged, the write stands.
    try {
      if (onPage.length > 0) {
        host.reveal(onPage);
      }
    } catch (error) {
      console.error("[datum-agent] reveal", error);
    }
    announce(text);
    const first = onPage[0];
    if (first !== undefined && ctx.session === undefined && host.focusedValuePath() === undefined) {
      try {
        host.scrollTo?.(first);
      } catch (error) {
        console.error("[datum-agent] scrollTo", error);
      }
    }
    return onPage;
  };

  /** The form's draft seam when the page keeps drafts (`drafts` feature on and a draft key set), else `undefined`. */
  const draftsSeam = () => (host.allows("drafts") ? host.drafts?.() : undefined);

  /** The form's PDF seam when the page makes PDFs of it (`pdf` feature on and PDF support set), else `undefined`. */
  const pdfSeam = () => (host.allows("pdf") ? host.pdf?.() : undefined);

  /**
   * The autosave disclosure: the first `set_answers`, `edit_rows` or
   * `undo_agent_changes` result on a target whose draft is kept on the site (a `server` or `page`
   * store) says the answers are saved there as they change, once per target.
   */
  const noteAutosave = (result: ToolData): void => {
    if (store.autosaveNoted) {
      return;
    }
    const drafts = draftsSeam();
    if (drafts === undefined || drafts.store === "browser") {
      return;
    }
    store.autosaveNoted = true;
    result.note = [...(Array.isArray(result.note) ? (result.note as string[]) : []), AUTOSAVE_NOTE];
  };

  const writing = <T>(work: () => T): T => {
    store.writing = true;
    try {
      return work();
    } finally {
      store.writing = false;
    }
  };

  /** A dry run over the written paths: one `checkValues`, its errors narrowed to the touched components and row paths. */
  const dryRun = async (
    ctx: Ctx,
    reading: Reading,
    ids: ReadonlySet<string>,
    paths: ReadonlySet<string>
  ): Promise<WordedError[]> => {
    checkSignal(ctx);
    const view = reading.runtime.journeyView();
    const result = await reading.runtime.checkValues(view !== undefined ? { page: view.pageId } : {});
    if (ctx.signal.aborted) {
      return [];
    }
    const touched = result.errors.filter((error) => {
      if (error.componentId !== undefined && ids.has(error.componentId)) {
        return true;
      }
      const path = error.path !== undefined ? stringifyComponentPath(error.path) : undefined;
      return path !== undefined && [...paths].some((wanted) => path === wanted || path.startsWith(`${wanted}[`));
    });
    const fresh = await ensureMemo(store.memo, host, reading.runtime, ctx.revision(), READ_BUDGET_MS);
    return wordErrors(touched.slice(0, ERRORS_CAP), fresh, reading.fields.messages, reading.pages);
  };

  // ---- access ------------------------------------------------------

  /**
   * The host enforces, the definition decides, or the host forbids: `"always"` (the node host's
   * default) is live whatever the definition says; `"definition"` reads the root's
   * `agentTools` (`"allowed"` live, `"off"` sealed by the author, anything else sealed `unset`).
   * `"never"` never reaches here (nothing registers). Before the first build there is no
   * definition to read, so a form under `"definition"` reads sealed `unset` until it lands.
   * A throwing read (the host's `agentAccess()` or `runtime()`) is logged and answered sealed
   * `unset`, as the registrar's gate answers it (fail closed): describe_form's
   * body and the catalogue's `access()` share this one guarded read, so a call the gate let
   * through as sealed gets the minimal sealed result, never an `internal` refusal.
   */
  const accessNow = (): AgentAccessState => {
    try {
      if ((host.agentAccess?.() ?? "always") === "always") {
        return { state: "live" };
      }
      const runtime = host.runtime();
      const setting =
        runtime === undefined ? undefined : readAgentToolsSetting(runtime.definition().root.configuration);
      if (setting === "allowed") {
        return { state: "live" };
      }
      return { state: "sealed", by: setting === "off" ? "author" : "unset" };
    } catch (error) {
      console.error("[datum-agent] catalogue.access", error);
      return { state: "sealed", by: "unset" };
    }
  };

  // ---- the registrar link ----------------------------------------------------------------------

  /**
   * A `datum-agent-action` the catalogue causes itself (submit's start, the banner's Undo all):
   * through the registrar's link when there is one, so it carries the handle and the revision and
   * reaches `subscribe()`; else on the host alone with the fields the catalogue can fill.
   */
  const emitAction = (
    partial: AgentActionPartial,
    known: { revision?: number; sessionId?: string | undefined } = {}
  ): void => {
    if (shared.link !== undefined) {
      shared.link.emitAction(partial);
      return;
    }
    const detail: Record<string, unknown> = {
      tool: partial.tool,
      target: "form",
      readOnly: partial.readOnly ?? false,
      input: partial.input,
      outcome: partial.outcome,
      durationMs: partial.durationMs ?? 0,
      trigger: "agent",
      changed: partial.changed ?? false
    };
    if (known.revision !== undefined) {
      detail.revision = known.revision;
    }
    if (known.sessionId !== undefined) {
      detail.sessionId = known.sessionId;
    }
    if (partial.paths !== undefined) {
      detail.paths = partial.paths;
    }
    host.emit("datum-agent-action", detail);
  };

  // ---- provenance ------------------------------------------------------------------

  /**
   * The page's account of the answers the agent tools wrote, for a submission or a download
   * `by` started. `paths`: the last-writer map's `agent` marks whose path is a key of
   * the values being submitted (the hidden policy applied, so a field hidden now and not sent is
   * not listed, and a presentation's own `@` answers drop out; row cells are keys of their own);
   * `tables`: the collections whose rows the agent added, removed or replaced last, while the
   * table sends a cell or holds no row at all. `complete` is false once a rebuild or a restored
   * draft followed an agent write. Advisory: computed in the page, never in the envelope.
   */
  const provenanceOf = (by: "agent" | "page"): AgentProvenance => {
    const account: AgentProvenance = {
      version: 1,
      involved: store.involved,
      paths: [],
      tables: [],
      complete: !store.lossy,
      submittedBy: by,
      sessions: store.sessions,
      sessionOpen: store.session !== undefined
    };
    if (store.lastWriteAt !== undefined) {
      account.lastWriteAt = store.lastWriteAt;
    }
    const runtime = host.runtime();
    if (runtime === undefined) {
      return account;
    }
    const submitted = runtime.submittableValues();
    const keys = Object.keys(submitted);
    const paths: string[] = [];
    const tables: string[] = [];
    for (const [path, writer] of store.lastWriter) {
      if (writer !== "agent") {
        continue;
      }
      if (store.collections.has(path)) {
        const prefix = `${path}[`;
        if (keys.some((key) => key.startsWith(prefix)) || runtime.rows(path).length === 0) {
          tables.push(path);
        }
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(submitted, path)) {
        paths.push(path);
      }
    }
    paths.sort();
    tables.sort();
    if (paths.length > PROVENANCE_PATHS_CAP) {
      account.paths = paths.slice(0, PROVENANCE_PATHS_CAP);
      account.truncated = true;
    } else {
      account.paths = paths;
    }
    account.tables = tables;
    return account;
  };

  const shared: FormToolsShared = {
    get store() {
      return store;
    },
    set store(next) {
      store = next;
    },
    host,
    link: undefined,
    resetJournal,
    restored,
    subscribe,
    liveRuntime,
    messageContext,
    read,
    announce,
    painted,
    afterWrite,
    draftsSeam,
    pdfSeam,
    noteAutosave,
    writing,
    dryRun,
    accessNow,
    emitAction,
    provenanceOf
  };
  return shared;
}
