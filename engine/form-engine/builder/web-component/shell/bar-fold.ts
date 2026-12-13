/**
 * The bar's workspaces fold into their menu when they do not fit, measured rather than at one
 * width. A shell under 1280px folds them by a container query (shell-styles.ts), which also
 * holds until this first measures; above it a designer's bar carries more than the form's
 * (Back, the layout's name and chips, Preview PDF) and a page may add its own controls, so
 * seven tabs that fit beside the form's bar at 1280 run out of room beside a designer's at 1440.
 *
 * Folded when the tabs overflow their pill, when the document's chips (PDF layout, Default) are
 * cut, or when its name is cut to under NAME_ROOM: the name is what the author is editing, and a
 * menu in the tabs' place gives it and its chips room. Then, folded or not, crowded when any
 * of its controls is drawn over another (the end's over the workspaces' menu, Back over undo):
 * the end wraps. Read off the controls as drawn, not the columns' scroll widths, which count the
 * menus and tooltips that hang outside them on purpose.
 * Measured unfolded and folded again in the same frame, so nothing is painted in between, and
 * again whenever the bar, its leading column or its end changes size or what it holds.
 * A phone has no tabs on its bar: nothing here.
 */
import type { ShellInternals } from "./shell-internals.js";

/** The least the document's name keeps before the tabs fold to give it more. */
const NAME_ROOM = 160;
export const BAR_FOLDED = "data-tabs-folded";
export const BAR_CROWDED = "data-bar-crowded";

interface Watch {
  frame: number | undefined;
  resize: ResizeObserver;
  mutation: MutationObserver;
  bar: HTMLElement;
  onSlotChange: () => void;
}

const watches = new WeakMap<ShellInternals, Watch>();

/** Folds or unfolds the workspaces now, by measuring them unfolded. */
export function syncBarFold(shell: ShellInternals): void {
  const bar = shell.wrapEl.querySelector<HTMLElement>("[data-shell=bar]");
  if (!bar) {
    return;
  }
  bar.removeAttribute(BAR_FOLDED);
  bar.removeAttribute(BAR_CROWDED);
  if (shell.wrapEl.hasAttribute("data-phone")) {
    return;
  }
  const cut = (element: HTMLElement | null): boolean =>
    element !== null && element.scrollWidth > element.clientWidth + 1;
  const tabs = bar.querySelector<HTMLElement>(".workspace-tabs");
  // Folded by the container query already (under 1280px), or not drawn: nothing to fold.
  if (tabs && getComputedStyle(tabs).display !== "none") {
    const name = bar.querySelector<HTMLElement>(".document-face-name");
    const nameCut = name !== null && cut(name) && name.clientWidth < NAME_ROOM;
    const chipCut = [...bar.querySelectorAll<HTMLElement>(".document-face-type, .document-face-badge")].some(cut);
    bar.toggleAttribute(BAR_FOLDED, cut(tabs) || nameCut || chipCut);
  }
  bar.toggleAttribute(BAR_CROWDED, controlsOverlap(bar));
}

/** The bar's own controls and a page's, as drawn: not a menu's items, which hang under the bar. */
const CONTROLS = "button, select, input, [data-save-cue]";

/** Whether any two controls on the bar are drawn over each other. */
function controlsOverlap(bar: HTMLElement): boolean {
  const slotted = [...bar.querySelectorAll("slot")].flatMap((slot) => slot.assignedElements({ flatten: true }));
  const drawn = [...bar.querySelectorAll<HTMLElement>(CONTROLS), ...slotted]
    .filter((control) => !control.closest("[role=menu], .file-menu, .document-menu"))
    .map((control) => ({ control, box: control.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0 && box.height > 0);
  return drawn.some(({ control, box }, at) =>
    drawn.slice(at + 1).some(
      (other) =>
        // One inside the other in the markup (a control in the document's face) is drawn as one.
        !control.contains(other.control) &&
        !other.control.contains(control) &&
        box.left < other.box.right - 1 &&
        other.box.left < box.right - 1 &&
        box.top < other.box.bottom - 1 &&
        other.box.top < box.bottom - 1
    )
  );
}

function queue(shell: ShellInternals, watch: Watch): void {
  if (watch.frame !== undefined) {
    return;
  }
  watch.frame = requestAnimationFrame(() => {
    watch.frame = undefined;
    syncBarFold(shell);
  });
}

/** Watches the bar so the fold follows it; jsdom has no ResizeObserver, and the container query stands alone there. */
export function watchBarFold(shell: ShellInternals): void {
  unwatchBarFold(shell);
  const bar = shell.wrapEl.querySelector<HTMLElement>("[data-shell=bar]");
  if (!bar || typeof ResizeObserver !== "function" || typeof MutationObserver !== "function") {
    return;
  }
  const watch: Watch = {
    frame: undefined,
    resize: new ResizeObserver(() => queue(shell, watch)),
    mutation: new MutationObserver(() => queue(shell, watch)),
    bar,
    onSlotChange: () => queue(shell, watch)
  };
  for (const part of [bar, bar.querySelector("[data-bar-lead]"), bar.querySelector(".bar-end")]) {
    if (part) {
      watch.resize.observe(part);
    }
  }
  // What the bar holds: a workspace's own controls shown or hidden, the document's name, a page's slotted controls.
  watch.mutation.observe(bar, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["hidden", "class"]
  });
  bar.addEventListener("slotchange", watch.onSlotChange);
  watches.set(shell, watch);
  syncBarFold(shell);
}

export function unwatchBarFold(shell: ShellInternals): void {
  const watch = watches.get(shell);
  if (!watch) {
    return;
  }
  watch.resize.disconnect();
  watch.mutation.disconnect();
  watch.bar.removeEventListener("slotchange", watch.onSlotChange);
  if (watch.frame !== undefined) {
    cancelAnimationFrame(watch.frame);
  }
  watches.delete(shell);
}
