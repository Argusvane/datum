/**
 * A move of focus the Journeys mode follows (WCAG 2.4.3): after a deletion in the Step view, a
 * new journey made from the add popover, or a finding's "fill" fix, focus that fell with what held
 * it is put on what took its place once the canvas or the inspector has drawn it. One move at a
 * time: a later one takes over, and leaving the workspace or disposing of the mode stops it.
 */
import { deepActiveElement } from "../deep-active-element.js";

/** What the follower reads of the mode. */
export interface FocusFollowerHost {
  /** The shell's root while the mode is on it: nothing is placed once it is off the page. */
  root(): ShadowRoot | undefined;
  disposed(): boolean;
}

/** Follows one move of focus at a time through the paints that come after it. */
export class FocusFollower {
  private readonly host: FocusFollowerHost;
  /** The next look of the move of focus being followed ({@link follow}). */
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: FocusFollowerHost) {
    this.host = host;
  }

  /**
   * Puts focus on `target` (focusable from script) once it has `fallen` — handed the deepest
   * focused element, `null` when focus is on the page itself — and follows it through the paints
   * that come for a moment after (`ticks` × 25 ms). Never taken from wherever the author has put
   * it meanwhile, nor by an earlier call's once another is made.
   */
  public follow(
    fallen: (active: Element | null) => boolean,
    target: () => HTMLElement | null | undefined,
    ticks = 40
  ): void {
    if (typeof document === "undefined") {
      return;
    }
    this.stop();
    let tick = 0;
    const deepActive = (): Element | null => {
      const active = deepActiveElement();
      return active === document.body ? null : active;
    };
    const step = (): void => {
      this.timer = undefined;
      // Nothing is placed for a mode disposed of, nor once the builder is off the page, whose
      // document may be gone with it.
      const root = this.host.root();
      if (this.host.disposed() || typeof document === "undefined" || root?.isConnected === false) {
        return;
      }
      const found = fallen(deepActive()) ? target() : undefined;
      if (found) {
        if (!found.hasAttribute("tabindex")) {
          found.tabIndex = -1;
        }
        found.focus();
      }
      if ((tick += 1) < ticks) {
        this.timer = setTimeout(step, 25);
      }
    };
    this.timer = setTimeout(step, 0);
  }

  /** Stops the move of focus being followed, if any ({@link follow}). */
  public stop(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
