/**
 * What <datum-form> tells the page of the runtime it has bound: each value once it has settled
 * (`datum-change`, held while it is typed in), each page move (`datum-page-change`), the
 * sandbox's exchange (`datum-wasm-validated`), and the drafts saved along the way.
 */
import {
  ownValue,
  sameAnswer,
  stringifyComponentPath,
  type ComponentPath,
  type DraftStore,
  type FormDraftSummary,
  type FormRuntime,
  type PageChangedEventData,
  type WasmLogLevel,
  type WasmSubmissionOutcome
} from "@argusvane/datum-engine";

import type { DatumFormChangeDetail, DatumFormChangeOn, DatumFormWasmValidatedDetail } from "../form-element-types.js";
import { emit, reportError } from "../support.js";
import { DraftWrites } from "./draft-writes.js";

const AUTOSAVE_DEBOUNCE_MS = 300;
/** How long typing must pause before a value is reported as `datum-change`. */
export const DEFAULT_CHANGE_DEBOUNCE_MS = AUTOSAVE_DEBOUNCE_MS;

/**
 * A value typed but not yet reported, and the timer that will report it (input mode). The value
 * itself is read from the form when the report goes out, never kept here.
 */
interface PendingChange {
  timer?: ReturnType<typeof setTimeout> | undefined;
}

/** The value path a change event is about, as `datum-change` reports it; `""` when the event names none. */
function changedPathOf(event: { path?: ComponentPath; componentId?: string }): string {
  return event.path ? stringifyComponentPath(event.path) : (event.componentId ?? "");
}

/** What {@link RuntimeReports} reads of the element it serves. */
export interface RuntimeReportsHost {
  /** The element: what is reported is dispatched on it. */
  element: HTMLElement;
  /** The draft the form saves to: its store and its key; none without a `draft` key. */
  draft: () => { store: DraftStore; key: string } | undefined;
  /** `datum-page-change` for a move the runtime made. */
  emitPageChange: (runtime: FormRuntime, data: PageChangedEventData) => void;
}

/** The element's reports of its bound runtime, and the timers they run on. */
export class RuntimeReports {
  /** `change-on`: when a typed value is reported. */
  public changeOn: DatumFormChangeOn = "input";
  /** `change-debounce`: how long typing must pause before it is. */
  public changeDebounce = DEFAULT_CHANGE_DEBOUNCE_MS;
  /** Typed values not yet reported as `datum-change`, by value path, in the order they were first typed. */
  private readonly pendingChanges = new Map<string, PendingChange>();
  /**
   * A write waiting for the recompute it sets off: whether it was typed, and what the
   * running presentation's worked-out values held before it.
   */
  private lastWrite: { interim: boolean; before: Map<string, unknown> } | undefined;
  private unsub: Array<() => void> = [];
  private autosaveTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly drafts: DraftWrites;

  private readonly host: RuntimeReportsHost;

  constructor(host: RuntimeReportsHost) {
    this.host = host;
    this.drafts = new DraftWrites((error) => {
      reportError(host.element, "draft.save-failed", "Autosave failed", error);
    });
  }

  public bind(runtime: FormRuntime): void {
    this.unbind();
    const element = this.host.element;
    // A final write (a pick, a value the page set) is reported as it lands. An interim one
    // (a keystroke) waits: for the debounce or the field being left in input mode, for the
    // field being left alone in commit mode. Autosave sees every write.
    this.unsub.push(
      runtime.events().subscribe("COMPONENT_CHANGED", (event) => {
        const data = event.data as { value?: unknown; interim?: boolean } | undefined;
        const path = changedPathOf(event);
        const interim = data?.interim === true;
        // Any write may move a worked-out value — an own field it reads, an alias's form
        // field, a form answer that hides one of its sources — once the runtime has worked it out:
        // what each holds now is compared after the recompute this write sets off.
        const values = runtime.state().values;
        this.lastWrite = {
          interim,
          before: new Map(
            (runtime.presentationIndex()?.workedOut ?? []).map(({ targetPath }) => [
              targetPath,
              ownValue(values, targetPath)
            ])
          )
        };
        // A presentation's own answer is not reported.
        if (!this.isOwnKey(runtime, path)) {
          this.reportChange(runtime, path, data?.value, interim);
        }
        this.scheduleAutosave(runtime);
      }),
      runtime.events().subscribe("RECOMPUTE_COMPLETED", () => {
        const write = this.lastWrite;
        if (!write) {
          return;
        }
        this.lastWrite = undefined;
        const values = runtime.state().values;
        for (const [target, before] of write.before) {
          const now = ownValue(values, target);
          if (!sameAnswer(before, now)) {
            this.reportChange(runtime, target, now, write.interim);
          }
        }
      })
    );
    this.unsub.push(
      runtime.events().subscribe("COMPONENT_COMMITTED", (event) => {
        // A field left: what it moved while typed in, worked-out values too, is settled with it.
        this.reportPendingChange(runtime, changedPathOf(event));
        for (const { targetPath } of runtime.presentationIndex()?.workedOut ?? []) {
          this.reportPendingChange(runtime, targetPath);
        }
      })
    );
    // A journey's move to another page: reported to the page, and saved, so a
    // reload resumes on the page the person reached.
    this.unsub.push(
      runtime.events().subscribe("PAGE_CHANGED", (event) => {
        const data = event.data as PageChangedEventData | undefined;
        if (!data || typeof data.toPageId !== "string") {
          return;
        }
        // What was typed on the page being left is reported before the move is,
        // and before the draft that holds it is saved.
        this.flushPendingChanges(runtime);
        this.host.emitPageChange(runtime, data);
        // A draft being restored is what is stored already.
        if (data.direction !== "resume") {
          this.saveDraftNow(runtime);
        }
      })
    );
    // The sandbox's exchange, run log included, for a page that shows or forwards it.
    this.unsub.push(
      runtime.events().subscribe("WASM_VALIDATION_COMPLETED", (event) => {
        const data = (event.data ?? {}) as Partial<{
          blocked: boolean;
          durationMs: number;
          unknownFields: string;
          logLevel: WasmLogLevel;
          requestValues: Record<string, unknown>;
          externalData: Record<string, unknown>;
          response: WasmSubmissionOutcome;
          executionError: string;
        }>;
        emit<DatumFormWasmValidatedDetail>(element, "datum-wasm-validated", {
          blocked: data.blocked === true,
          durationMs: typeof data.durationMs === "number" ? data.durationMs : 0,
          unknownFields: data.unknownFields ?? "strip",
          ...(data.logLevel !== undefined ? { logLevel: data.logLevel } : {}),
          values: data.requestValues ?? {},
          ...(data.externalData !== undefined ? { externalData: data.externalData } : {}),
          ...(data.response !== undefined ? { outcome: data.response } : {}),
          ...(data.executionError !== undefined ? { executionError: data.executionError } : {}),
          logs: data.response?.logs ?? []
        });
      })
    );
  }

  public unbind(): void {
    for (const off of this.unsub) {
      off();
    }
    this.unsub = [];
    this.cancelAutosave();
    // Dropped, not reported: the runtime these belong to is going (a rebuild discards its
    // values), the way the autosave above is dropped.
    for (const path of [...this.pendingChanges.keys()]) {
      this.dropPendingChange(path);
    }
    this.lastWrite = undefined;
  }

  /** A form value written: reported at once when final, held until it settles when typed in. */
  private reportChange(runtime: FormRuntime, path: string, value: unknown, interim: boolean): void {
    if (!interim || (this.changeOn === "input" && this.changeDebounce === 0)) {
      this.dropPendingChange(path);
      this.emitChange(runtime, path, value);
    } else {
      this.holdChange(runtime, path);
    }
  }

  /**
   * Whether `path` is a presentation's own answer — a key starting with `@` that the
   * form does not define — which `datum-change` never reports.
   */
  private isOwnKey(runtime: FormRuntime, path: string): boolean {
    if (!path.startsWith("@")) {
      return false;
    }
    const presentation = runtime.presentationIndex();
    // With none running, an own answer of one no longer running (a draft's): never the form's.
    return presentation
      ? presentation.isPresentationKey(path)
      : !Object.prototype.hasOwnProperty.call(runtime.formValues(), path);
  }

  public emitChange(runtime: FormRuntime, path: string, value: unknown): void {
    emit<DatumFormChangeDetail>(this.host.element, "datum-change", {
      path: path === "" ? undefined : path,
      value,
      // The form's answers alone: a presentation's own stay in the browser.
      values: runtime.formValues()
    });
  }

  /** Keeps an interim write for later: the latest value per path, and in input mode a fresh debounce. */
  private holdChange(runtime: FormRuntime, path: string): void {
    const pending = this.pendingChanges.get(path);
    if (pending) {
      clearTimeout(pending.timer);
      pending.timer = undefined;
    } else {
      this.pendingChanges.set(path, {});
    }
    if (this.changeOn === "input") {
      this.pendingChanges.get(path)!.timer = setTimeout(() => {
        this.reportPendingChange(runtime, path);
      }, this.changeDebounce);
    }
  }

  /**
   * Reports the pending change for `path`, if there is one, with the value the form holds now: a
   * write that reports nothing (a restored draft) may have replaced the one typed meanwhile, and
   * the page must never hear a value the form no longer has.
   */
  private reportPendingChange(runtime: FormRuntime, path: string): void {
    const pending = this.pendingChanges.get(path);
    if (!pending) {
      return;
    }
    this.dropPendingChange(path);
    this.emitChange(runtime, path, ownValue(runtime.state().values, path));
  }

  private dropPendingChange(path: string): void {
    const pending = this.pendingChanges.get(path);
    if (pending) {
      clearTimeout(pending.timer);
      this.pendingChanges.delete(path);
    }
  }

  /** Reports every pending change, in the order the fields were typed in. */
  public flushPendingChanges(runtime: FormRuntime): void {
    for (const path of [...this.pendingChanges.keys()]) {
      this.reportPendingChange(runtime, path);
    }
  }

  private scheduleAutosave(runtime: FormRuntime): void {
    const draft = this.host.draft();
    if (!draft) {
      return;
    }
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => this.drafts.autosave(runtime, draft.store, draft.key), AUTOSAVE_DEBOUNCE_MS);
  }

  /** Drops the autosave the last write armed, so it does not save over what was done since. */
  private cancelAutosave(): void {
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = undefined;
  }

  /** Saves the draft now, not after the typing debounce: a page change is where a person leaves off. */
  private saveDraftNow(runtime: FormRuntime): void {
    const draft = this.host.draft();
    if (!draft) {
      return;
    }
    this.beforeSave(runtime);
    this.drafts.autosave(runtime, draft.store, draft.key);
  }

  /** The save `saveDraft()` makes, and its draft's summary. */
  public saveDraftOf(runtime: FormRuntime, store: DraftStore, key: string): Promise<FormDraftSummary> {
    this.beforeSave(runtime);
    return this.drafts.save(runtime, store, key);
  }

  /**
   * Ahead of a save asked for now: the autosave's pending timer cleared, so one save goes out and
   * not two, and what is still being typed reported.
   */
  private beforeSave(runtime: FormRuntime): void {
    this.cancelAutosave();
    this.flushPendingChanges(runtime);
  }

  /** Removes the draft and keeps it so: neither the autosave the last write armed nor a save still out puts it back. */
  public clearDraftOf(store: DraftStore, key: string): Promise<void> {
    this.cancelAutosave();
    return this.drafts.clear(store, key);
  }
}
