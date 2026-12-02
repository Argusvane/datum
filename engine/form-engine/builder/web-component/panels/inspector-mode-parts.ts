/**
 * What a builder mode adds to the inspector: its root choices and its findings card on a root
 * panel's Properties tab, with focus followed through the paints after a fix, and its buttons
 * at the end of the about card, with the styles each needs. The mode's lists stay on the
 * inspector, which the shell sets; the inspector holds one of these to draw them, and what it
 * reads of the inspector is an {@link InspectorModePartsHost}.
 */
import { BuilderWords } from "../../logic/builder-texts.js";
import type { BuilderInspectorAction, BuilderModeChoice, BuilderModeFinding } from "../builder-modes.js";
import { esc, type InspectorTab } from "../builder-shared.js";
import type { InspectorSubject } from "./inspector-element.js";

/**
 * The row of a mode's buttons at the end of the inspector's about card: only in the
 * stylesheet while there are some, so an inspector with none draws what it always drew.
 */
export const INSPECTOR_MODE_ACTION_STYLES = `
  .inspector-mode-actions { display: flex; flex-wrap: wrap; gap: var(--db-space-2); margin-top: var(--db-space-2); }
`;

/**
 * The mode's findings card: what a document needs put right, at the top
 * of the root panel, errors then warnings, a fix's button under the finding it mends.
 */
export const MODE_CHOICE_STYLES = `
  .mode-choice { display: grid; gap: var(--db-space-1); margin: 0 0 var(--db-space-3); }
  .mode-choice-label { font-size: var(--db-text-md); font-weight: 500; color: var(--db-ink); }
  .mode-choice select { width: 100%; }
  .mode-choice-help { margin: 0; font-size: var(--db-text-sm); color: var(--db-ink-muted); }
`;

export const MODE_FINDINGS_STYLES = `
  .mode-findings { margin: 0 0 var(--db-space-3); padding: 0; list-style: none; }
  .mode-finding { padding: var(--db-space-3) 0; border-block-start: var(--db-border-w) solid var(--db-line-divider); }
  .mode-finding:first-child { border-block-start: 0; padding-block-start: 0; }
  .mode-finding-text { display: block; margin: 0; padding: 0; border: 0; background: transparent; font: inherit; font-size: var(--db-text-md); line-height: 1.4; text-align: start; color: var(--db-ink); }
  button.mode-finding-text { cursor: pointer; }
  button.mode-finding-text:hover { text-decoration: underline; }
  .mode-finding[data-severity="error"] .mode-finding-text { color: var(--db-danger); }
  .mode-finding[data-severity="warning"] .mode-finding-text { color: var(--db-warn); }
  .mode-finding[data-severity="warning"] .mode-finding-text::before { content: "▲ "; }
  .mode-finding-fixes { display: flex; flex-wrap: wrap; gap: var(--db-space-2); margin-top: var(--db-space-2); }
`;

/** How long a findings-card fix's focus is followed through the paints after it (see `findingFixFocus`). */
export const FINDING_FOCUS_LIFE_MS = 3000;

/** What the mode's parts read of the inspector; see {@link InspectorModeParts}. */
export interface InspectorModePartsHost {
  readonly root: ShadowRoot;
  readonly words: BuilderWords;
  readonly subjectValue: InspectorSubject;
  readonly tab: InspectorTab;
  readonly modeActionsValue: readonly BuilderInspectorAction[];
  readonly modeChoicesValue: readonly BuilderModeChoice[];
  readonly modeFindingsValue: readonly BuilderModeFinding[];
}

/** A mode's parts in one inspector; see the module's comment. */
export class InspectorModeParts {
  public constructor(private readonly host: InspectorModePartsHost) {}

  /**
   * A findings-card fix just pressed (WCAG 2.4.3): the card repaints without the finding it
   * fixed, the pressed button goes with the old markup, and focus would fall to the page. Once it
   * has, it goes to the same finding's button while that finding stands (a fix that is still
   * running), else to the finding now in its place, else to the panel's tab. Dropped once placed,
   * once the author moves focus elsewhere, or after {@link FINDING_FOCUS_LIFE_MS}.
   */
  public findingFixFocus: { id: string; fixId: string; index: number; until: number } | undefined;

  /** The root choices' markup, or nothing: only on the root panel's Properties tab. */
  public choicesHtml(): string {
    if (this.host.subjectValue !== "root" || this.host.tab !== "properties" || this.host.modeChoicesValue.length === 0) {
      return "";
    }
    return this.host.modeChoicesValue
      .map((choice) => {
        const id = `mode-choice-${choice.id.replace(/[^A-Za-z0-9_-]/g, "-")}`;
        const value = choice.value();
        const options = choice.choices.map((entry) => `<option value="${esc(entry.value)}"${entry.value === value ? " selected" : ""}>${esc(entry.label)}</option>`).join("");
        const help = choice.description ? `<p class="mode-choice-help" id="${id}-help">${esc(choice.description)}</p>` : "";
        return `<div class="mode-choice"><label class="mode-choice-label" for="${id}">${esc(choice.label)}</label><select id="${id}" data-mode-choice="${esc(choice.id)}"${
          choice.description ? ` aria-describedby="${id}-help"` : ""
        }>${options}</select>${help}</div>`;
      })
      .join("");
  }

  /** Focus after a findings-card fix, once it has fallen to the page; see {@link findingFixFocus}. */
  public placeFindingFocus(): void {
    const pending = this.findingFixFocus;
    if (!pending) {
      return;
    }
    if (Date.now() > pending.until) {
      this.findingFixFocus = undefined;
      return;
    }
    const inPanel = this.host.root.activeElement;
    if (inPanel) {
      // Still on a button of the card (the fix has not repainted it yet), or moved on by the author.
      if (!inPanel.closest("[data-mode-findings]")) {
        this.findingFixFocus = undefined;
      }
      return;
    }
    if (typeof document !== "undefined") {
      let active: Element | null = document.activeElement;
      while (active?.shadowRoot?.activeElement) {
        active = active.shadowRoot.activeElement;
      }
      // Focus is somewhere else on the page (a canvas the fix selected on, a box it opened): left there.
      if (active && active !== document.body && active.isConnected) {
        this.findingFixFocus = undefined;
        return;
      }
    }
    const card = this.host.root.querySelector<HTMLElement>("[data-mode-findings]");
    const items = [...(card?.querySelectorAll<HTMLElement>("[data-finding]") ?? [])];
    const same = items.find((item) => item.dataset.finding === pending.id);
    const button = (item: HTMLElement | undefined): HTMLElement | null | undefined =>
      item?.querySelector<HTMLElement>("[data-finding-select]") ?? item?.querySelector<HTMLElement>("[data-finding-fix]");
    const target =
      (same
        ? ([...same.querySelectorAll<HTMLElement>("[data-finding-fix]")].find((entry) => entry.dataset.fixId === pending.fixId) ?? button(same))
        : button(items[Math.min(Math.max(pending.index, 0), items.length - 1)])) ??
      this.host.root.querySelector<HTMLElement>(".inspector-tab.active") ??
      this.host.root.querySelector<HTMLElement>("button, [href], input, select, textarea");
    if (!target) {
      return;
    }
    // The fix still running keeps its pending focus: the next repaint (without the finding) moves it on.
    if (!same) {
      this.findingFixFocus = undefined;
    }
    target.focus();
  }

  /** The findings card's markup, or nothing: only on the root panel's Properties tab, while the mode has findings. */
  public findingsCardHtml(): string {
    if (this.host.subjectValue !== "root" || this.host.tab !== "properties" || this.host.modeFindingsValue.length === 0) {
      return "";
    }
    const items = this.host.modeFindingsValue
      .map((found) => {
        const text = found.select
          ? `<button type="button" class="mode-finding-text" data-finding-select="${esc(found.id)}">${esc(found.message)}</button>`
          : `<p class="mode-finding-text">${esc(found.message)}</p>`;
        const fixes =
          found.fixes.length > 0
            ? `<div class="mode-finding-fixes">${found.fixes.map((fix) => `<button type="button" class="btn sm" data-finding-fix="${esc(found.id)}" data-fix-id="${esc(fix.id)}">${esc(fix.label)}</button>`).join("")}</div>`
            : "";
        return `<li class="mode-finding" data-finding="${esc(found.id)}" data-severity="${found.severity}">${text}${fixes}</li>`;
      })
      .join("");
    return `<ul class="mode-findings" data-mode-findings aria-label="${esc(this.host.words.text("inspector.findings.label"))}">${items}</ul>`;
  }

  /** The about card with the mode's buttons at its end (see {@link modeActions}); `body` as it is without any. */
  public withModeActions(body: string): string {
    if (this.host.modeActionsValue.length === 0 || this.host.tab !== "properties") {
      return body;
    }
    const buttons = `<div class="inspector-mode-actions" data-inspector-mode-actions>${this.host.modeActionsValue
      .map((action) => `<button type="button" class="btn" data-inspector-mode-action="${esc(action.id)}">${esc(action.label)}</button>`)
      .join("")}</div>`;
    const open = '<div class="inspector-about" data-inspector-about>';
    const at = body.indexOf(open);
    if (at < 0) {
      return `<div class="inspector-about" data-inspector-about>${buttons}</div>${body}`;
    }
    // The card's own closing tag: the first `</div>` that brings the depth back to the card's.
    const tags = /<div\b|<\/div>/g;
    tags.lastIndex = at + open.length;
    let depth = 1;
    for (let match = tags.exec(body); match; match = tags.exec(body)) {
      depth += match[0] === "</div>" ? -1 : 1;
      if (depth === 0) {
        return `${body.slice(0, match.index)}${buttons}${body.slice(match.index)}`;
      }
    }
    return body;
  }

  /** Whether one of the mode's buttons stands in for Delete (its `deleteLabel`): the footer then has none. */
  public modeActionReplacesDelete(): boolean {
    return this.host.modeActionsValue.some((action) => action.deleteLabel !== undefined);
  }

}
