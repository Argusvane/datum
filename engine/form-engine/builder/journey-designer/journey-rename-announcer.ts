/**
 * The Journeys mode's word to the builder's shell that a page or a journey took another id
 * (`builder-journey-rename`), so the form's tests follow it without any host code. A journey
 * renamed before the mode had a root to tell (a host's `replaceJourney` before the Journeys
 * workspace was first opened) waits for `activate`.
 */
import type { BuilderModeContext } from "../web-component/shell/builder-modes.js";

/** What the announcer reads of the mode. */
export interface JourneyRenameHost {
  /** The shell the mode is on, while it is active. */
  context(): BuilderModeContext | undefined;
  /** The journeys listed, by id, in order. */
  journeyIds(): readonly string[];
}

/** Tells the shell of page and journey renames, holding journey renames made before it had a root. */
export class JourneyRenameAnnouncer {
  private readonly host: JourneyRenameHost;
  /** Journey renames made before the mode had a root to tell; see {@link announce}. */
  private pendingRenames: Array<{ journeyId: string; from: string; to: string }> = [];

  constructor(host: JourneyRenameHost) {
    this.host = host;
  }

  /**
   * Tells the builder's shell a page or a journey took another id, so the form's
   * tests follow it without any host code: a bubbling, composed event on the root the mode already
   * uses for `builder-open-mode`. `onChange` keeps its own detail for hosts (`datum-journey-change`);
   * this is the shell's channel, because the `onChange` callback is the host's, not the shell's.
   */
  public announce(kind: "page" | "journey", journeyId: string, from: string, to: string): void {
    const root = this.host.context()?.root;
    if (typeof root?.dispatchEvent === "function") {
      root.dispatchEvent(
        new CustomEvent("builder-journey-rename", {
          bubbles: true,
          composed: true,
          detail: { kind, journeyId, from, to }
        })
      );
    } else if (kind === "journey") {
      // A host's `replaceJourney` before the Journeys workspace was first opened: the shell's root
      // is not known yet, so the rename waits for `activate`. Page ids change only in the
      // designer, which runs with the mode active. A rename of a renamed journey goes on from the first one's old id.
      const chained = this.pendingRenames.find((renamed) => renamed.to === from);
      if (chained) {
        chained.journeyId = journeyId;
        chained.to = to;
      } else {
        this.pendingRenames.push({ journeyId, from, to });
      }
    }
  }

  /**
   * Tells the shell the journey renames that waited for a root, each only while it still holds
   * (the new id listed, the old one gone): another form opened since has journeys of its own.
   */
  public announcePending(): void {
    const pending = this.pendingRenames;
    if (pending.length === 0) {
      return;
    }
    this.pendingRenames = [];
    const ids = this.host.journeyIds();
    for (const renamed of pending) {
      if (ids.includes(renamed.to) && !ids.includes(renamed.from)) {
        this.announce("journey", renamed.journeyId, renamed.from, renamed.to);
      }
    }
  }
}
