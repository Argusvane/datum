/**
 * What the Logic surface reads of the form's tree: the fields a formula may read, every
 * component's label, the cells of each section's entries, a component's stored check words,
 * "When hidden" default and `print.show`, and what a new rule of a kind can be for. The lists are
 * built once per change of the tree (the surface's change stamp) and kept.
 */
import { kernelFoldHoldsOwnAnswer } from "../../core/state/submittable-fold.js";
import {
  DEFAULT_HIDDEN_VALUE_BEHAVIOR,
  defaultHiddenValueBehaviorFor,
  type HiddenValueBehavior
} from "../../core/state/effective-state.js";
import { DATA_GRID_COMPONENT_TYPE, normalizeDataGrids } from "../../core/schema/data-grid.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { collectNodes } from "../../core/tree/walk.js";
import { kernelRowFields } from "../../validation/wasm/kernel/field-constraints.js";
import type { BuilderController } from "../controller/builder-controller.js";
import { formulaFieldsOf, type FormulaField } from "../formula/formula-fields.js";
import type { LogicRuleKind } from "./logic-types.js";

/** Where a cell of a section's entries sits: its section's collection path and its key within an entry. */
export interface LogicRowCell {
  collection: string;
  suffix: string;
}

/** What {@link LogicFormReads} reads of the surface it serves. */
export interface LogicFormReadsHost {
  /** The form's controller, which the surface may swap. */
  controller: () => BuilderController | undefined;
  /** Bumped by every change of the tree: the key the lists are kept under. */
  stamp: () => number;
}

/** The form's tree as the Logic surface reads it. */
export class LogicFormReads {
  private readonly host: LogicFormReadsHost;
  private fieldsMemo: { stamp: number; ctrl: BuilderController; locale: string; fields: FormulaField[] } | undefined;
  private labelsMemo:
    { stamp: number; ctrl: BuilderController; locale: string; labels: Map<string, string> } | undefined;
  /** The cells of every section's entries (`kernelRowFields`), read once per edit of the tree. */
  private rowFieldsMemo: { stamp: number; ctrl: BuilderController; fields: Record<string, LogicRowCell> } | undefined;

  public constructor(host: LogicFormReadsHost) {
    this.host = host;
  }

  /** The fields a formula may read: every component holding an answer, by id, with the labels the tree shows. */
  public formulaFields(): FormulaField[] {
    const controller = this.host.controller();
    if (!controller) {
      return [];
    }
    const locale = controller.currentLocale();
    const memo = this.fieldsMemo;
    const stamp = this.host.stamp();
    if (memo !== undefined && memo.stamp === stamp && memo.ctrl === controller && memo.locale === locale) {
      return memo.fields;
    }
    const labels = this.treeLabels();
    const fields = formulaFieldsOf(controller.snapshot(), {
      labelOf: (id) => labels.get(id),
      locale,
      translations: controller.translations(),
      translationCatalog: controller.translationCatalog(),
      kinds: controller.definitionKinds(controller.openedKinds?.())
    });
    this.fieldsMemo = { stamp, ctrl: controller, locale, fields };
    return fields;
  }

  public labelOf(componentId: string | undefined): string {
    if (!componentId) {
      return "";
    }
    return this.treeLabels().get(componentId) ?? componentId;
  }

  /** Every component's label as the tree shows it (the controller's view, resolved for its locale). */
  private treeLabels(): Map<string, string> {
    const labels = new Map<string, string>();
    const controller = this.host.controller();
    if (!controller) {
      return labels;
    }
    // Asked on every keystroke in the box (Try it's result) and more than once a paint: built once per change.
    const locale = controller.currentLocale();
    const memo = this.labelsMemo;
    const stamp = this.host.stamp();
    if (memo !== undefined && memo.stamp === stamp && memo.ctrl === controller && memo.locale === locale) {
      return memo.labels;
    }
    this.labelsMemo = { stamp, ctrl: controller, locale, labels };
    const walkView = (view: ReturnType<BuilderController["treeView"]>): void => {
      labels.set(view.id, view.label || view.id);
      for (const slot of view.slots) {
        for (const child of slot.children) {
          walkView(child);
        }
      }
    };
    walkView(controller.treeView());
    return labels;
  }

  private allNodes(): Array<{ node: ComponentNode; label: string }> {
    const controller = this.host.controller();
    if (!controller) {
      return [];
    }
    const labels = this.treeLabels();
    return collectNodes(controller.snapshot()).map((node) => ({ node, label: labels.get(node.id) ?? node.id }));
  }

  /** A cell of a section's entries: where its answer sits in an entry; `undefined` for any other node. */
  public rowCellOf(id: string): LogicRowCell | undefined {
    const cells = this.rowFieldsAll();
    return Object.prototype.hasOwnProperty.call(cells, id) ? cells[id] : undefined;
  }

  /** The cells of every section's entries, as the runtime and the kernel place them (`kernelRowFields`). */
  public rowFieldsAll(): Record<string, LogicRowCell> {
    const controller = this.host.controller();
    if (!controller) {
      return {};
    }
    const memo = this.rowFieldsMemo;
    const stamp = this.host.stamp();
    if (memo !== undefined && memo.stamp === stamp && memo.ctrl === controller) {
      return memo.fields;
    }
    const fields = kernelRowFields(normalizeDataGrids(controller.snapshot()));
    this.rowFieldsMemo = { stamp, ctrl: controller, fields };
    return fields;
  }

  /** The cell a row's key (`items[0].qty`) is the answer of; `undefined` for any other key. */
  public rowCellIdOfKey(key: string): string | undefined {
    const at = /^(.+)\[(0|[1-9]\d*)\](\..+)$/.exec(key);
    if (!at) {
      return undefined;
    }
    const cells = this.rowFieldsAll();
    return Object.keys(cells).find((id) => cells[id]?.collection === at[1] && cells[id]?.suffix === at[3]);
  }

  /** A component's `messages.rule` as stored: a check's words. */
  public storedRuleMessage(componentId: string): unknown {
    const controller = this.host.controller();
    const messages = controller
      ? (controller.snapshotNode(componentId)?.configuration as Record<string, unknown> | undefined)?.messages
      : undefined;
    return messages && typeof messages === "object" ? (messages as Record<string, unknown>).rule : undefined;
  }

  /**
   * What `componentId`'s hidden answer does while its configuration names nothing: left out of the
   * submission, unless it asks to be required or validated while hidden (`defaultHiddenValueBehaviorFor`,
   * the rule the inspector's "When hidden" row and the runtime read too).
   */
  public hiddenDefaultOf(componentId: string | undefined): HiddenValueBehavior {
    const controller = this.host.controller();
    const node = componentId !== undefined && controller ? controller.snapshotNode(componentId) : undefined;
    return node ? defaultHiddenValueBehaviorFor(node.configuration) : DEFAULT_HIDDEN_VALUE_BEHAVIOR;
  }

  /** A component's `print.show` as stored. */
  public printShowOf(componentId: string): string | undefined {
    const controller = this.host.controller();
    const configuration = controller
      ? (controller.snapshotNode(componentId)?.configuration as Record<string, unknown> | undefined)
      : undefined;
    const show = (configuration?.print as Record<string, unknown> | undefined)?.show;
    return typeof show === "string" ? show : undefined;
  }

  /** What a new rule of `kind` can be for. */
  public targetChoices(kind: LogicRuleKind): Array<{ id: string; label: string }> {
    const controller = this.host.controller();
    if (!controller) {
      return [];
    }
    const nodes = this.allNodes().filter(({ node }) => node.id !== controller.rootId());
    // A row-count bound is a grid's alone.
    if (kind === "min-rows" || kind === "max-rows") {
      return nodes
        .filter(({ node }) => node.type === DATA_GRID_COMPONENT_TYPE)
        .map(({ node, label }) => ({ id: node.id, label }));
    }
    if (kind === "show-step" || kind === "hide-step") {
      return nodes.filter(({ node }) => node.type === "step").map(({ node, label }) => ({ id: node.id, label }));
    }
    if (kind === "show" || kind === "hide") {
      return nodes.filter(({ node }) => node.type !== "step").map(({ node, label }) => ({ id: node.id, label }));
    }
    // A field inside a repeating section is offered too: Require and Validate are read per row.
    return nodes
      .filter(({ node }) => kernelFoldHoldsOwnAnswer(node))
      .map(({ node, label }) => ({ id: node.id, label }));
  }
}
