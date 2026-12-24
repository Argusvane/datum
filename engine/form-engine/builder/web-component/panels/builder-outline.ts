/**
 * The outline panel: the component tree as a selectable list, docked beside the
 * canvas by the shell's activity strip. It is the index of the form — every component,
 * including the ones the canvas is not painting, with a marker on those — and the way to reach
 * a component gated behind a rule. Navigation only: a row selects, and the inspector's footer
 * is where a component is deleted.
 *
 * A docked panel hears every controller change, per-keystroke draft edits included, so it
 * repaints only when what it shows changed: the tree's shape and labels, the hidden set, the
 * selection.
 */
import { walkTreeView, type NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import { canDefineCustomElements } from "../../../render/web-component/custom-element-base.js";
import { BuilderPanelElement } from "../builder-panels.js";
import { applyTreeIndents, treeTabHtml } from "../shared/properties-panel.js";
import { builderTokens, TREE_STYLES } from "../shared/styles.js";
import { esc } from "../shared/markup.js";
import { rootStyleMarkup } from "../../../render/web-component/root-styles.js";
import { historyKeyStep } from "../shared/history-key.js";
import { captureFocusSnapshot, restoreFocusSnapshot } from "../shared/focus-snapshot.js";
import { attrSelector } from "../shared/selectors.js";

export const DATUM_BUILDER_OUTLINE_TAG = "datum-builder-outline";

/** What the outline draws, flattened, so two paints that would look the same can be told apart cheaply. */
function treeSignature(view: NestedTreeNodeView): string {
  const parts: string[] = [];
  walkTreeView(view, (node, depth) => {
    parts.push(`${depth}:${node.id}:${node.type}:${node.label}`);
  });
  return parts.join("\n");
}

export class DatumBuilderOutlineElement extends BuilderPanelElement {
  private bound = false;
  private signature: string | undefined;
  private hiddenSource: (() => ReadonlySet<string>) | undefined;
  /** The words moved: the outline draws again, whatever it drew last. */
  protected override onWordsChange(): void {
    this.signature = undefined;
    this.paint();
  }

  /**
   * Which components the canvas is currently hiding (a false `rules.visibleWhen`, or `hidden`),
   * read on every paint. The shell points this at the canvas; a panel used on its own marks none.
   */
  public set hiddenIds(source: (() => ReadonlySet<string>) | undefined) {
    this.hiddenSource = source;
    this.signature = undefined;
    this.paint();
  }

  public get hiddenIds(): (() => ReadonlySet<string>) | undefined {
    return this.hiddenSource;
  }

  protected override onIconsChange(): void {
    this.signature = undefined;
    this.paint();
  }

  protected render(): void {
    if (!this.ctrl) {
      this.root.innerHTML = `${rootStyleMarkup(this.root, "panel", builderTokens())}<div class="panel card-stack"><div class="card empty-state"><p>${esc(this.words.text("shell.noController"))}</p></div></div>`;
      this.signature = undefined;
      return;
    }
    const view = this.ctrl.treeView();
    const hidden = this.hiddenSource?.() ?? new Set<string>();
    const selectedId = this.ctrl.selectedComponentId();
    const signature = `${treeSignature(view)}\n#${[...hidden].sort().join(",")}\n@${selectedId ?? ""}`;
    if (signature === this.signature && this.root.querySelector("[data-outline-list]")) {
      return;
    }
    this.signature = signature;
    // A row that has focus keeps it, so the next Undo is heard; focus elsewhere is left there.
    const focus = captureFocusSnapshot(this.root, (row) =>
      row.dataset.treeSelect === undefined ? undefined : attrSelector("data-tree-select", row.dataset.treeSelect)
    );
    this.root.innerHTML = `
      ${rootStyleMarkup(this.root, "panel", `${builderTokens()}${TREE_STYLES}${this.iconCss()}`)}
      <div class="panel card-stack">
        <div class="card"><h2 class="card-title">${esc(this.words.text("outline.title"))}</h2></div>
        <div class="card" data-outline-list>${treeTabHtml(view, {
          selectedId,
          hiddenIds: hidden,
          deletable: false,
          words: this.words.options(),
          ...(view.type === "journey" ? { note: this.words.text("outline.journeyNote") } : {})
        })}</div>
      </div>`;
    applyTreeIndents(this.root);
    this.bind();
    // The selected row is brought into view: a selection made on the canvas or from the
    // palette may sit far down a long form.
    const active = this.root.querySelector<HTMLElement>(".tree-select.active");
    if (active && typeof active.scrollIntoView === "function") {
      active.scrollIntoView({ block: "nearest" });
    }
    if (focus && !restoreFocusSnapshot(this.root, focus)) {
      // Its component is gone (an Undo of an add): the selected row, else the form's.
      (active ?? this.root.querySelector<HTMLElement>("[data-tree-select]"))?.focus();
    }
  }

  private bind(): void {
    if (this.bound) {
      return;
    }
    this.bound = true;
    this.root.addEventListener("click", (event) => {
      const row = (event.target as Partial<Element>).closest?.<HTMLElement>("[data-tree-select]");
      const id = row?.dataset.treeSelect;
      if (id !== undefined) {
        // Safari gives a button pressed with the pointer no focus, and Undo is heard on the row.
        row!.focus({ preventScroll: true });
        // Asks first when the selection has unsaved edits — the prompt shows in the
        // properties panel, where Save and Cancel live.
        this.ctrl?.requestSelect(id);
      }
    });
    this.root.addEventListener("keydown", (event) => {
      const keyEvent = event as KeyboardEvent;
      const step = historyKeyStep(keyEvent);
      if (step) {
        keyEvent.preventDefault();
        // Through the shell's one Undo when it set one: a Step view undoes over the form and the journey.
        this.stepHistory(step);
      }
    });
  }
}

export function defineBuilderOutline(): void {
  if (!canDefineCustomElements()) {
    return;
  }
  if (!customElements.get(DATUM_BUILDER_OUTLINE_TAG)) {
    customElements.define(DATUM_BUILDER_OUTLINE_TAG, DatumBuilderOutlineElement);
  }
}
