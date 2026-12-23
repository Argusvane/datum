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

/** Lets `element` hold focus until it leaves, marked `mark` meanwhile, and gives it focus. Nothing scrolls, no ring is drawn. */
function lendFocus(element: HTMLElement, mark?: string): void {
  const marks = [...(mark ? [mark] : []), ...(element.hasAttribute("tabindex") ? [] : ["tabindex"])];
  for (const name of marks) {
    element.setAttribute(name, name === "tabindex" ? "-1" : "");
  }
  const { outline } = element.style;
  element.style.outline = "none";
  const giveBack = (): void => {
    // The window losing focus is a blur too: the element is still the one that has it.
    if ((element.getRootNode() as Document | ShadowRoot).activeElement === element) {
      return;
    }
    element.removeEventListener("blur", giveBack);
    for (const name of marks) {
      element.removeAttribute(name);
    }
    element.style.outline = outline;
    if (!element.getAttribute("style")) {
      element.removeAttribute("style");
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

/** What the last click in each builder was on, by its wrap: where Tab goes on from, and what the scrolling keys scroll, while focus rests there. */
const clickedOn = new WeakMap<HTMLElement, readonly EventTarget[]>();

/** Focus on nothing rests on the wrap. */
function rest(shell: ShellInternals): void {
  lendFocus(shell.wrapEl, RESTING_FOCUS);
}

/** After a click in the builder: focus left on the page's body rests on the wrap. */
export function restFallenFocus(shell: ShellInternals, event: Event): void {
  clickedOn.set(shell.wrapEl, event.composedPath());
  onceFallen(shell, () => {
    // Text just selected by a drag stays selected: Safari drops it as focus moves.
    if (String(getSelection()) === "") {
      rest(shell);
    }
  });
}

/** The keys that scroll what has focus, by the direction they scroll it. */
const SCROLL_KEYS: Readonly<Partial<Record<string, "across" | "down">>> = {
  ArrowDown: "down",
  ArrowUp: "down",
  PageDown: "down",
  PageUp: "down",
  Home: "down",
  End: "down",
  " ": "down",
  ArrowLeft: "across",
  ArrowRight: "across"
};

/** Whether `node` is drawn as a box with more in it than it shows, that a person can scroll in that direction. */
function scrolls(node: EventTarget, direction: "across" | "down"): node is HTMLElement {
  if (!(node instanceof HTMLElement) || !isRendered(node)) {
    return false;
  }
  const { overflowX, overflowY } = getComputedStyle(node);
  return direction === "down"
    ? node.scrollHeight > node.clientHeight && /auto|scroll/.test(overflowY)
    : node.scrollWidth > node.clientWidth && /auto|scroll/.test(overflowX);
}

/**
 * What the keyboard does from what was clicked, while focus rests on the wrap, it does as it would
 * with focus on the page's body: Tab goes on from there, and the scrolling keys scroll it.
 */
export function keyFromRest(shell: ShellInternals, event: KeyboardEvent): void {
  if (event.defaultPrevented || !focusRests(event.target as Element | null)) {
    return;
  }
  const direction = SCROLL_KEYS[event.key];
  if (event.key === "Tab") {
    tabFromRest(shell);
  } else if (direction) {
    scrollFromRest(shell, direction);
  }
}

/**
 * The browser scrolls the box around what has focus, and the wrap is around every box of the
 * builder's: the nearest one around the click has focus while the key is down. The box, not what was
 * clicked: Space would press a button Safari gave no focus.
 */
function scrollFromRest(shell: ShellInternals, direction: "across" | "down"): void {
  const path = clickedOn.get(shell.wrapEl) ?? [];
  const box = path.slice(0, Math.max(0, path.indexOf(shell.wrapEl))).find((node) => scrolls(node, direction));
  if (!box) {
    return;
  }
  const lent = new AbortController();
  box.addEventListener("blur", () => lent.abort(), { signal: lent.signal });
  // Back at rest once the key is up: on the box, the panel around it would hear Enter and Escape.
  box.addEventListener(
    "keyup",
    (event) => {
      if (event.composedPath()[0] === box) {
        rest(shell);
      }
    },
    { signal: lent.signal }
  );
  lendFocus(box as HTMLElement);
}

/** Tab goes on from the click, not from the start of the bar: focus goes to what is left of what was clicked, and the browser moves on from there. */
function tabFromRest(shell: ShellInternals): void {
  const place = clickedOn.get(shell.wrapEl)?.find((node) => ofShell(shell, node) && isRendered(node));
  if (place && place !== shell.wrapEl) {
    lendFocus(place as HTMLElement);
  }
}

/**
 * Focus that falls as the workspace changes, with the control the command palette was opened from
 * or with a dialog that closed, goes to the workspace's tab, or to the control in the tabs' place.
 * Focus that rested before (`rested`) rests again, if the workspace is still the one on the page.
 */
export function rescueFallenFocus(shell: ShellInternals, rested = false): void {
  const workspace = shell.workspaceValue;
  onceFallen(shell, () => {
    if (rested && shell.workspaceValue === workspace) {
      rest(shell);
    } else {
      returnFocus(shell, undefined);
    }
  });
}
