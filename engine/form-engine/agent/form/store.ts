/**
 * The renderer catalogue's per-target state: the answer memo, the journal, the last-writer map,
 * the session's undo boundary and the page's provenance account. One store per catalogue;
 * `reset()` replaces it with `createStore(previous)`, which keeps the provenance fields and
 * the registrar's listeners across a rebuild.
 */
import type { FormEvent } from "../../core/events/event-bus.js";
import type { FormRuntime } from "../../runtime/browser/form-runtime.js";
import { createMemoStore, type MemoStore } from "./describe.js";
import { createJournal, type Journal } from "./journal.js";

export interface Store {
  memo: MemoStore;
  journal: Journal;
  lastWriter: Map<string, "agent" | "other">;
  /** Per collection, the journal seq at the person's last reshape (the undo replay's stale-index guard). */
  reshapedAt: Map<string, number>;
  writing: boolean;
  /**
   * True from an accepted submit until an answer changes (`COMPONENT_CHANGED`, `COLLECTION_CHANGED`,
   * `DRAFT_LOADED`); `already-submitted` and `submitted` read it. A locale switch or a move between
   * pages changes no answer, so it never lifts the flag: a second `submit` of the same answers is a
   * duplicate.
   */
  submittedClean: boolean;
  submittedAt: number | undefined;
  report: ((change: { paths: string[]; by: "agent" | "other" }) => void) | undefined;
  unsubscribe: (() => void) | undefined;
  subscribedTo: FormRuntime | undefined;
  /**
   * The open session's undo boundary and the pages it moved. The field and row counts are read
   * from the journal since the boundary when the session ends (`sessionCounts`), so an
   * `end_session { undo: true }` reports none; only `pagesMoved` is counted here, since navigate
   * journals nothing.
   */
  /**
   * `restored`: a saved draft replaced the answers while the session was open; the boundary then moved to the reset journal's start.
   */
  session: { boundary: number; pagesMoved: number; restored?: true } | undefined;
  stopped: boolean;
  lastUndoAll: number;
  allowAgain: (() => void) | undefined;
  /** The events observed on the bus during the agent's own submit, for `rejected.refusedBy`. */
  submitEvents: FormEvent[] | undefined;
  /** An agent write changed an answer on this form since it loaded (sticky). */
  involved: boolean;
  /** Some agent writes can no longer be traced: a rebuild or a restored draft after the agent wrote. */
  lossy: boolean;
  /** Sessions begun on this form since it loaded (a resumed `begin_session` is not one). */
  sessions: number;
  lastWriteAt: number | undefined;
  /** The first write result on a site-kept draft carried the autosave note (once per target). */
  autosaveNoted: boolean;
  /** The collection paths a `COLLECTION_CHANGED` named, so `provenance` can tell a table's own mark from a field's. */
  collections: Set<string>;
  /** When a saved draft last replaced the answers (anyone's restore): `undo_agent_changes` answers `draft-restored` until the agent writes again. */
  restoredAt: number | undefined;
  /**
   * An agent write changed an answer, or a submit was accepted, since the last restore: the
   * restore is then no longer the newest story, so an empty journal means `nothing-to-undo` or
   * `submitted`, never `draft-restored`. Kept as a flag rather than compared by clock:
   * two stamps taken in the same millisecond would tie.
   */
  restoreSuperseded: boolean;
  /** The agent's own draft act still running after its call timed out (`busy { because: "draft" }`). */
  draftInFlight: boolean;
  /** The agent's own PDF still being made after its call timed out (`busy { because: "pdf" }`). */
  pdfInFlight: boolean;
  /** The agent's last delivered download: the layout it asked for (`""` for the form's choice) and the language, at a revision. */
  lastDownload: { revision: number; asked: string; locale: string; layoutId: string; at: number } | undefined;
}

export function createStore(previous?: Store): Store {
  return {
    memo: createMemoStore(),
    journal: createJournal(),
    lastWriter: new Map(),
    reshapedAt: new Map(),
    writing: false,
    submittedClean: false,
    submittedAt: undefined,
    report: previous?.report,
    unsubscribe: undefined,
    subscribedTo: undefined,
    session: undefined,
    stopped: false,
    lastUndoAll: 0,
    allowAgain: previous?.allowAgain,
    submitEvents: undefined,
    involved: previous?.involved ?? false,
    lossy: previous?.lossy ?? false,
    sessions: previous?.sessions ?? 0,
    lastWriteAt: previous?.lastWriteAt,
    autosaveNoted: previous?.autosaveNoted ?? false,
    collections: new Set(),
    restoredAt: undefined,
    restoreSuperseded: false,
    draftInFlight: false,
    pdfInFlight: false,
    lastDownload: undefined
  };
}
