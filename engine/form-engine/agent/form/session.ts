/**
 * The renderer catalogue's session hooks, which the registrar drives for `begin_session` and
 * `end_session`: the banner, Stop and Allow again, the session's counts from the journal, and
 * the Undo all that replays the session's entries.
 */
import type { FormTextResolver } from "../../core/localization/form-texts.js";
import { ToolRefusal, type SessionEndReason, type SessionHooks } from "../tool-types.js";
import { READ_BUDGET_MS, type FormToolsShared } from "./context.js";
import { ensureMemo, textResolver } from "./describe.js";
import { entriesInScope, isUndoEntry, type KeptReason } from "./journal.js";
import type { UndoReplay, UndoRun } from "./undo.js";

/** `end_session`'s warning after a draft restore inside the session. */
export const RESTORED_IN_SESSION_WARNING =
  "a saved draft replaced the answers during the session; changes before it cannot be undone";

const NOT_UNDONE: Readonly<Record<KeptReason, string>> = {
  "person-edited": "was edited by the person",
  "field-in-use": "is being edited by the person",
  "rows-not-addable": "could not be put back: the table takes no more rows",
  "rows-not-removable": "could not be taken out: the table's rows cannot be removed",
  "not-restorable": "could not be restored"
};

/** `end_session { undo: true }`'s warnings: one for each change its Undo all left as it was. */
function notUndone(kept: UndoRun["kept"]): string[] {
  const lines = kept.map(({ path, collection, index, reason }) => {
    const what =
      index !== undefined ? `row ${String(index)} of '${String(collection)}'` : `'${String(path ?? collection)}'`;
    return `not undone: ${what} ${NOT_UNDONE[reason as KeptReason]}`;
  });
  return [...new Set(lines)];
}

/**
 * The hooks over the shared store, with the last session's boundary and Stop kept for an Undo
 * all after the session closed; `forget()` drops both on a rebuild.
 */
export function formSessionHooks(shared: FormToolsShared, undo: UndoReplay): { hooks: SessionHooks; forget(): void } {
  const { host, painted, announce, emitAction } = shared;

  /** What is still on record since a boundary and can be put back: the agent's writes, not an undo's own entry. */
  const undoableSince = (boundary: number): number =>
    shared.store.journal.entries.filter((entry) => entry.seq >= boundary && !isUndoEntry(entry)).length;

  /**
   * The session's counts as the renderer reads them: from the journal since the boundary, so an
   * `end_session { undo: true }` or an accepted submit (both empty it) report no fields written;
   * `pagesMoved` is counted by navigate, which journals nothing.
   */
  const sessionCounts = (): { changes: Record<string, number>; undoable: number } => {
    const session = shared.store.session;
    if (session === undefined) {
      return { changes: { fieldsWritten: 0, rowsAdded: 0, rowsRemoved: 0, pagesMoved: 0 }, undoable: 0 };
    }
    const fieldsWritten = new Set<string>();
    let rowsAdded = 0;
    let rowsRemoved = 0;
    for (const entry of shared.store.journal.entries) {
      if (entry.seq < session.boundary) {
        continue;
      }
      if (entry.kind === "values") {
        if (entry.tool !== "undo_agent_changes") {
          for (const path of Object.keys(entry.after)) {
            fieldsWritten.add(path);
          }
        }
      } else if (entry.kind === "rows-replaced") {
        if (entry.tool !== "undo_agent_changes") {
          fieldsWritten.add(entry.collection);
        }
      } else if (entry.kind === "rows-added") {
        rowsAdded += entry.indexes.length;
      } else {
        rowsRemoved += 1;
      }
    }
    return {
      changes: { fieldsWritten: fieldsWritten.size, rowsAdded, rowsRemoved, pagesMoved: session.pagesMoved },
      undoable: undoableSince(session.boundary)
    };
  };

  const textsNow = (): FormTextResolver | undefined => {
    const runtime = host.runtime();
    return runtime !== undefined ? textResolver(host, runtime, runtime.state().locale) : undefined;
  };

  /**
   * The replay for the session scope: everything journaled from `boundary`
   * up to `until` (the seq the session ended with; open-ended while the session is open, as the
   * registrar calls it for Stop and `end_session { undo: true }`). The summary banner's Undo all
   * passes the end seq so what the agent wrote after the session is left alone.
   */
  const undoAll = async (boundary: number | undefined, until?: number): Promise<UndoRun | undefined> => {
    const runtime = host.runtime();
    if (runtime === undefined || boundary === undefined) {
      return undefined;
    }
    const entries = entriesInScope(shared.store.journal, "session", boundary, until);
    if (entries.length === 0) {
      return undefined;
    }
    const startedAt = Date.now();
    const memo = await ensureMemo(
      shared.store.memo,
      host,
      runtime,
      shared.store.memo.memo?.revision ?? -1,
      READ_BUDGET_MS
    );
    const locale = runtime.state().locale;
    const texts = textResolver(host, runtime, locale);
    const run = await undo(runtime, memo, entries, undefined, undefined, locale, texts, undefined);
    shared.store.lastUndoAll = run.count;
    // Every replay (the banner's Undo all, Stop, end_session { undo: true }) runs outside the
    // registrar's tool pipeline, so it dispatches this action itself, through `link.emitAction`
    // when linked (the handle and the revision are the registrar's); the registrar
    // adds only its session event (Stop) or the end_session report.
    emitAction({
      tool: "undo_agent_changes",
      readOnly: false,
      input: { scope: "session" },
      outcome: { ok: true },
      durationMs: Math.max(0, Date.now() - startedAt),
      paths: run.touched,
      changed: run.count > 0
    });
    await painted();
    announce(texts.plural("agentUndone", run.count, { count: run.count }));
    return run;
  };

  /** The banner's Undo all: a replay that never surfaces as an unhandled rejection in the page. */
  const bannerUndoAll = (boundary: number | undefined, until: number) => (): void => {
    undoAll(boundary, until).catch((error: unknown) => {
      console.error("[datum-agent] undo all", error);
    });
  };

  const sessionHooks: SessionHooks = {
    begin(purpose, onStop) {
      // A session does not start over a submission in flight (the registrar has no view
      // of the runtime, so the hook refuses). Never refused for a focused field.
      if (host.runtime()?.state().submission.status === "submitting") {
        return {
          refused: new ToolRefusal(
            "busy",
            "A submission is in flight.",
            "Wait a moment and call describe_form before retrying.",
            { because: "submission" }
          )
        };
      }
      const pausedTyping = host.focusedValuePath() !== undefined;
      host.settleInput?.();
      shared.store.session = { boundary: shared.store.journal.nextSeq, pagesMoved: 0 };
      // Provenance: sessions begun on this form; a resumed begin_session
      // reaches `purposeChanged`, never here, so it is not counted twice.
      shared.store.sessions += 1;
      shared.store.stopped = false;
      // Kept for `purposeChanged`, which redraws the banner with the same Stop.
      sessionOnStop = onStop;
      host.setSessionUi({ open: true, purpose, onStop });
      const texts = textsNow();
      if (texts !== undefined) {
        announce(texts("agentSessionStarted", { purpose }));
      }
      return { undoBoundary: shared.store.journal.nextSeq, locked: host.locksUi === true, pausedTyping };
    },
    end(reason: SessionEndReason, summary?: string) {
      const counts = sessionCounts();
      const texts = textsNow();
      // The summary banner's Undo all keeps working over the session's entries after it closed:
      // those from the boundary to the seq the session ends with, never a later write.
      const boundary = shared.store.session?.boundary;
      const endSeq = shared.store.journal.nextSeq;
      // A saved draft replaced the answers during the session. The boundary moved to the
      // reset journal (so `undoable` counts post-restore writes only), the banner says so in the
      // form's language, offering Undo all only when something is left to undo, and the result
      // warns.
      // The registrar merges `warnings` and `note` into the `end_session` result, registrar warnings first.
      const restoredDuring = shared.store.session?.restored === true;
      const restoredNote = restoredDuring && texts !== undefined ? texts("agentSessionEndedAfterRestore") : undefined;
      if (reason === "ended") {
        host.setSessionUi({
          open: false,
          ...(summary !== undefined ? { summary } : {}),
          undoAvailable: counts.undoable > 0,
          onUndoAll: bannerUndoAll(boundary, endSeq),
          ...(restoredNote !== undefined ? { restoredNote } : {})
        });
        if (texts !== undefined) {
          announce(texts("agentSessionEnded", { summary: summary ?? "" }));
        }
      } else if (reason === "stopped") {
        shared.store.stopped = true;
        const undone = shared.store.lastUndoAll;
        host.setSessionUi({
          stopped: true,
          undone,
          onAllowAgain: () => {
            shared.store.stopped = false;
            shared.store.allowAgain?.();
          }
        });
        if (texts !== undefined) {
          announce(texts.plural("agentStopped", undone, { count: undone }));
        }
      } else if (reason === "idle") {
        host.setSessionUi({
          open: false,
          undoAvailable: counts.undoable > 0,
          onUndoAll: bannerUndoAll(boundary, endSeq),
          ...(restoredNote !== undefined ? { restoredNote } : {})
        });
        if (texts !== undefined) {
          announce(texts("agentPaused"));
        }
      } else {
        host.setSessionUi({ open: false, undoAvailable: false });
      }
      if (reason !== "stopped") {
        shared.store.lastUndoAll = 0;
      }
      lastBoundary = boundary;
      shared.store.session = undefined;
      sessionOnStop = undefined;
      const warnings = notUndone(lastKept);
      lastKept = [];
      if (restoredDuring) {
        warnings.push(RESTORED_IN_SESSION_WARNING);
      }
      return { ...counts, warnings };
    },
    async undoAll() {
      // Stop detaches the session before this runs: the boundary is the last one begun.
      const run = await undoAll(shared.store.session?.boundary ?? lastBoundary);
      lastKept = run?.kept ?? [];
      return run?.count ?? 0;
    },
    onAllowAgain(listener) {
      shared.store.allowAgain = listener;
    },
    purposeChanged(purpose) {
      // A second begin_session changed the purpose: the banner is drawn again with
      // it and the Stop it already had. Nothing is announced: `begin` announced the start once.
      if (shared.store.session === undefined || sessionOnStop === undefined) {
        return;
      }
      host.setSessionUi({ open: true, purpose, onStop: sessionOnStop, resumed: true });
    }
  };
  let lastBoundary: number | undefined;
  /** What the open session's Undo all left as it was, for the `end` that follows it. */
  let lastKept: UndoRun["kept"] = [];
  let sessionOnStop: (() => void) | undefined;

  return {
    hooks: sessionHooks,
    forget() {
      lastBoundary = undefined;
      sessionOnStop = undefined;
    }
  };
}
