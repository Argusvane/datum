/**
 * Focus that fell to the page: a repaint or a switch took away what held it, the click landed on
 * nothing that takes focus, or the browser gives a clicked button none (Safari). The builder hears
 * Ctrl+K and Ctrl+S on its own element, so with focus on the page's body neither is heard.
 *
 * After a click in the builder that leaves focus on the body, focus rests on the shell's wrap. The
 * wrap can take focus only while it holds it: were it always focusable, a press on a button Safari
 * does not focus would move focus to the wrap before the click, and a menu that closes when focus
 * leaves it would be gone before its item was clicked. Focus on a control, the page's or the
 * builder's, is never moved.
 */
import { isRendered } from "../shared/rendered.js";
import { focusRests, RESTING_FOCUS } from "../shared/resting-focus.js";
import { hold, shellDom } from "./held-facts.js";
import { returnFocus } from "./phone-tier.js";
import type { ShellInternals } from "./shell-internals.js";

/**
 * Runs `then` if focus is on nothing once what just happened is drawn: a browser takes focus from
 * a control that is no longer drawn only as it draws the page.
 */
function onceFallen(shell: ShellInternals, then: () => void): void {
  const ticket = hold(shellDom(shell));
  const look = (): void => {
    if (ticket() && (document.activeElement === null || document.activeElement === document.body)) {
      then();
    }
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => setTimeout(look, 0));
  } else {
    setTimeout(look, 0);
  }
}

/** Lets `element` hold focus until it leaves, marked `mark` meanwhile, and gives it focus. Nothing scrolls. */
function lendFocus(element: HTMLElement, mark?: string): void {
  const marks = [...(mark ? [mark] : []), ...(element.hasAttribute("tabindex") ? [] : ["tabindex"])];
  for (const name of marks) {
    element.setAttribute(name, name === "tabindex" ? "-1" : "");
  }
  const giveBack = (): void => {
    // The window losing focus is a blur too: the element is still the one that has it.
    if ((element.getRootNode() as Document | ShadowRoot).activeElement === element) {
      return;
    }
    element.removeEventListener("blur", giveBack);
    for (const name of marks) {
      element.removeAttribute(name);
    }
  };
  element.addEventListener("blur", giveBack);
  element.focus({ preventScroll: true });
  // It could not take focus (a dialog of the page's keeps it): nothing is lent.
  giveBack();
}

/** Whether `node` is the builder's own markup, not what the page slots into it. */
function ofShell(shell: ShellInternals, node: EventTarget): node is HTMLElement {
  if (!(node instanceof HTMLElement)) {
    return false;
  }
  let root = node.getRootNode();
  while (root !== shell.rootNode && root instanceof ShadowRoot) {
    root = root.host.getRootNode();
  }
  return root === shell.rootNode;
}

/** What the last click in each builder was on, by its wrap: where Tab goes on from while focus rests there. */
const clickedOn = new WeakMap<HTMLElement, readonly EventTarget[]>();

/** After a click in the builder: focus left on the page's body rests on the wrap. */
export function restFallenFocus(shell: ShellInternals, event: Event): void {
  clickedOn.set(shell.wrapEl, event.composedPath());
  onceFallen(shell, () => {
    // Text just selected by a drag stays selected: Safari drops it as focus moves.
    if (String(getSelection()) === "") {
      lendFocus(shell.wrapEl, RESTING_FOCUS);
    }
  });
}

/**
 * Tab while focus rests on the wrap goes on from the click, as it does with focus on the page's
 * body, not from the start of the bar: focus goes to what is left of what was clicked, and the
 * browser moves on from there.
 */
export function tabFromRest(shell: ShellInternals, event: KeyboardEvent): void {
  if (event.key !== "Tab" || !focusRests(event.target as Element | null)) {
    return;
  }
  const place = clickedOn.get(shell.wrapEl)?.find((node) => ofShell(shell, node) && isRendered(node));
  if (place && place !== shell.wrapEl) {
    lendFocus(place as HTMLElement);
  }
}

/**
 * Focus that falls as the workspace changes, with the control the command palette was opened from
 * or with a dialog that closed, goes to the workspace's tab, or to the control in the tabs' place.
 */
export function rescueFallenFocus(shell: ShellInternals): void {
  onceFallen(shell, () => returnFocus(shell, undefined));
}
