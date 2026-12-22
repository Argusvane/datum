/**
 * What <datum-form> writes to its draft store: the saves and the removals, one at a time and in
 * the order they were asked for, so the store ends up as the last one leaves it. A save slower
 * than the next never lands over it, and one still out never puts a cleared draft back.
 */
import type { DraftStore, FormDraftSummary, FormRuntime } from "@argusvane/datum-engine";

/** How long the next write waits for one the store has not answered. */
const DRAFT_WAIT_MS = 15000;

interface DraftWrite {
  key: string;
  /** The runtime whose answers are saved, as they stand when the write goes out; none for a removal. */
  runtime?: FormRuntime | undefined;
  run: () => Promise<FormDraftSummary | undefined>;
  done: Promise<FormDraftSummary | undefined>;
  resolve: (summary: FormDraftSummary | undefined) => void;
  reject: (error: unknown) => void;
  /** A caller holds its promise: a removal asked behind it does not call it off. */
  awaited?: boolean;
  /** Its failure is the page's to hear, once however many autosaves it stands for. */
  reported?: boolean;
  /** The later write to the same draft that landed while this one was out past its wait. */
  landedAfter?: DraftWrite;
}

/** The queue. One per element: it outlives a rebuilt runtime, whose saves wait for the last one's. */
export class DraftWrites {
  private waiting: DraftWrite[] = [];
  private going: DraftWrite | undefined;
  /** The writes no longer waited for, which may still land; in the order they went out. */
  private readonly overdue = new Set<DraftWrite>();
  private readonly failed: (error: unknown) => void;

  /** `failed` hears a save nobody awaits fail. */
  constructor(failed: (error: unknown) => void) {
    this.failed = failed;
  }

  /** Saves the runtime's draft; a failure goes to `failed`. */
  public autosave(runtime: FormRuntime, key: string): void {
    this.report(this.saving(runtime, key));
  }

  /** Saves the runtime's draft, and resolves with its summary. */
  public save(runtime: FormRuntime, key: string): Promise<FormDraftSummary> {
    const write = this.saving(runtime, key);
    write.awaited = true;
    return write.done as Promise<FormDraftSummary>;
  }

  /** Removes the draft, after a save still out; the autosaves waiting behind that one are called off. */
  public async clear(store: DraftStore, key: string): Promise<void> {
    this.waiting = this.waiting.filter((write) => write.key !== key || write.awaited === true);
    const removal = this.ask(key, async () => {
      await store.delete(key);
      return undefined;
    });
    removal.awaited = true;
    await removal.done;
  }

  /** The save of this draft last in line, when it has yet to go out: it takes the answers of then. Else a new one. */
  private saving(runtime: FormRuntime, key: string): DraftWrite {
    const last = this.waiting[this.waiting.length - 1];
    return last?.runtime === runtime && last.key === key ? last : this.ask(key, () => runtime.saveDraft(key), runtime);
  }

  private report(write: DraftWrite): void {
    if (!write.reported) {
      write.reported = true;
      write.done.catch(this.failed);
    }
  }

  private ask(key: string, run: DraftWrite["run"], runtime?: FormRuntime): DraftWrite {
    let resolve!: DraftWrite["resolve"];
    let reject!: DraftWrite["reject"];
    const done = new Promise<FormDraftSummary | undefined>((resolved, rejected) => {
      resolve = resolved;
      reject = rejected;
    });
    const write: DraftWrite = { key, run, runtime, done, resolve, reject };
    this.waiting.push(write);
    this.next();
    return write;
  }

  private next(): void {
    if (this.going) {
      return;
    }
    const write = this.waiting.shift();
    if (!write) {
      return;
    }
    this.going = write;
    const goOn = (): void => {
      if (this.going === write) {
        this.going = undefined;
        this.next();
      }
    };
    const timer = setTimeout(() => {
      this.overdue.add(write);
      goOn();
    }, DRAFT_WAIT_MS);
    void write
      .run()
      .then(
        (value) => {
          this.landed(write);
          write.resolve(value);
        },
        (error: unknown) => {
          this.overdue.delete(write);
          write.reject(error);
        }
      )
      .then(() => {
        clearTimeout(timer);
        goOn();
      });
  }

  /**
   * A write reached the store. One that did so past its wait may lie over a later write of the
   * same draft: that one is made again, unless another is on its way there.
   */
  private landed(write: DraftWrite): void {
    for (const earlier of this.overdue) {
      if (earlier === write) {
        break;
      }
      if (earlier.key === write.key) {
        earlier.landedAfter = write;
      }
    }
    const later = write.landedAfter;
    if (this.overdue.delete(write) && later && ![this.going, ...this.waiting].some((next) => next?.key === write.key)) {
      this.report(this.ask(later.key, later.run, later.runtime));
    }
  }
}
