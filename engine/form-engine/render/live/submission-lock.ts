/**
 * The lock a mounted form holds while a submission is in flight: its fields and containers are
 * `inert`, and what had focus when the lock came gets it back when the lock lifts, unless
 * something took focus meanwhile. One per mount (mount.ts).
 */

export interface SubmissionLock {
  /** Before a draw that will lock the form: remembers what has focus, which the lock takes away. */
  beforeDraw(): void;
  apply(form: HTMLFormElement | null, on: boolean): void;
}

export function createSubmissionLock(root: ShadowRoot, focusField: (key: string) => boolean): SubmissionLock {
  /** The form's body was locked (`inert`) by the last draw. */
  let locked = false;
  /** What had focus when the lock came, put back when it lifts unless something took focus meanwhile. */
  let lockedFocus: { element: HTMLElement; key: string | null } | undefined;

  function beforeDraw(): void {
    if (locked) {
      return;
    }
    const active = root.activeElement;
    lockedFocus =
      active instanceof HTMLElement
        ? { element: active, key: active.closest("[data-instance]")?.getAttribute("data-instance") ?? null }
        : undefined;
  }

  /**
   * A submission in flight locks the body: `inert` on every field and container the
   * form holds at its top level takes them out of focus and pointer reach (the header and footer
   * regions lock themselves). Lifted, focus goes back to the control that had it when the lock
   * came, unless something took it meanwhile (the first error, a notice).
   */
  function apply(form: HTMLFormElement | null, on: boolean): void {
    if (form) {
      for (const child of Array.from(form.children)) {
        if (child.matches(".datum-live-field, .datum-live-container, .datum-live-unknown")) {
          child.toggleAttribute("inert", on);
        }
      }
    }
    const lifted = locked && !on;
    const snapshot = lockedFocus;
    locked = on;
    if (!lifted) {
      return;
    }
    lockedFocus = undefined;
    if (snapshot === undefined || focusTakenMeanwhile()) {
      return;
    }
    if (snapshot.element.isConnected) {
      snapshot.element.focus();
      // A design system's component that does not delegate focus takes none itself: its field's focus target does.
      if (root.activeElement === null && snapshot.key !== null) {
        focusField(snapshot.key);
      }
    } else if (snapshot.key !== null) {
      focusField(snapshot.key);
    }
  }

  /**
   * Something has focus that the person or the page put there while the lock held: an element in
   * the form (the first error, a notice) or one elsewhere on the page. Focus left on the page's
   * body, or on this form's host with nothing in it focused (where the lock left it), is no one's.
   */
  function focusTakenMeanwhile(): boolean {
    if (root.activeElement !== null) {
      return true;
    }
    const owner = root.host.ownerDocument;
    let active: Element | null = owner.activeElement;
    // Down through the shadow roots the focus is in, to the element that has it.
    while (active !== null && active !== root.host) {
      const inner: Element | null | undefined = active.shadowRoot?.activeElement;
      if (inner === null || inner === undefined) {
        break;
      }
      active = inner;
    }
    return active !== null && active !== owner.body && active !== owner.documentElement && active !== root.host;
  }

  return { beforeDraw, apply };
}
