/**
 * The bar's controls and the Settings panel's rows: which controller they follow, undo and redo,
 * the preview's locale, binding and width, and the host values and simulated data sources the
 * author tries the form with. Functions over the builder element.
 */
import type { ComponentNode } from "../../../core/schema/types.js";
import { parseSimulatedOptions } from "../../controller/simulated-options.js";
import type { BuilderWords, BuilderTextKey } from "../../logic/builder-texts.js";
import type { BuilderController, BuilderLocaleOption } from "../../controller/builder-controller.js";
import { escapeHtml } from "../../../render/core/escape-html.js";
import { plainHostContext } from "../../../core/state/host-context.js";
import type { DatumLocaleSelectElement } from "../../../render/web-component/locale-select-element.js";
import { PRIMARY_BUILDER_MODE, type BuilderMode } from "../builder-modes.js";
import { declaredDefaultLocale, localeDisplayName } from "../../../core/localization/supported-locales.js";
import type { BuilderFeature } from "../builder-features.js";
import type { DatumBuilderLanguagesElement } from "../../languages/languages-surface.js";

/** What the bar's controls read and drive on the builder element. */
export interface BarControlsHost extends HTMLElement {
  readonly rootNode: ShadowRoot;
  readonly ctrl: BuilderController;
  editingSource: { id: string; text: string; error?: string | undefined } | undefined;
  sourcesSignature: string | undefined;
  hostValuesProblem: string | undefined;
  hostReadsSignature: string | undefined;
  wrapEl: HTMLDivElement;
  activeMode: BuilderMode;
  barUnsub: Array<() => void>;
  readonly words: BuilderWords;
  languagesEl: DatumBuilderLanguagesElement | undefined;
  featureEnabled(feature: BuilderFeature): boolean;
  canHistoryStep(direction: "undo" | "redo"): boolean;
  syncPreviewChrome(): void;
  syncTrySubmission(): void;
  historySubscription: { mode: BuilderMode; off: () => void } | undefined;
  syncBar(): void;
  syncInspector(): void;
  renderDocuments(): void;
  syncInspection(): void;
}

/** Subscribes the bar to the controller on the page, so its controls follow that controller's state. */
export function bindBar(shell: BarControlsHost, controller: BuilderController): void {
  unbindBar(shell);
  // Both events: `select` reports a selection, while an add (or an undo that takes one
  // away) moves it as part of a change. The inspector's column follows either.
  shell.barUnsub.push(
    controller.on("change", (event) => {
      // A live draft write (a keystroke in a panel box) moves neither the bar's controls nor
      // the inspector's column: they catch up with the plain change the box sends on blur.
      if (!event.live) {
        // Where the inspector edits first: an edit may have taken its subject away.
        shell.syncInspection();
        shell.syncBar();
        shell.syncInspector();
      }
      // The form's tab is its title, which an edit on the Form panel moves.
      shell.renderDocuments();
    })
  );
  shell.barUnsub.push(
    controller.on("selection", () => {
      // Where the inspector edits first. This listener is the controller's first (the
      // bar is bound before the panels are pointed), so a move of the inspector to another
      // controller takes it off this one before its own listener would paint the wrong subject.
      shell.syncInspection();
      shell.syncBar();
      shell.syncInspector();
    })
  );
}

export function unbindBar(shell: BarControlsHost): void {
  for (const off of shell.barUnsub) {
    off();
  }
  shell.barUnsub = [];
}

/**
 * The Settings panel's data sources: every source the form's choices name, the host's own and
 * the simulated ones, each saying where its list comes from, with a box to simulate one.
 */
export function syncSettingsSources(shell: BarControlsHost): void {
  const host = shell.rootNode.querySelector<HTMLElement>("[data-settings-sources]");
  if (!host) {
    return;
  }
  const controller = shell.ctrl;
  const named = new Set<string>();
  const walk = (node: ComponentNode): void => {
    const source = (node.configuration as { data?: { sourceId?: unknown } } | undefined)?.data?.sourceId;
    if (typeof source === "string" && source.trim()) {
      named.add(source.trim());
    }
    for (const children of Object.values(node.children ?? {})) {
      for (const child of children) {
        walk(child);
      }
    }
  };
  walk(controller.snapshot());
  const provided = new Set(controller.hostDataSourceIdList());
  const simulated = controller.simulatedDataSources();
  const ids = [...new Set([...named, ...provided, ...simulated.keys()])].sort((a, b) => a.localeCompare(b));
  const editing = shell.editingSource && ids.includes(shell.editingSource.id) ? shell.editingSource : undefined;
  const signature = JSON.stringify([ids, [...provided], [...simulated.entries()], editing ? [editing.id, editing.error ?? null] : null]);
  if (signature === shell.sourcesSignature) {
    return;
  }
  shell.sourcesSignature = signature;
  if (ids.length === 0) {
    host.innerHTML = `<p class="view-note">${escapeHtml(shell.words.text("settings.sources.none"))}</p>`;
    return;
  }
  host.innerHTML = `<ul class="source-list">${ids
      .map((id) => {
        const state = simulated.has(id) ? "simulated" : provided.has(id) ? "host" : "missing";
        const word = shell.words.text(`settings.sources.state.${state}` as BuilderTextKey);
        const box =
          editing?.id === id
            ? `<textarea data-source-text aria-label="${escapeHtml(shell.words.text("settings.sources.options", { id }))}" aria-describedby="source-format-${escapeHtml(id)}">${escapeHtml(editing.text)}</textarea>
              <p class="view-note" id="source-format-${escapeHtml(id)}">${escapeHtml(shell.words.text("settings.sources.format"))}</p>
              ${editing.error ? `<p class="source-error" role="alert">${escapeHtml(editing.error)}</p>` : ""}
              <div class="source-actions"><button type="button" class="btn primary" data-source-apply>${escapeHtml(shell.words.text("settings.sources.use"))}</button><button type="button" class="btn" data-source-cancel>${escapeHtml(shell.words.text("settings.sources.cancel"))}</button></div>`
            : `<div class="source-actions"><button type="button" class="btn" data-source-edit>${escapeHtml(shell.words.text(state === "simulated" ? "settings.sources.edit" : "settings.sources.simulate"))}</button>${
                state === "simulated" ? `<button type="button" class="btn" data-source-clear>${escapeHtml(shell.words.text("settings.sources.clear"))}</button>` : ""
              }</div>`;
        return `<li class="source-item" data-source-id="${escapeHtml(id)}"><div class="source-head"><span class="source-id">${escapeHtml(id)}</span><span class="source-state" data-state="${state}">${escapeHtml(word)}</span></div>${box}</li>`;
      })
      .join("")}</ul>`;
  if (editing) {
    host.querySelector<HTMLTextAreaElement>("[data-source-text]")?.focus();
  }
}

/**
 * The Settings panel's Host values, drawn from the form's controller: the box shows the values
 * in use, except while it is focused or holds a problem (what is typed stays until it is
 * applied), and the problem sits under it. The line saying the form reads host values shows
 * only when a rule or calculation does (a scan of the rules' text, redone when it changes).
 */
export function syncHostValues(shell: BarControlsHost): void {
  const section = shell.rootNode.querySelector<HTMLElement>("[data-settings-host]");
  if (!section) {
    return;
  }
  const controller = shell.ctrl;
  const box = section.querySelector<HTMLTextAreaElement>("[data-host-values]");
  if (box && shell.hostValuesProblem === undefined && shell.rootNode.activeElement !== box) {
    const context = controller.tryHostContext();
    const next = context === undefined ? "" : JSON.stringify(context, null, 2);
    let shown: unknown;
    try {
      shown = box.value.trim() === "" ? undefined : JSON.parse(box.value);
    } catch {
      shown = undefined;
    }
    // The box already says these values (as typed, however spaced): left alone, so a caret in it stays put.
    if (JSON.stringify(shown ?? null) !== JSON.stringify(context ?? null)) {
      box.value = next;
    }
  }
  const problem = section.querySelector<HTMLElement>("[data-host-problem]");
  if (problem) {
    const text = shell.hostValuesProblem ?? "";
    if (problem.textContent !== text) {
      problem.textContent = text;
    }
    problem.hidden = text === "";
    box?.setAttribute("aria-invalid", text === "" ? "false" : "true");
  }
  const reads = section.querySelector<HTMLElement>("[data-settings-host-reads]");
  if (reads) {
    const rules: string[] = [];
    const walk = (node: ComponentNode): void => {
      if (node.rules !== undefined) {
        rules.push(JSON.stringify(node.rules));
      }
      for (const children of Object.values(node.children ?? {})) {
        for (const child of children) {
          walk(child);
        }
      }
    };
    walk(controller.snapshot());
    const signature = rules.join("\n");
    if (signature !== shell.hostReadsSignature) {
      shell.hostReadsSignature = signature;
      reads.hidden = !/\bhost\.[A-Za-z_]/.test(signature);
    }
  }
}

/**
 * The Host values box was changed (on blur, never per keystroke): empty
 * means none; a JSON object goes through `plainHostContext` (the page property's own rules) to
 * the controller; text that is not JSON, or JSON that is not an object, is said under the box
 * and the last good values stay in use. Never an edit of the form.
 */
export function readHostValues(shell: BarControlsHost, box: HTMLTextAreaElement): void {
  const text = box.value.trim();
  if (text === "") {
    shell.hostValuesProblem = undefined;
    shell.ctrl.setTryHostContext(undefined);
    syncHostValues(shell);
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    shell.hostValuesProblem = shell.words.text("settings.host.problem.json", { reason: error instanceof Error ? error.message : String(error) });
    syncHostValues(shell);
    return;
  }
  const kept = plainHostContext(parsed);
  if (kept.context === undefined) {
    shell.hostValuesProblem = shell.words.text("settings.host.problem.object");
    syncHostValues(shell);
    return;
  }
  // Parsed JSON holds only what JSON carries, but the depth and size bounds still apply: what they leave out is named.
  shell.hostValuesProblem = kept.problems.length > 0 ? shell.words.text("settings.host.problem.left", { details: kept.problems.join("; ") }) : undefined;
  shell.ctrl.setTryHostContext(kept.context);
  syncHostValues(shell);
}

/** A Settings panel source button: open the box, use its list, cancel, or stop simulating. */
export function runSourceAction(shell: BarControlsHost, button: HTMLElement): void {
  const item = button.closest<HTMLElement>("[data-source-id]");
  const id = item?.dataset.sourceId;
  if (!id) {
    return;
  }
  const controller = shell.ctrl;
  if (button.dataset.sourceEdit !== undefined) {
    const items = controller.simulatedDataSources().get(id) ?? [];
    // Lines hold plain labels; a localized one needs the JSON form to survive an edit.
    const plain = items.every((entry) => typeof entry.label === "string");
    shell.editingSource = {
      id,
      text: plain
        ? items.map((entry) => (entry.label === entry.value ? entry.value : `${entry.value} | ${entry.label as string}`)).join("\n")
        : JSON.stringify(items, null, 2)
    };
  } else if (button.dataset.sourceCancel !== undefined) {
    shell.editingSource = undefined;
  } else if (button.dataset.sourceClear !== undefined) {
    shell.editingSource = undefined;
    controller.setSimulatedDataSource(id, undefined);
  } else if (button.dataset.sourceApply !== undefined) {
    const text = item.querySelector<HTMLTextAreaElement>("[data-source-text]")?.value ?? "";
    const parsed = parseSimulatedOptions(text, shell.words);
    if (typeof parsed === "string") {
      shell.editingSource = { id, text, error: parsed };
    } else {
      shell.editingSource = undefined;
      controller.setSimulatedDataSource(id, parsed);
    }
  }
  shell.sourcesSignature = undefined;
  syncSettingsSources(shell);
  if (!shell.editingSource) {
    const row = [...shell.rootNode.querySelectorAll<HTMLElement>("[data-source-id]")].find((entry) => entry.dataset.sourceId === id);
    row?.querySelector<HTMLElement>("[data-source-edit]")?.focus();
  }
}

/** The bar's Undo and Redo, enabled as {@link canHistoryStep} answers (the mode's history first). */
export function syncHistoryButtons(shell: BarControlsHost): void {
  const root = shell.rootNode;
  const undo = root.querySelector<HTMLButtonElement>("[data-undo]");
  if (undo) {
    undo.disabled = !shell.canHistoryStep("undo");
  }
  const redo = root.querySelector<HTMLButtonElement>("[data-redo]");
  if (redo) {
    redo.disabled = !shell.canHistoryStep("redo");
  }
}

/**
 * Hears the mode on the page say its history moved, so the bar's Undo and Redo follow a step
 * made on a controller the bar is not bound to (a form field edited from a journey's Step
 * view); the previous mode is no longer heard.
 */
export function listenModeHistory(shell: BarControlsHost): void {
  const mode = shell.activeMode;
  if (shell.historySubscription?.mode === mode) {
    return;
  }
  shell.historySubscription?.off();
  shell.historySubscription = undefined;
  const off = mode.subscribeHistory?.(() => {
    if (shell.activeMode === mode && shell.wrapEl) {
      syncHistoryButtons(shell);
    }
  });
  if (off) {
    shell.historySubscription = { mode, off };
  }
}

export function syncBar(shell: BarControlsHost): void {
  const root = shell.rootNode;
  if (!shell.wrapEl) {
    return;
  }
  const controller = shell.activeMode.controller;
  const primary = shell.activeMode.id === PRIMARY_BUILDER_MODE;
  syncHistoryButtons(shell);
  shell.syncPreviewChrome();
  syncSettingsSources(shell);
  shell.syncTrySubmission();
  syncHostValues(shell);

  const fixedWidth = controller.sheetWidth(controller.previewSnapshot());
  const widthSelect = root.querySelector<HTMLSelectElement>("[data-preview-width]");
  const widthField = root.querySelector<HTMLElement>("[data-width-field]");
  if (widthSelect && widthField) {
    // A width no device entry matches — one dragged out by hand, or set by the host — shows
    // as the Custom entry; the readout beside the select carries the number.
    const value = String(controller.previewWidth() ?? "");
    const match = Array.from(widthSelect.options).some((option) => option.value === value);
    widthSelect.value = match ? value : "custom";
    widthField.hidden = fixedWidth !== undefined;
    // The picker is an icon button, so the tooltip is where the current choice reads out.
    const label = widthSelect.selectedOptions[0]?.textContent;
    widthField.title = label ? shell.words.text("view.width.tip", { choice: label }) : shell.words.text("view.width.label");
  }
  const readout = root.querySelector<HTMLElement>("[data-width-readout]");
  if (readout) {
    const width = fixedWidth === undefined ? controller.previewWidth() : undefined;
    readout.hidden = width === undefined;
    readout.textContent = width === undefined ? "" : `${width}px`;
  }

  // The binding picker appears only when the host offered bindings to pick from — a
  // control with one entry is not a choice.
  const bindingField = root.querySelector<HTMLElement>("[data-binding-field]");
  const bindingSelect = root.querySelector<HTMLSelectElement>("[data-binding]");
  if (bindingField && bindingSelect) {
    // Each entry is named as the canvas draws it under the builder's scheme: a dark builder
    // lists a binding under its dark variant's name, so the picker says what shows.
    const choices = controller.bindingChoices();
    // Also away without the `binding-picker` feature: `binding` still sets the binding itself.
    bindingField.hidden = choices.length < 2 || !shell.featureEnabled("binding-picker");
    const markup = choices
      .map((choice) => `<option value="${escapeHtml(choice.id)}">${escapeHtml(choice.label)}</option>`)
      .join("");
    if (bindingSelect.innerHTML !== markup) {
      bindingSelect.innerHTML = markup;
    }
    // With no entry for what the canvas draws with (a host's binding the picker does not
    // list) none claims it (-1): choosing any one is a change.
    bindingSelect.selectedIndex = choices.findIndex((choice) => choice.selected);
    const label = bindingSelect.selectedOptions[0]?.textContent;
    bindingField.title = label ? shell.words.text("view.theme.tip", { choice: label }) : shell.words.text("view.theme.name");
  }

  const localeSelect = root.querySelector<DatumLocaleSelectElement>("[data-locale-select]");
  if (localeSelect) {
    // The switcher moves the form's locale. On another mode's tree (a PDF layout, whose
    // faces and previews are built for the host's locale) it would move only that
    // controller's, half the picture, so it stays put away there: an empty list hides it.
    localeSelect.locales = primary ? settingsLocaleOptions(shell, controller) : [];
    localeSelect.value = controller.currentLocale();
    // Languages keeps the bar's language for itself; a removal moves it, so follow.
    if (primary && shell.languagesEl && shell.languagesEl.locale !== controller.currentLocale()) {
      shell.languagesEl.locale = controller.currentLocale();
    }
    // Settings says why there is no menu: a form in one language, or another mode's tree.
    const none = root.querySelector<HTMLElement>("[data-settings-language-none]");
    if (none) {
      none.hidden = localeSelect.locales.length > 0;
      none.textContent = shell.words.text(primary ? "settings.language.none" : "settings.language.noneDesigner");
    }
  }

  const showHidden = root.querySelector<HTMLInputElement>("[data-show-hidden]");
  if (showHidden) {
    showHidden.checked = controller.showHiddenComponents();
  }
}

/**
 * The Settings language list: the form's supported languages, and, when the form's own
 * language (`defaultLocale`, else "en") is not one of them, that language first as "Form
 * default (English)". A form with a French translation alone declares only "fr", and the
 * select the canvas shows English in would otherwise be blank, or have no way back from French.
 * Empty while the form declares no other language (the section says so instead).
 */
export function settingsLocaleOptions(shell: BarControlsHost, controller: BuilderController): BuilderLocaleOption[] {
  const options = controller.localeOptions();
  if (options.length === 0) {
    return options;
  }
  const fallback = declaredDefaultLocale(controller.localization()) ?? "en";
  const lead = options.some((option) => option.code === fallback)
    ? []
    : [{ code: fallback, label: shell.words.text("settings.language.default", { language: localeDisplayName(fallback) }) }];
  return [...lead, ...options];
}

/**
 * The View panel's binding picker, chosen: the form's controller draws the canvas with the
 * binding (`undefined`: the host's own, else Datum's), and the host hears which (`""` for
 * that). Shared with {@link setBindingForAgent}. Nothing is written into the form or its PDF
 * layouts: the choice is how the canvas shows the form.
 */
export function pickBinding(shell: BarControlsHost, controller: BuilderController, id: string | undefined): void {
  controller.setBindingId(id);
  /*
   * The canvas redraws itself off the controller's change event; this tells the *host* which
   * binding was picked, so it can draw the live form with the same one. Composed so it
   * crosses the shadow boundary and can be listened for on <datum-builder>.
   */
  shell.dispatchEvent(
    new CustomEvent<{ bindingId: string }>("builder-binding-change", {
      detail: { bindingId: id ?? "" },
      bubbles: true,
      composed: true
    })
  );
}
