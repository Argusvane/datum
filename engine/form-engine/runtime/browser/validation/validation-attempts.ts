/**
 * Which answers the person already tried to go on from: a submission begun, a Continue (a journey
 * page's, a steps container's scoped run, one entry's), the pages a restored journey had already
 * continued from. A committed answer is checked at once once it was tried
 * (`FormRuntime.validatePath`); before that, only when it already shows an error.
 */
import { inEntry } from "../answer-shapes.js";

/** One Continue scoped to a collection entry, with the components of its scope. */
interface EntryAttempt {
  entry: string;
  components?: ReadonlySet<string>;
}

/** The go-on attempts of one runtime, since it started or a draft replaced its answers. */
export class ValidationAttempts {
  /** Whether a submission has begun checking the answers: every field then counts as tried. */
  private submitted = false;
  /**
   * The components a Continue (a journey page's, a steps container's scoped run) has checked:
   * their fields count as tried, so they are checked as they are committed even before an
   * error shows.
   */
  private readonly components = new Set<string>();
  /**
   * The collection entries a Continue scoped to one entry has checked (`validate({ entry })`),
   * each with the components of its scope: their answers there count as tried, and the same
   * components' answers in the other entries do not.
   */
  private entries: EntryAttempt[] = [];
  /**
   * After a journey draft is restored, the components of the pages it had already continued from
   * (`completedPagesScope`): tried too, as if those Continues had been pressed in this session.
   */
  private onResume: ((componentId: string) => boolean) | undefined;

  /** Forgets every attempt: a draft's answers replace the ones they were about. */
  public reset(): void {
    this.submitted = false;
    this.components.clear();
    this.entries = [];
    this.onResume = undefined;
  }

  /** A submission began checking the answers. */
  public submitBegan(): void {
    this.submitted = true;
  }

  /** Whether a submission has begun: every answer counts as tried. */
  public get submitBegun(): boolean {
    return this.submitted;
  }

  /** A Continue checked `componentIds`. */
  public continuedFrom(componentIds: Iterable<string>): void {
    for (const componentId of componentIds) {
      this.components.add(componentId);
    }
  }

  /** A Continue scoped to the collection entry `entry` checked it (with `components`, only those). */
  public continuedFromEntry(entry: string, components?: ReadonlySet<string>): void {
    this.entries.push({ entry, ...(components ? { components } : {}) });
  }

  /** A restored journey's pages already continued from, as the components they hold. */
  public resumedFrom(completed: (componentId: string) => boolean): void {
    this.onResume = completed;
  }

  /** Drops the entry attempts on `collectionPath`: an entry names a row by its place, which no longer holds the same row. */
  public dropEntriesOf(collectionPath: string): void {
    this.entries = this.entries.filter((attempt) => !attempt.entry.startsWith(`${collectionPath}[`));
  }

  /** Whether the answer at `key`, of the component `owner`, was tried by a Continue. */
  public covers(key: string, owner: string | undefined): boolean {
    return (
      (owner !== undefined && (this.components.has(owner) || this.onResume?.(owner) === true)) ||
      this.entries.some(
        (attempt) =>
          inEntry(key, attempt.entry) &&
          (attempt.components === undefined || (owner !== undefined && attempt.components.has(owner)))
      )
    );
  }
}
