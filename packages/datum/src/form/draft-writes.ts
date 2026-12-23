/**
 * What <datum-form> writes to its draft store: the saves and the removals, one at a time and in
 * the order they were asked for, so the store ends up as the last one leaves it. A save slower
 * than the next never lands over it, and one still out never puts a cleared draft back. When the
 * page is left, the autosave typing holds back and what still waits go out at once: an order that
 * may go wrong beats answers lost.
 */
import type { DraftStore, FormDraftSummary, FormRuntime } from "@argusvane/datum-engine";

/** How long the next write waits for one the store has not answered. */
const DRAFT_WAIT_MS = 15000;

/** One draft: a key in a store. The same key in another store is another draft. */
interface Draft {
  store: DraftStore;
  key: string;
  /** Of the writes that landed, the one sent last. */
  landed?: DraftWrite;
  /** An older write may have landed over that one. */
  covered: boolean;
}

interface DraftWrite {
  draft: Draft;
  /** The runtime whose answers are saved, as they stand when the write goes out; none for a removal. */
  runtime?: FormRuntime | undefined;
  run: () => Promise<FormDraftSummary | undefined>;
  done: Promise<FormDraftSummary | undefined>;
  resolve: (summary: FormDraftSummary | undefined | Promise<FormDraftSummary | undefined>) => void;
  reject: (error: unknown) => void;
  /** Its place in the order the writes went out; 0 while it waits. */
  sent: number;
  /** An older write of its draft landed while it was out: the store may have taken either last. */
  crossed?: boolean;
  /** A caller holds its promise: a removal asked behind it does not call it off. */
  awaited?: boolean;
  /** Its failure is the page's to hear, once however many autosaves it stands for. */
  reported?: boolean;
}

/** The queue. One per element: it outlives a rebuilt runtime, whose saves wait for the last one's. */
export class DraftWrites {
  private waiting: DraftWrite[] = [];
  /** The write the waiting ones wait for. */
  private going: DraftWrite | undefined;
  /** Every write the store has not answered, the ones no longer waited for included. */
  private readonly out = new Set<DraftWrite>();
  private sends = 0;
  /** The autosave typing holds back until it pauses: its timer, and the save it asks for. */
  private held: { timer: ReturnType<typeof setTimeout>; save: () => void } | undefined;
  private readonly failed: (error: unknown) => void;

  /** `failed` hears a save nobody awaits fail. */
  constructor(failed: (error: unknown) => void) {
    this.failed = failed;
  }

  /** Saves the runtime's draft; a failure goes to `failed`. */
  public autosave(runtime: FormRuntime, store: DraftStore, key: string): void {
    this.report(this.saving(runtime, store, key));
  }

  /** Saves the runtime's draft in `pause` milliseconds, or as the page is left before then; asked again, the wait starts over. */
  public autosaveAfter(pause: number, runtime: FormRuntime, store: DraftStore, key: string): void {
    this.cancelAutosave();
    const save = (): void => {
      this.cancelAutosave();
      this.autosave(runtime, store, key);
    };
    this.held = { timer: setTimeout(save, pause), save };
    this.listen();
  }

  /** Drops the autosave held back, so it does not save over what was done since. */
  public cancelAutosave(): void {
    clearTimeout(this.held?.timer);
    this.held = undefined;
    this.listen();
  }

  /** Saves the runtime's draft, and resolves with its summary. */
  public save(runtime: FormRuntime, store: DraftStore, key: string): Promise<FormDraftSummary> {
    const write = this.saving(runtime, store, key);
    write.awaited = true;
    return write.done as Promise<FormDraftSummary>;
  }

  /** Removes the draft, after a save still out; the autosaves waiting behind that one are called off. */
  public async clear(store: DraftStore, key: string): Promise<void> {
    const draft = this.draftOf(store, key);
    this.waiting = this.waiting.filter((write) => write.draft !== draft || write.awaited === true);
    const removal = this.ask(draft, async () => {
      await store.delete(key);
      return undefined;
    });
    removal.awaited = true;
    await removal.done;
  }

  /** The draft as the writes under way know it; a new one when none is of it. */
  private draftOf(store: DraftStore, key: string): Draft {
    const known = [...this.out, ...this.waiting].find(({ draft }) => draft.store === store && draft.key === key);
    return known?.draft ?? { store, key, covered: false };
  }

  /** The save of this draft last in line, when it has yet to go out: it takes the answers of then. Else a new one. */
  private saving(runtime: FormRuntime, store: DraftStore, key: string): DraftWrite {
    const draft = this.draftOf(store, key);
    const last = this.waiting[this.waiting.length - 1];
    return last?.runtime === runtime && last.draft === draft
      ? last
      : this.ask(draft, () => runtime.saveDraft(key), runtime);
  }

  private report(write: DraftWrite): void {
    if (!write.reported) {
      write.reported = true;
      write.done.catch(this.failed);
    }
  }

  private ask(draft: Draft, run: DraftWrite["run"], runtime?: FormRuntime): DraftWrite {
    let resolve!: DraftWrite["resolve"];
    let reject!: DraftWrite["reject"];
    const done = new Promise<FormDraftSummary | undefined>((resolved, rejected) => {
      resolve = resolved;
      reject = rejected;
    });
    const write: DraftWrite = { draft, run, runtime, done, resolve, reject, sent: 0 };
    this.waiting.push(write);
    this.next();
    return write;
  }

  private next(): void {
    if (!this.going) {
      const write = this.waiting.shift();
      if (write) {
        this.send(write);
      }
    }
    this.listen();
  }

  /** Hears the page being left only while something waits, so the window never holds an element that is done with. */
  private listen(): void {
    if (this.held || this.waiting.length > 0) {
      window.addEventListener("pagehide", this.leave);
    } else {
      window.removeEventListener("pagehide", this.leave);
    }
  }

  /** The page is being left, and nothing in it may run again: what waits goes out now, in its order, the autosave held back last. */
  private readonly leave = (): void => {
    this.held?.save();
    for (const write of this.waiting.splice(0)) {
      this.send(write);
    }
    this.listen();
  };

  private send(write: DraftWrite): void {
    write.sent = ++this.sends;
    this.out.add(write);
    this.going = write;
    const goOn = (): void => {
      if (this.going === write) {
        this.going = undefined;
        this.next();
      }
    };
    const timer = setTimeout(goOn, DRAFT_WAIT_MS);
    void write
      .run()
      .then(
        (value) => {
          this.out.delete(write);
          this.landed(write);
          const again = this.repeat(write.draft);
          // One made again at once is done when its repeat is.
          write.resolve(again && write.draft.landed === write ? again.done : value);
          if (again && write.draft.landed !== write) {
            this.report(again);
          }
        },
        (error: unknown) => {
          this.out.delete(write);
          const again = this.repeat(write.draft);
          if (again) {
            this.report(again);
          }
          write.reject(error);
        }
      )
      .then(() => {
        clearTimeout(timer);
        goOn();
      });
  }

  /** A write reached the store: what that says of the draft kept there. */
  private landed(write: DraftWrite): void {
    const { draft } = write;
    for (const other of this.out) {
      if (other.draft === draft && other.sent > write.sent) {
        other.crossed = true;
      }
    }
    if (draft.landed && draft.landed.sent > write.sent) {
      draft.covered = true;
    } else {
      draft.landed = write;
      draft.covered = write.crossed === true;
    }
  }

  /**
   * Asks again for the last write that landed, when an older one may lie over it and no later one
   * is out or waiting to settle the matter.
   */
  private repeat(draft: Draft): DraftWrite | undefined {
    const last = draft.landed;
    if (
      !draft.covered ||
      !last ||
      this.waiting.some((write) => write.draft === draft) ||
      [...this.out].some((write) => write.draft === draft && write.sent > last.sent)
    ) {
      return undefined;
    }
    draft.covered = false;
    return this.ask(draft, last.run, last.runtime);
  }
}
