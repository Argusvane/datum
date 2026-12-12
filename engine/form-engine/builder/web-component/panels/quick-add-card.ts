/**
 * The canvas's quick add, its card: a lazy chunk (canvas-quick-add.ts loads it on the first press
 * of a +). The + on a component's bottom edge (drawn by canvas-hooks.ts) opens a small card under it. The card has a filter, the common types that fit after that component,
 * All components, and a line saying where the new one goes. A type picked there is added
 * straight after the component, in its slot, through the unsaved-edits guard, as Add and the
 * command palette add after the selection.
 *
 * Only the types that fit after the component are offered (`fitsAfter`): `addAfter` puts a type
 * that does not fit at the form's end, and a card that said "Goes after Email" must not do that.
 *
 * The + is a pointer's way in, out of the Tab order as the drag grip is: a keyboard adds with
 * Add or the command palette, after the selection. The card itself is all keyboard: the filter
 * takes focus, Down goes to the types, the arrows move among them, Escape closes it.
 */
import type { BuilderComponentType } from "../../controller/controller-types.js";
import type { IconSet } from "../../../render/icons/icon-set.js";
import { rootStyleMarkup } from "../../../render/web-component/root-styles.js";
import { esc, paletteIconHtml } from "../shared/markup.js";
import { readingOrder } from "./canvas-selection.js";
import type { CanvasInternals } from "./canvas-shared.js";

/** The types the card shows before anything is typed, most used first: the ones that fit, in this order. */
export const QUICK_ADD_ORDER: readonly string[] = [
  "text",
  "textarea",
  "number",
  "date",
  "select",
  "radio",
  "checkboxes",
  "checkbox",
  "file"
];

/** How many types the card shows: a grid of three across, two rows unfiltered and three filtered. */
export const QUICK_ADD_SIZE = 6;
const QUICK_ADD_FILTERED_SIZE = 9;
const QUICK_ADD_COLUMNS = 3;

interface OpenCard {
  afterId: string;
  card: HTMLElement;
  anchor: HTMLElement;
  icons: IconSet;
  fitting: BuilderComponentType[];
  unbind?: () => void;
}

const opened = new WeakMap<CanvasInternals, OpenCard>();

const QUICK_ADD_STYLES = `
  /*
   * The card: under the + it opened from, over the sheet. The
   * filter, the types three across, then All components and where the new one goes.
   */
  .quick-add {
    position: absolute; z-index: var(--db-z-popover); width: min(320px, calc(100% - 16px)); box-sizing: border-box;
    display: flex; flex-direction: column; gap: var(--db-space-2); padding: var(--db-space-3);
    background: var(--db-surface); color: var(--db-ink); font-family: var(--db-font); font-size: var(--db-text-sm);
    border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-lg); box-shadow: var(--db-shadow-overlay);
  }
  .quick-add-filter {
    block-size: 36px; padding: 0 var(--db-space-3); font: inherit; font-size: var(--db-text-base); color: var(--db-ink);
    background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-input); border-radius: var(--db-radius-md);
  }
  .quick-add-filter:focus-visible { outline: 2px solid var(--db-focus); outline-offset: 1px; }
  .quick-add-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--db-space-1); }
  .quick-add-grid:empty { display: none; }
  .quick-add-type {
    min-block-size: 60px; padding: var(--db-space-1); display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: var(--db-space-1); font: inherit; font-size: var(--db-text-xs); font-weight: 500; color: var(--db-ink); cursor: pointer;
    background: var(--db-surface); border: var(--db-border-w) solid var(--db-line-card); border-radius: var(--db-radius-md);
  }
  .quick-add-type:hover { background: var(--db-surface-hover); }
  .quick-add-type:focus-visible { outline: 2px solid var(--db-focus); outline-offset: 1px; }
  .quick-add-type .palette-icon {
    flex: none; pointer-events: none; display: inline-flex; align-items: center; justify-content: center;
    inline-size: 28px; block-size: 28px; border-radius: var(--db-radius-sm); background: var(--db-accent-soft); color: var(--db-accent-text);
  }
  .quick-add-label { max-inline-size: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; pointer-events: none; }
  .quick-add-none { margin: 0; color: var(--db-ink-muted); }
  .quick-add-none[hidden] { display: none; }
  .quick-add-foot {
    display: flex; align-items: center; justify-content: space-between; gap: var(--db-space-2);
    padding-block-start: var(--db-space-2); border-block-start: var(--db-border-w) solid var(--db-line-divider); color: var(--db-ink-muted);
  }
  .quick-add-all {
    flex: none; padding: 0; border: 0; background: transparent; font: inherit; font-weight: 500; color: var(--db-accent-text); cursor: pointer;
  }
  .quick-add-all:hover { text-decoration: underline; }
  .quick-add-all:focus-visible { outline: 2px solid var(--db-focus); outline-offset: 2px; border-radius: var(--db-radius-xs); }
  .quick-add-where { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: end; }
`;

/** Whether the card is open on this canvas. */
export function quickAddOpen(canvas: CanvasInternals): boolean {
  return opened.has(canvas);
}

/** A press on the +: opens the card for that component, or closes it when it is already open for it. */
export function toggleQuickAdd(canvas: CanvasInternals, afterId: string, anchor: HTMLElement, icons: IconSet): void {
  if (opened.get(canvas)?.afterId === afterId) {
    closeQuickAdd(canvas, true);
    return;
  }
  openQuickAdd(canvas, afterId, anchor, icons);
}

/** The types that can go straight after `afterId`, as the palette lists them. */
function fittingTypes(canvas: CanvasInternals, afterId: string): BuilderComponentType[] {
  const controller = canvas.ctrl;
  if (!controller) {
    return [];
  }
  return controller
    .offeredTypes()
    .filter((entry) => entry.type !== "form" && controller.fitsAfter(afterId, entry.type));
}

/** What the grid shows for `query`: the common types first, unfiltered; the matches, filtered. */
export function quickAddShown(fitting: readonly BuilderComponentType[], query: string): BuilderComponentType[] {
  const needle = query.trim().toLowerCase();
  if (needle !== "") {
    return fitting
      .filter((entry) => entry.label.toLowerCase().includes(needle) || entry.type.toLowerCase().includes(needle))
      .slice(0, QUICK_ADD_FILTERED_SIZE);
  }
  const common = QUICK_ADD_ORDER.map((type) => fitting.find((entry) => entry.type === type)).filter(
    (entry): entry is BuilderComponentType => entry !== undefined
  );
  // A slot that takes few of the common types (a PDF layout's, a journey step's) shows its own first ones.
  const rest = fitting.filter((entry) => !common.includes(entry));
  return [...common, ...rest].slice(0, QUICK_ADD_SIZE);
}

function openQuickAdd(canvas: CanvasInternals, afterId: string, anchor: HTMLElement, icons: IconSet): void {
  closeQuickAdd(canvas, false);
  const pane = canvas.root.querySelector<HTMLElement>(".panel--canvas");
  const controller = canvas.ctrl;
  if (!pane || !controller) {
    return;
  }
  const t = (key: Parameters<typeof canvas.words.text>[0], params?: Record<string, string | number>): string =>
    esc(canvas.words.text(key, params));
  const name = readingOrder(controller.canvasTreeView()).find((entry) => entry.id === afterId)?.label || afterId;
  const card = document.createElement("div");
  card.className = "quick-add";
  card.dataset.quickAdd = "";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", canvas.words.text("canvas.quickAdd.dialog"));
  card.innerHTML = `${rootStyleMarkup(canvas.root, "quick-add", QUICK_ADD_STYLES)}<input type="search" class="quick-add-filter" data-quick-add-filter aria-label="${t("canvas.quickAdd.filter")}" placeholder="${t("canvas.quickAdd.filter")}…" autocomplete="off" spellcheck="false">
    <div class="quick-add-grid" role="group" aria-label="${t("canvas.quickAdd.dialog")}" data-quick-add-list></div>
    <p class="quick-add-none" data-quick-add-none hidden>${t("canvas.quickAdd.none")}</p>
    <div class="quick-add-foot">${
      canvas.hasAttribute("data-quick-add-all-off")
        ? ""
        : `<button type="button" class="quick-add-all" data-quick-add-all>${t("canvas.quickAdd.all")}</button>`
    }<span class="quick-add-where">${t("canvas.quickAdd.after", { name })}</span></div>`;
  pane.append(card);
  const state: OpenCard = { afterId, card, anchor, icons, fitting: fittingTypes(canvas, afterId) };
  opened.set(canvas, state);
  anchor.setAttribute("aria-expanded", "true");
  fill(state, "");
  place(pane, card, anchor);
  card.addEventListener("input", () => fill(state, filterOf(card).value));
  card.addEventListener("keydown", (event) => onKey(canvas, state, event));
  card.addEventListener("click", (event) => onClick(canvas, state, event));
  // Scrolling the page or panning the sheet moves the + from under the card: the card goes.
  const page = canvas.root.querySelector<HTMLElement>(".canvas-page");
  const onScroll = (): void => {
    if (opened.get(canvas) === state) {
      closeQuickAdd(canvas, false);
    }
  };
  page?.addEventListener("scroll", onScroll, { once: true, passive: true });
  state.unbind = () => page?.removeEventListener("scroll", onScroll);
  card.addEventListener("focusout", (event) => {
    const next = event.relatedTarget as Node | null;
    // Focus moving within the card, or back to the + (whose click toggles), keeps it open.
    if (next && (card.contains(next) || next === anchor)) {
      return;
    }
    if (opened.get(canvas) === state) {
      closeQuickAdd(canvas, false);
    }
  });
  filterOf(card).focus({ preventScroll: true });
}

/**
 * After the canvas draws: the card stays while its component is still in the form and drawn
 * where the + was; it goes when the form is tried, the component is gone, or the + was drawn anew.
 */
export function syncQuickAdd(canvas: CanvasInternals): void {
  const state = opened.get(canvas);
  if (!state) {
    return;
  }
  if (canvas.previewingValue || !state.anchor.isConnected || canvas.ctrl?.parentOf(state.afterId) === undefined) {
    closeQuickAdd(canvas, false);
  }
}

/** Puts the card away; `restoreFocus` returns focus to the canvas page, where the keyboard was. */
export function closeQuickAdd(canvas: CanvasInternals, restoreFocus: boolean): void {
  const state = opened.get(canvas);
  if (!state) {
    return;
  }
  opened.delete(canvas);
  state.unbind?.();
  state.anchor.removeAttribute("aria-expanded");
  state.card.remove();
  if (restoreFocus) {
    canvas.root.querySelector<HTMLElement>(".canvas-page")?.focus({ preventScroll: true });
  }
}

function filterOf(card: HTMLElement): HTMLInputElement {
  return card.querySelector<HTMLInputElement>("[data-quick-add-filter]")!;
}

function typeButtons(card: HTMLElement): HTMLButtonElement[] {
  return [...card.querySelectorAll<HTMLButtonElement>("[data-quick-add-type]")];
}

function fill(state: OpenCard, query: string): void {
  const shown = quickAddShown(state.fitting, query);
  const list = state.card.querySelector<HTMLElement>("[data-quick-add-list]")!;
  list.innerHTML = shown
    .map(
      (entry) =>
        `<button type="button" class="quick-add-type" data-quick-add-type="${esc(entry.type)}">${paletteIconHtml(entry, state.icons)}<span class="quick-add-label">${esc(entry.label)}</span></button>`
    )
    .join("");
  state.card.querySelector<HTMLElement>("[data-quick-add-none]")!.hidden = shown.length > 0;
}

/**
 * Under the + when the card fits below it in the canvas pane, else above it; centred on the +,
 * kept inside the pane's sides.
 */
function place(pane: HTMLElement, card: HTMLElement, anchor: HTMLElement): void {
  const paneBox = pane.getBoundingClientRect();
  const plus = anchor.getBoundingClientRect();
  const width = card.offsetWidth;
  const height = card.offsetHeight;
  const gap = 6;
  const left = Math.min(
    Math.max(8, plus.left + plus.width / 2 - paneBox.left - width / 2),
    Math.max(8, paneBox.width - width - 8)
  );
  const below = plus.bottom - paneBox.top + gap;
  const top = below + height > paneBox.height - 8 ? Math.max(8, plus.top - paneBox.top - height - gap) : below;
  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(top)}px`;
}

function pick(canvas: CanvasInternals, state: OpenCard, type: string): void {
  closeQuickAdd(canvas, true);
  const controller = canvas.ctrl;
  // The form may have moved under the card (an undo): a type that no longer fits there is not added elsewhere.
  if (!controller || !controller.fitsAfter(state.afterId, type)) {
    return;
  }
  canvas.guarded(() => {
    controller.requestAddAfter(type, state.afterId);
  });
}

function onClick(canvas: CanvasInternals, state: OpenCard, event: Event): void {
  const target = event.target as HTMLElement | null;
  const type = target?.closest<HTMLElement>("[data-quick-add-type]")?.dataset.quickAddType;
  if (type !== undefined) {
    pick(canvas, state, type);
    return;
  }
  if (target?.closest("[data-quick-add-all]")) {
    // The palette adds after the selection: select the component first, so a type picked there
    // goes where the + was, then ask the shell for the Components panel.
    closeQuickAdd(canvas, false);
    const controller = canvas.ctrl;
    canvas.guarded(() => {
      controller?.requestSelect(state.afterId);
      canvas.dispatchEvent(new CustomEvent("canvas-open-components", { bubbles: true, composed: true }));
    });
  }
}

function onKey(canvas: CanvasInternals, state: OpenCard, event: KeyboardEvent): void {
  const card = state.card;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeQuickAdd(canvas, true);
    return;
  }
  const buttons = typeButtons(card);
  const filter = filterOf(card);
  if (event.target === filter) {
    if (event.key === "ArrowDown" && buttons.length > 0) {
      event.preventDefault();
      buttons[0]!.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      const first = buttons[0]?.dataset.quickAddType;
      if (first !== undefined) {
        pick(canvas, state, first);
      }
    }
    return;
  }
  const at = buttons.indexOf(event.target as HTMLButtonElement);
  if (at < 0) {
    return;
  }
  const next = gridStep(event.key, at, buttons.length - 1, getComputedStyle(card).direction === "rtl");
  if (next === undefined) {
    return;
  }
  event.preventDefault();
  if (next < 0) {
    // Up from the first row: back to the filter.
    filter.focus();
    return;
  }
  buttons[next]!.focus();
}

/** Where an arrow, Home or End moves from `at` in the grid; below 0 is the filter, `undefined` a key the grid leaves alone. */
function gridStep(key: string, at: number, last: number, rtl: boolean): number | undefined {
  const forward = rtl ? "ArrowLeft" : "ArrowRight";
  const back = rtl ? "ArrowRight" : "ArrowLeft";
  switch (key) {
    case forward:
      return Math.min(last, at + 1);
    case back:
      return Math.max(0, at - 1);
    case "ArrowDown":
      return Math.min(last, at + QUICK_ADD_COLUMNS);
    case "ArrowUp":
      return at - QUICK_ADD_COLUMNS;
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return undefined;
  }
}
