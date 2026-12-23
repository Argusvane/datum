/**
 * The Journeys mode's Rules tab (`BuilderMode.inspector.rules`): what the inspector offers for a
 * node of a journey's tree. A route's condition is edited in the Logic workspace's Go to rule and a
 * page has none, so neither has a Rules tab; a worked-out value's expression is its `value`; a
 * page-only field takes the conditions its type takes on the form. The field boxes offer the form's
 * fields a condition may read, and a page-only field's rule the journey's own fields too.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { collectionPathOf, holdsData } from "../../core/tree/data-scope.js";
import { formulaFieldsOf, type FormulaField } from "../formula/formula-fields.js";
import { treeViewLabels } from "../tree-editor/nested-tree-view.js";
import type { InspectorChoice } from "../property-editor/inspector-model.js";
import { applicableRuleDescriptors, type RuleDescriptor } from "../property-editor/rules-model.js";
import { ruleFieldOptions } from "../web-component/builder-shared.js";
import type { BuilderModeRules, BuilderModeWays } from "../web-component/shell/builder-modes.js";
import { PRESENTATION_REFERENCE_TYPE, PRESENTATION_VALUE_TYPE } from "../../core/schema/journey.js";
import { JOURNEY_FIELD_TYPE, JOURNEY_PAGE_TYPE, JOURNEY_ROOT_TYPE, JOURNEY_ROUTE_TYPE } from "./journey-mode-model.js";
import type { JourneyDesigner } from "./journey-designer.js";
import type { JourneyEntry } from "./journey-mode-entry.js";
import type { JourneyBuilderModeOptions } from "./journey-builder-mode-types.js";

/** A worked-out value's expression, on the Rules tab: stored as the node's `value`. */
const WORKED_OUT_RULES: readonly RuleDescriptor[] = [
  {
    key: "value",
    label: "Worked out as",
    description:
      "Worked out in the browser from this page's own fields, whenever one changes, into the form field the value names; the server checks the result with that field's own rules.",
    kind: "value",
    target: { propertyPath: "value" }
  }
];

const NO_RULES: readonly RuleDescriptor[] = [];

/** The designer's own node types and a reference: everything else on a journey's tree is a node of the journey's own. */
function isOwnType(type: string): boolean {
  return (
    type !== JOURNEY_ROOT_TYPE &&
    type !== JOURNEY_PAGE_TYPE &&
    type !== JOURNEY_ROUTE_TYPE &&
    type !== JOURNEY_FIELD_TYPE &&
    type !== PRESENTATION_REFERENCE_TYPE
  );
}

/** What the Rules tab reads of the mode. */
export interface JourneyRulesHost {
  readonly options: Pick<JourneyBuilderModeOptions, "form" | "isValueless">;
  /** The designer, once its chunk is in. */
  designer(): JourneyDesigner | undefined;
  /** The journey on the page, when its designer is built. */
  builtEntry(): JourneyEntry | undefined;
  /** The form's tree as committed. */
  formRoot(): ComponentNode;
  /** The language the form is previewed in. */
  locale(): string;
  /** A step's Go to rules, as its Logic tab lists them. */
  ways(nodeId: string): BuilderModeWays | undefined;
}

/** The Rules tab of the journey on the page. */
export class JourneyRulesTab {
  private readonly host: JourneyRulesHost;
  /** Which form components a condition may read, per form change. */
  private readableMemo: Set<string> | undefined;
  /** The Rules tab's descriptors for each page-only type, kept so the tab never sees a new list for the same type. */
  private readonly ownRulesMemo = new Map<string, readonly RuleDescriptor[]>();

  constructor(host: JourneyRulesHost) {
    this.host = host;
  }

  /** The Rules tab's seam (`BuilderMode.inspector.rules`). Kept as one object: the inspector drops its rule edits in progress when it changes. */
  public readonly rules: BuilderModeRules = {
    // A page has no condition of its own (branching is a route's), and a route's condition is
    // edited in the Logic workspace's Go to rule, so neither has a Rules tab.
    descriptors: (nodeType) => {
      if (nodeType === PRESENTATION_VALUE_TYPE) {
        return WORKED_OUT_RULES;
      }
      return isOwnType(nodeType) ? this.ownRules(nodeType) : NO_RULES;
    },
    fieldOptions: (nodeId) => this.ruleFieldOptions(nodeId),
    formulaFields: (nodeId) => this.ruleFormulaFields(nodeId),
    // A step's Logic tab lists its Go to rules, each opened in the Logic editor.
    ways: (nodeId) => this.host.ways(nodeId),
    note: (nodeId) => {
      const type = this.host.builtEntry()?.controller.editedNode(nodeId)?.type;
      if (type === PRESENTATION_VALUE_TYPE) {
        return "A worked-out value reads the own fields of its page by their ids; the form's fields and other pages' are not available to it.";
      }
      return type !== undefined && isOwnType(type)
        ? "A page-only field's rule runs in the browser alone; it reads the form's answers and this journey's own fields by id."
        : "A journey's condition reads the form's answers by component id; row., ancestor. and host. paths are not available to it.";
    }
  };

  /** The form changed: which of its components a condition may read is worked out again. */
  public formChanged(): void {
    this.readableMemo = undefined;
  }

  /**
   * The Rules tab of a page-only field: the conditions its type takes on the form —
   * shown, required (where the type offers Required), enabled, read-only — never a calculation,
   * a default or an option filter, which a presentation's own fields do not have (v1).
   */
  private ownRules(type: string): readonly RuleDescriptor[] {
    let found = this.ownRulesMemo.get(type);
    if (!found) {
      found = applicableRuleDescriptors(type, {
        offersRequired: this.host.options.form.typeOffersRequired(type),
        holdsData: false
      }).filter(
        (descriptor) =>
          descriptor.kind === "condition" && descriptor.key !== "filter" && descriptor.key !== "navigationGating"
      );
      this.ownRulesMemo.set(type, found);
    }
    return found;
  }

  /**
   * What a rule's field box offers for the node being edited: a route's condition reads the
   * form's fields; a worked-out value the own fields of its page; a
   * page-only field's rule the form's fields and the journey's own (the designer's to list).
   */
  private ruleFieldOptions(nodeId: string): InspectorChoice[] {
    const entry = this.host.builtEntry();
    const own = entry ? this.host.designer()?.ownRuleFields(entry.controller.previewSnapshot(), nodeId) : undefined;
    if (own === undefined) {
      return this.conditionFieldOptions();
    }
    return own.alone ? own.choices : [...this.conditionFieldOptions(), ...own.choices];
  }

  /**
   * The same fields as {@link ruleFieldOptions}, for the formula editor: the form's with their
   * kinds and options (`formulaFieldsOf` over the committed form, labelled as the outline
   * labels them), a designer's own fields as fields of no particular kind.
   */
  private ruleFormulaFields(nodeId: string): FormulaField[] {
    const choices = this.ruleFieldOptions(nodeId);
    const form = this.host.options.form;
    const labels = treeViewLabels(form.treeView());
    const known = new Map(
      formulaFieldsOf(this.host.formRoot(), {
        labelOf: (componentId) => labels.get(componentId),
        locale: this.host.locale(),
        kinds: form.definitionKinds(form.openedKinds?.())
      }).map((field) => [field.path, field])
    );
    return choices.map(
      (choice) => known.get(choice.value) ?? { path: choice.value, label: choice.label, kind: "other", options: [] }
    );
  }

  /** The form components a condition may read (Rules tab): answer-holding, outside every repeating section. */
  private conditionFieldOptions(): InspectorChoice[] {
    if (!this.readableMemo) {
      const readable = new Set<string>();
      const visit = (node: ComponentNode, inEntries: boolean): void => {
        const entries = inEntries || collectionPathOf(node) !== undefined;
        if (
          !entries &&
          holdsData(node, this.host.options.isValueless ? { isValueless: this.host.options.isValueless } : {})
        ) {
          readable.add(node.id);
        }
        for (const group of Object.values(node.children ?? {})) {
          for (const child of group) {
            visit(child, entries);
          }
        }
      };
      for (const group of Object.values(this.host.formRoot().children ?? {})) {
        for (const child of group) {
          visit(child, false);
        }
      }
      this.readableMemo = readable;
    }
    const readable = this.readableMemo;
    return ruleFieldOptions(this.host.options.form.treeView(), undefined).filter((choice) =>
      readable.has(choice.value)
    );
  }
}
