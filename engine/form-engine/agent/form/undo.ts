/**
 * The journal replay and `undo_agent_changes`. The replay is shared with the session hooks,
 * whose Undo all (the banner's, Stop's, `end_session { undo: true }`) runs it outside the tool.
 */
import type { FormTextResolver } from "../../core/localization/form-texts.js";
import { rowOperationsOf } from "../../core/schema/data-grid.js";
import { collectionPathOf } from "../../core/tree/data-scope.js";
import type { FormRuntime } from "../../runtime/browser/form-runtime.js";
import { answerView, kindOf, rowsView } from "../answers/index.js";
import { ToolRefusal, type AgentTool, type ToolData } from "../tool-types.js";
import { READ_BUDGET_MS, PATHS_CAP, HANDLE_PROPERTY, type Input, type FormToolsShared } from "./context.js";
import { ensureMemo, pageContext, shownAt, tableOf, type RenderMemo } from "./describe.js";
import { displayOf } from "./display.js";
import { collectionModel, refProblem, resolveRef, rowPathOf } from "./guards.js";
import type { FormAgentHost } from "./host.js";
import {
  entriesInScope,
  entryTouches,
  record,
  replay,
  storedValues,
  tableWritersOf,
  valueAt,
  writersOf,
  type JournalEntry,
  type UndoScope
} from "./journal.js";
import { badInput, tooLarge, busySubmission, checkSignal } from "./refusals.js";

export interface UndoRun {
  restored: Array<{ path: string; value?: unknown; display?: string; hidden?: true; withheld?: true | string[] }>;
  rowsRemoved: Array<{ collection: string; index: number }>;
  rowsRestored: Array<{ collection: string; index: number }>;
  kept: Array<Record<string, unknown>>;
  undoneCalls: number;
  touched: string[];
  count: number;
}

/** The journal replay over a runtime, as {@link undoReplay} builds it. */
export type UndoReplay = (
  runtime: FormRuntime,
  memo: RenderMemo,
  entries: JournalEntry[],
  filter: ReadonlySet<string> | undefined,
  focused: string | undefined,
  locale: string,
  texts: FormTextResolver,
  sessionId: string | undefined
) => Promise<UndoRun>;

/** The replay, closed over the shared store and its writing guard. */
export function undoReplay(shared: FormToolsShared): UndoReplay {
  const { writing } = shared;

  const replayContext = (runtime: FormRuntime, memo: RenderMemo, focused: string | undefined) => ({
    runtime,
    lastWriter: shared.store.lastWriter,
    reshapedAt: shared.store.reshapedAt,
    focused,
    knows: (path: string): boolean => {
      if (memo.idsByPath.has(path) || memo.modelByPath.has(path)) {
        return true;
      }
      const row = rowPathOf(path);
      return row !== undefined && collectionModel(memo, row.collection) !== undefined;
    },
    // The running presentation's index names its worked-out targets (the same source set_answers
    // journals them from); the memo's model for the target is the journey-value node's.
    workedOut: (path: string): boolean =>
      runtime.presentationIndex()?.workedOut.some((mapping) => mapping.targetPath === path) === true,
    operationsOf: (collection: string) => {
      const owner = collectionModel(memo, collection);
      return owner !== undefined ? rowOperationsOf(owner.node) : undefined;
    },
    maxRowsOf: (collection: string) => {
      const owner = collectionModel(memo, collection);
      if (owner === undefined) {
        return undefined;
      }
      // The runtime's own cap, never a fixed one: a host that raised it lets an undo put a row back past 500.
      const cap = runtime.rowsCap();
      const own = runtime.dataGridRowBounds()[owner.id]?.maxRows;
      return own !== undefined && own < cap ? own : cap;
    }
  });

  /**
   * The replay over `entries`, journaled under one call so `last` can undo it: the scalars
   * it restored in a `values` entry, each table it put back whole in a `rows-replaced` entry (the
   * flat `formValues()` has no key for a collection, so its pre-image is `runtime.rows()`).
   */
  const undo = async (
    runtime: FormRuntime,
    memo: RenderMemo,
    entries: JournalEntry[],
    filter: ReadonlySet<string> | undefined,
    focused: string | undefined,
    locale: string,
    texts: FormTextResolver,
    sessionId: string | undefined
  ): Promise<UndoRun> => {
    // Own `@` answers included, and the marks before the replay: the undo's own entries
    // record them, so undoing the undo gives each value back to the writer it had.
    const valuesBefore = storedValues(runtime);
    const marksBefore = new Map(shared.store.lastWriter);
    const rowsBefore = new Map<string, Record<string, unknown>[]>();
    for (const entry of entries) {
      if (entry.kind === "rows-replaced" && !rowsBefore.has(entry.collection)) {
        rowsBefore.set(entry.collection, runtime.rows(entry.collection));
      }
    }
    const outcome = writing(() => replay(shared.store.journal, entries, replayContext(runtime, memo, focused), filter));
    const valuesAfter = storedValues(runtime);
    const filled = entries.flatMap((entry) => (entry.kind === "values" ? Object.keys(entry.filledBefore ?? {}) : []));
    if (outcome.restored.length > 0) {
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const call = shared.store.journal.nextCall;
      shared.store.journal.nextCall += 1;
      const sessionKey = sessionId !== undefined ? { session: sessionId } : {};
      for (const { path } of outcome.restored) {
        if (collectionModel(memo, path) !== undefined) {
          record(shared.store.journal, {
            call,
            at: Date.now(),
            ...sessionKey,
            kind: "rows-replaced",
            tool: "undo_agent_changes",
            collection: path,
            before: rowsBefore.get(path) ?? [],
            after: runtime.rows(path),
            writersBefore: tableWritersOf(marksBefore, path)
          });
          continue;
        }
        before[path] = valueAt(runtime, path, valuesBefore);
        after[path] = valueAt(runtime, path, valuesAfter);
      }
      if (Object.keys(after).length > 0) {
        record(shared.store.journal, {
          call,
          at: Date.now(),
          ...sessionKey,
          kind: "values",
          tool: "undo_agent_changes",
          before,
          after,
          writersBefore: writersOf(marksBefore, Object.keys(after)),
          filledBefore: writersOf(marksBefore, filled)
        });
      }
    }
    // What the person sees again, judged now that every entry is replayed: a table as it stands,
    // and a field or a cell hidden by now without its value. The journal keeps the rows whole.
    const restored = outcome.restored.map(({ path, value }): UndoRun["restored"][number] => {
      const owner = collectionModel(memo, path);
      const model = owner ?? memo.modelByPath.get(path);
      const kind = model !== undefined ? kindOf(model, memo.kinds) : "text";
      if (owner !== undefined && runtime.effectiveState(owner.id)?.visible !== false) {
        const view = rowsView(runtime.rows(path), tableOf(owner, memo), runtime);
        return {
          path,
          value: view.rows,
          display: displayOf(owner, kind, view.rows, locale, texts),
          ...(view.withheld.length > 0 ? { withheld: view.withheld } : {})
        };
      }
      const shown = owner !== undefined ? false : shownAt(path, runtime, memo);
      if (shown !== true) {
        return shown === false ? { path, hidden: true } : { path, withheld: true };
      }
      return {
        path,
        value: answerView(kind, value),
        display: model !== undefined ? displayOf(model, kind, value === null ? undefined : value, locale, texts) : ""
      };
    });
    return {
      restored,
      rowsRemoved: outcome.rowsRemoved,
      rowsRestored: outcome.rowsRestored,
      kept: outcome.kept.map((kept) => ({ ...kept })),
      undoneCalls: outcome.undoneCalls,
      touched: outcome.touched,
      count: restored.length + outcome.rowsRemoved.length + outcome.rowsRestored.length
    };
  };

  return undo;
}

export function undoTool(shared: FormToolsShared, undo: UndoReplay): AgentTool<Input, FormAgentHost> {
  const { host, read, afterWrite, noteAutosave } = shared;

  const undoAgentChanges: AgentTool<Input, FormAgentHost> = {
    name: "undo_agent_changes",
    title: "Undo the assistant's changes",
    description:
      "Put back the answers this assistant changed, restoring what the person had before. scope 'session' (default while a session is open) undoes everything since begin_session; 'all' (default otherwise) every change made through these tools since the page loaded; 'last' only the most recent write call (an undo counts as a write, so 'last' can undo an undo). Fields the person edited after the assistant are left as the person set them and listed under `kept`. Not possible after the form was submitted. A draft restored with drafts { action: 'restore' } starts a new record: changes from before it cannot be undone.",
    annotations: {},
    allowedWhileStopped: true,
    inputSchema: {
      type: "object",
      properties: {
        ...HANDLE_PROPERTY,
        scope: {
          type: "string",
          enum: ["session", "all", "last"],
          description:
            "'session' (default when a session is open): changes since begin_session. 'all' (default otherwise): every agent change still on record. 'last': the most recent set_answers, edit_rows or undo call."
        },
        paths: {
          type: "array",
          items: { type: "string" },
          description: "Only these fields (paths or ids). A table path restores its rows."
        }
      }
    },
    async execute(input, ctx) {
      const refs = input.paths as unknown[] | undefined;
      if (refs !== undefined && refs.length > PATHS_CAP) {
        tooLarge("paths", PATHS_CAP, refs.length);
      }
      const problems: Array<{ key: string; expected: string }> = [];
      refs?.forEach((ref, index) => {
        const problem = refProblem(ref);
        if (problem !== undefined) {
          problems.push({ key: `paths[${index}]`, expected: problem });
        }
      });
      if (problems.length > 0) {
        badInput(problems);
      }
      const reading = await read(ctx);
      const { runtime, memo, state } = reading;
      if (state.submission.status === "submitting") {
        busySubmission();
      }
      const scope = (input.scope as UndoScope | undefined) ?? (ctx.session !== undefined ? "session" : "all");
      // A saved draft replaced the answers after the agent's last write
      // (the journal was reset then). Only then: a restore before the agent ever wrote, or one
      // an agent write or an accepted submit has since superseded, leaves nothing-to-undo or
      // submitted the honest answer.
      const restoredAt = shared.store.restoredAt;
      if (
        shared.store.journal.entries.length === 0 &&
        restoredAt !== undefined &&
        shared.store.lastWriteAt !== undefined &&
        !shared.store.restoreSuperseded
      ) {
        throw new ToolRefusal(
          "draft-restored",
          "A saved draft replaced the answers after your last change; there is nothing of yours to put back.",
          "A saved draft replaced the answers; changes made before it cannot be undone.",
          {
            restoredAt
          }
        );
      }
      if (shared.store.journal.entries.length === 0 && state.submission.status === "submitted") {
        throw new ToolRefusal(
          "submitted",
          "The form was submitted; the assistant's earlier changes are part of it.",
          "The form was submitted; the submission cannot be undone from here.",
          {
            submittedAt: state.submission.lastAcceptedAt ?? shared.store.submittedAt ?? Date.now()
          }
        );
      }
      const filter =
        refs !== undefined
          ? new Set(
              refs.map((ref) => {
                const resolved = resolveRef(ref as string, memo, runtime);
                if (resolved === undefined) {
                  return ref as string;
                }
                if (kindOf(resolved.model, memo.kinds) !== "collection") {
                  return resolved.path;
                }
                return resolved.row?.collection ?? collectionPathOf(resolved.model.node) ?? resolved.path;
              })
            )
          : undefined;
      const entries = entriesInScope(shared.store.journal, scope, ctx.session?.undoBoundary);
      if (entries.length === 0 || (filter !== undefined && !entries.some((entry) => entryTouches(entry, filter)))) {
        throw new ToolRefusal(
          "nothing-to-undo",
          "No change by the assistant is on record in that scope.",
          "Nothing to do.",
          {}
        );
      }
      checkSignal(ctx);
      const focused = ctx.session === undefined ? host.focusedValuePath() : undefined;
      const run = await undo(runtime, memo, entries, filter, focused, reading.locale, reading.texts, ctx.session?.id);
      const fresh = await ensureMemo(shared.store.memo, host, runtime, ctx.revision(), READ_BUDGET_MS);
      const freshPages = pageContext(runtime, fresh, runtime.state(), reading.locale);
      const touchedIds = run.touched
        .map((path) => fresh.modelByPath.get(path)?.id ?? collectionModel(fresh, path)?.id)
        .filter((id): id is string => id !== undefined);
      const first = touchedIds[0];
      await afterWrite(
        ctx,
        { ...reading, memo: fresh, pages: freshPages },
        first !== undefined ? [first] : [],
        reading.texts.plural("agentUndone", run.count, { count: run.count })
      );
      const result: ToolData = {
        restored: run.restored,
        rowsRemoved: run.rowsRemoved,
        rowsRestored: run.rowsRestored,
        kept: run.kept,
        undoneCalls: run.undoneCalls,
        remaining: shared.store.journal.entries.length,
        partial: run.kept.length > 0
      };
      const edited = run.kept.filter((kept) => kept.reason === "person-edited" && typeof kept.path === "string");
      if (edited.length > 0) {
        result.note = edited.map((kept) => {
          const model = fresh.modelByPath.get(kept.path as string);
          return `The person changed '${model?.label ?? kept.path}' after you did; it was left as they set it.`;
        });
      }
      noteAutosave(result);
      return result;
    }
  };

  return undoAgentChanges;
}
