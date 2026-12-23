/**
 * Try it and the preview as the shell wires them: whether the canvas can be tried, the PDF Try
 * it previews, turning it on and off, and the bar's preview controls and Settings rows that
 * say what the canvas draws and what Submit does. Functions over the builder element.
 */
import type { FormChromeConfiguration } from "../../../core/schema/form-chrome.js";
import type { PdfConfiguration } from "../../../core/schema/pdf-layout.js";
import { readPropertyPath } from "../../../core/tree/property-path.js";
import type { TrySubmissionUpdate } from "../../controller/try-submission.js";
import { escapeHtml } from "../../../render/core/escape-html.js";
import { PRIMARY_BUILDER_MODE, type BuilderMode } from "./builder-modes.js";
import type { DatumBuilderCanvasElement } from "../builder-panels.js";
import { isDesignerWorkspace } from "./workspace-ids.js";
import type { ShellInternals } from "./shell-internals.js";
import { drawnParts } from "./shell-dom.js";
import { builderModalUp } from "../shared/modal-place.js";

/**
 * Ends Try it at the start of a mode, document or workspace switch, so `data-trying`
 * and the form drawn in a designer's place never carry into what comes next.
 */
export function endTrying(shell: ShellInternals): void {
  if (drawnParts(shell).canvasEl?.previewing) {
    shell.canvasEl.previewing = false;
  }
}

/**
 * Whether the canvas on the page can be tried: the Form workspace's, or a designer's
 * open document, unless the surface in the sheet's place has no Try it. Not an overview, Logic,
 * Data or Languages, which show no canvas.
 */
export function canvasTryable(shell: ShellInternals): boolean {
  const workspace = shell.workspaceValue;
  if (workspace !== "form" && (!isDesignerWorkspace(workspace) || shell.activeMode.id === PRIMARY_BUILDER_MODE)) {
    return false;
  }
  return (
    shell.surfaces.get(shell.activeMode) === undefined || shell.surfaceOptions.get(shell.activeMode)?.tryable === true
  );
}

/** The mode lending `tryIt.pdf` (the PDF designer), on the page or not: Try it's Preview PDF prints through it. */
export function pdfTryMode(shell: ShellInternals): BuilderMode | undefined {
  for (const mode of shell.modeMap.values()) {
    if (mode.tryIt?.pdf) {
      return mode;
    }
  }
  return undefined;
}

/** The definition's `pdf` block as a mode holds it, for the fallback Preview PDF on a page with no PDF mode. */
export function definitionPdf(shell: ShellInternals): PdfConfiguration | undefined {
  for (const mode of shell.modeMap.values()) {
    const pdf = mode.definitionPdf?.();
    if (pdf) {
      return pdf;
    }
  }
  return undefined;
}

/**
 * Repaints the bar's controls from the active controller: undo/redo enablement follows its
 * history, the width picker and readout the sheet (put away while the tree fixes the
 * width), the theme picker the host's themes (put away with none to pick from), the locale
 * switcher the form's locales (put away on another mode's tree, whose faces are built for
 * the host's locale), and the show-hidden toggle its state.
 */
/** The View panel's Form chrome, from the form controller's preview chrome; the frame list from the theme on the canvas. */
export function syncPreviewChrome(shell: ShellInternals): void {
  const controller = shell.ctrl;
  const chrome = controller.previewChrome();
  const frame = shell.rootNode.querySelector<HTMLSelectElement>("[data-preview-chrome-frame]");
  if (frame) {
    const frameId = typeof chrome?.frame === "string" ? chrome.frame : chrome?.frame?.id;
    const options = `<option value="">${escapeHtml(shell.words.text("view.chrome.frameNone"))}</option>${controller
      .frameChoices()
      .map((option) => `<option value="${escapeHtml(option.id)}">${escapeHtml(option.label)}</option>`)
      .join("")}`;
    if (frame.dataset.options !== options) {
      frame.innerHTML = options;
      frame.dataset.options = options;
    }
    frame.value = frameId ?? "";
  }
  const fixed = shell.rootNode.querySelector<HTMLInputElement>("[data-preview-chrome-fixed]");
  if (fixed) {
    fixed.checked = typeof chrome?.frame === "object" && chrome.frame.fixed === true;
    fixed.disabled = !frame?.value;
  }
  const parts = shell.rootNode.querySelector<HTMLInputElement>("[data-preview-chrome-parts]");
  if (parts) {
    parts.checked = chrome?.formChrome !== "exclude";
  }
  const switcher = shell.rootNode.querySelector<HTMLInputElement>("[data-preview-chrome-switcher]");
  if (switcher) {
    switcher.checked = chrome?.formLanguageSwitcher !== false;
  }
}

/** The View panel's Form chrome, read back into the preview chrome: only what differs from the page's defaults is set. */
export function readPreviewChrome(shell: ShellInternals): void {
  const frameId = shell.rootNode.querySelector<HTMLSelectElement>("[data-preview-chrome-frame]")?.value ?? "";
  const fixed = shell.rootNode.querySelector<HTMLInputElement>("[data-preview-chrome-fixed]")?.checked === true;
  const parts = shell.rootNode.querySelector<HTMLInputElement>("[data-preview-chrome-parts]")?.checked !== false;
  const switcher = shell.rootNode.querySelector<HTMLInputElement>("[data-preview-chrome-switcher]")?.checked !== false;
  const chrome: FormChromeConfiguration = {
    ...(frameId ? { frame: fixed ? { id: frameId, fixed: true } : frameId } : {}),
    ...(parts ? {} : { formChrome: "exclude" as const }),
    ...(switcher ? {} : { formLanguageSwitcher: false })
  };
  shell.ctrl.setPreviewChrome(Object.keys(chrome).length > 0 ? chrome : undefined);
}

/**
 * The Settings panel's Submitting in Try it, drawn from the form's controller. A box
 * whose text already says the value is left alone, so a focused one keeps its caret.
 */
export function syncTrySubmission(shell: ShellInternals): void {
  const section = shell.rootNode.querySelector<HTMLElement>("[data-settings-submit]");
  if (!section) {
    return;
  }
  const settings = shell.ctrl.trySubmission();
  const read = (path: string): unknown => readPropertyPath(settings, path);
  for (const control of section.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-try-setting]")) {
    const next = String(read(control.dataset.trySetting!) ?? "");
    if (control.value !== next) {
      control.value = next;
    }
  }
  for (const set of section.querySelectorAll<HTMLElement>("[data-try-placement]")) {
    const placement = read(set.dataset.tryPlacement!) as string[];
    for (const box of set.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      box.checked = placement.includes(box.value);
    }
  }
}

/** A Submitting in Try it control changed: its value goes to the form's controller. */
export function readTrySubmission(shell: ShellInternals, target: HTMLElement): void {
  const set = target.closest<HTMLElement>("[data-try-placement]");
  const path = set?.dataset.tryPlacement ?? target.dataset.trySetting;
  if (!path) {
    return;
  }
  let value: unknown;
  if (set) {
    value = [...set.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
      .filter((box) => box.checked)
      .map((box) => box.value);
    if ((value as string[]).length === 0) {
      // One end at least: the box just cleared stays ticked.
      (target as HTMLInputElement).checked = true;
      return;
    }
  } else {
    value = (target as HTMLInputElement).value;
  }
  const [head, key] = path.split(".");
  const update: TrySubmissionUpdate = key ? { [head!]: { [key]: value } } : { [head!]: value };
  shell.ctrl.setTrySubmission(update);
  syncTrySubmission(shell);
}

/**
 * Try it on the bar: shown where the canvas can be tried, and named for what a press does (Try it,
 * Back to editing): its name says its state, so it is no toggle button. Where nothing can be tried
 * it is hidden, but on a desktop bar still holds its place (shell-styles.ts), so nothing beside it
 * moves when the author switches workspace or view. Back to editing is never put away while trying (a surface that cannot be
 * tried ends it first). Without the Try it panel (the `try-it` feature left out) the toggle
 * only shows the form live: it says Preview.
 */
export function syncBarTry(shell: ShellInternals): void {
  const button = shell.rootNode.querySelector<HTMLButtonElement>("[data-try-it]");
  if (!button) {
    return;
  }
  const trying = shell.canvasEl.previewing;
  const hidden = !trying && !canvasTryable(shell);
  if (button.hidden !== hidden) {
    button.hidden = hidden;
  }
  button.toggleAttribute("data-trying", trying);
  const label = button.querySelector<HTMLElement>("[data-try-it-label]");
  const offer = shell.featureEnabled("try-it") ? "canvas.tryIt" : "canvas.preview";
  const text = shell.words.text(trying ? "canvas.backToEditing" : offer);
  if (label && label.textContent !== text) {
    label.textContent = text;
  }
}

/**
 * Try it from the bar, the bottom bar, the drawer or the palette, each of which offers it only where
 * there is something to try. Unapplied edits are asked about first: a prompt in a drawer put away would go unseen.
 */
export function toggleTryIt(shell: ShellInternals): void {
  if (shell.canvasEl.previewing) {
    shell.canvasEl.previewing = false;
  } else {
    startTryIt(shell);
  }
}

/**
 * Starts Try it; whether it is on now. Not while a dialog of the builder is up: Try it puts the inspector and
 * the side panel away, and what is typed in the dialog with them.
 */
function startTryIt(shell: ShellInternals): boolean {
  if (builderModalUp()) {
    return false;
  }
  return shell.activeMode.controller.requestLeave(() => {
    shell.canvasEl.previewing = true;
  });
}

/** Turns Try it on or off; whether it is so now. Not on over a dialog, nor where the bar would not offer it. */
export function setTrying(shell: ShellInternals, on: boolean): boolean {
  const canvas = shell.canvasEl as DatumBuilderCanvasElement | undefined;
  if (!canvas) {
    return false;
  }
  if (on && !canvasTryable(shell)) {
    return false;
  }
  if (canvas.previewing === on) {
    return true;
  }
  if (!on) {
    canvas.previewing = false;
    return true;
  }
  return startTryIt(shell);
}
