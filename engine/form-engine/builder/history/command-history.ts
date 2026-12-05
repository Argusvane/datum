export interface BuilderCommand {
  id: string;
  execute(): void;
  undo(): void;
  /**
   * Whether this entry, atop the history, takes `command` (already run) as one more of its parts
   * instead of the history making it an entry of its own (see `RenameStep`). Absent: never.
   */
  absorb?(command: BuilderCommand): boolean;
}

/** The most undo steps a history keeps; past it the oldest step is dropped (each may hold whole snapshots). */
export const MAX_UNDO_STEPS = 200;

export class CommandHistory {
  private readonly done: BuilderCommand[] = [];
  private readonly undone: BuilderCommand[] = [];
  /** An entry below the top offered the commands run meanwhile in its place ({@link offerTo}). */
  private offered: BuilderCommand | undefined;

  /** `limit`: the most steps kept on the undo side (default {@link MAX_UNDO_STEPS}). */
  constructor(private readonly limit: number = MAX_UNDO_STEPS) {}

  public peekUndo(): BuilderCommand | undefined {
    return this.done[this.done.length - 1];
  }

  public peekRedo(): BuilderCommand | undefined {
    return this.undone[this.undone.length - 1];
  }

  public execute(command: BuilderCommand): void {
    command.execute();
    // A part of the step atop the history (or of the entry offered it) is no entry of its own, so what can be redone stays.
    if ((this.offered ?? this.done[this.done.length - 1])?.absorb?.(command)) {
      return;
    }
    // New commands invalidate redo history by design.
    this.undone.length = 0;
    this.done.push(command);
    if (this.done.length > this.limit) {
      this.done.splice(0, this.done.length - this.limit);
    }
  }

  /**
   * Undoes the last entry. One whose undo fails (it leaves the tree as it was) takes every
   * entry before it along: each of them was made from after it, so none can be undone now.
   * What can be redone stays. The error is the caller's to say.
   */
  public undo(): void {
    this.step(this.done, this.undone, 2);
  }

  /** Redoes the next entry; one that fails takes every entry after it along, as {@link undo} does. */
  public redo(): void {
    this.step(this.undone, this.done, 1);
  }

  /** Takes the entry atop `from` onto `to`; `leaving`: the side of it the tree leaves (2 undone, 1 redone). */
  private step(from: BuilderCommand[], to: BuilderCommand[], leaving: 1 | 2): void {
    const command = from.pop();
    if (!command) {
      return;
    }

    try {
      if (leaving === 2) {
        command.undo();
      } else {
        command.execute();
      }
    } catch (error) {
      from.length = 0;
      throw error;
    }
    to.push(command);
  }

  /** Ends the redo side, as a new entry would, with no entry made, when it holds an entry `holding` picks; whether it did. */
  public dropRedo(holding: (entry: object) => boolean): boolean {
    const drop = this.undone.some(holding);
    if (drop) {
      this.undone.length = 0;
    }
    return drop;
  }

  /** The entries made after `entry` and not undone, oldest first; `undefined` when `entry` is not on the undo side. */
  public entriesAfter(entry: object): readonly BuilderCommand[] | undefined {
    const at = this.done.indexOf(entry as BuilderCommand);
    return at < 0 ? undefined : this.done.slice(at + 1);
  }

  /**
   * Runs `run` with `entry`, on the undo side, offered the commands run meanwhile in the top's
   * place: what it absorbs is a part of it, what it refuses an entry of its own as ever.
   */
  public offerTo<T>(entry: object, run: () => T): T {
    const before = this.offered;
    this.offered = this.done.includes(entry as BuilderCommand) ? (entry as BuilderCommand) : before;
    try {
      return run();
    } finally {
      this.offered = before;
    }
  }

  public canUndo(): boolean {
    return this.done.length > 0;
  }

  public canRedo(): boolean {
    return this.undone.length > 0;
  }
}
