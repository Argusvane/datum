/**
 * Try it, beside the rule in the Logic editor: a box for each answer the formula reads, the day
 * its clock reads when it reads one, and what the rule makes of them, worked out by the preview
 * runtime (the same fold the form runs, never the evaluator on its own). A cell of a section's
 * entries is tried row by row; a Go to rule's condition through a probe component.
 */
import type { Expression } from "../../core/expressions/expression.js";
import { defaultValidationMessage } from "../../core/localization/validation-messages.js";
import { kernelExprReadsClock } from "../../core/rules/evaluator/evaluator.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { EffectiveNodeState } from "../../core/state/effective-state.js";
import { ownValue } from "../../core/state/form-state.js";
import { baseTypeOf } from "../../registry/kinds.js";
import { isEmptyValue } from "../../validation/core/field-constraints.js";
import { authorCalendarDay } from "../author-day.js";
import type { BuilderController } from "../controller/builder-controller.js";
import type { FormulaFunctionTableSource } from "../formula/feel-functions.js";
import { formulaFieldKind, type FormulaField } from "../formula/formula-fields.js";
import { BuilderPreviewRuntime, type BuilderPreviewRuntimeOptions } from "../preview/builder-preview-runtime.js";
import { esc } from "../web-component/builder-shared.js";
import type { BuilderTextOptions } from "./builder-texts.js";
import type { LogicFormReads } from "./logic-form-reads.js";
import { pluginFunctionsOf, signaturesOf } from "./logic-formula-box.js";
import type { LogicJourneyHost } from "./logic-journey-host.js";
import { expressionReads, withNodeCopy } from "./logic-model.js";
import { routeToLabel, type LogicText } from "./logic-routes.js";
import { builderText } from "./logic-texts-en.js";
import type { LogicModel, LogicRuleKind } from "./logic-types.js";
import type { Working, WorkingExpression, WorkingRoute } from "./logic-working-copy.js";

/** The kinds a cell of a section's entries is tried for row by row, as the runtime reads them per entry. */
const TRY_ROW_KINDS: ReadonlySet<LogicRuleKind> = new Set([
  "show",
  "hide",
  "require",
  "validate",
  "enable",
  "readonly",
  "calculate",
  "default"
]);

/** How many rows Try it offers a cell of a section's entries. */
const TRY_ROWS = 2;

/** The component Try it adds to a copy of the tree to read a Go to rule's condition (see `routeResultHtml`). */
const ROUTE_PROBE_ID = "datum-route-probe";

const TICK_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 12l5 5 9-10"></path></svg>';

/** What the fields a rule reads come to in Try it: the form's answers, the day, and a cell's rows. */
export interface TrySignature {
  signature: string;
  read: FormulaField[];
  clock: boolean;
  /** For a cell of a section's entries: its own box and the cells its rule reads through `row.`, per row. */
  rowRead: Array<{ field: FormulaField; suffix: string }>;
  /** The cell's section's collection path, when it is one. */
  collection?: string;
}

/**
 * The `row.` paths a formula reads, in reading order, each once: the cells of its own entry a
 * rule on a cell reads (`row.qty`). A literal is no read.
 */
function rowReadsOf(expression: unknown): string[] {
  const out: string[] = [];
  const stack: unknown[] = [expression];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (let at = node.length - 1; at >= 0; at -= 1) {
        stack.push(node[at]);
      }
      continue;
    }
    if (node === null || typeof node !== "object") {
      continue;
    }
    const record = node as Record<string, unknown>;
    if (record.kind === "literal") {
      continue;
    }
    if (record.kind === "path") {
      const path = record.path;
      if (typeof path === "string" && path.startsWith("row.") && !out.includes(path)) {
        out.push(path);
      }
      continue;
    }
    const keys = Object.keys(record);
    for (let at = keys.length - 1; at >= 0; at -= 1) {
      stack.push(record[keys[at] as string]);
    }
  }
  return out;
}

/** A worked-out value in Try it's words: a list or flags object as its items, text as is. */
function tryValueText(value: unknown, separator: string): string {
  if (Array.isArray(value)) {
    return value.map((item) => tryValueText(item, separator)).join(separator);
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value as Record<string, unknown>)
      .filter(([, flag]) => flag === true)
      .map(([key]) => key)
      .join(separator);
  }
  return String(value);
}

/** What {@link LogicTryIt} reads of the surface it serves. */
export interface LogicTryItHost {
  root: ShadowRoot;
  /** The form's controller, which the surface may swap. */
  controller: () => BuilderController | undefined;
  /** The rule the editor works on. */
  working: () => Working | undefined;
  /** The tree the box's text stands for, or its parse problem. */
  expression: () => WorkingExpression;
  /** The surface's locale and catalog, for Try it's words (read through the Logic area's lookup). */
  textOptions: () => BuilderTextOptions;
  /** The form's tree as the surface reads it: its fields, labels and the cells of its sections' entries. */
  reads: LogicFormReads;
  /** The model as last painted, for a Go to rule's destination. */
  model: () => LogicModel | undefined;
  /** The Journeys mode's host, for the answers a step has reached. */
  journeyHost: () => LogicJourneyHost | undefined;
  /** The plugin functions the host wired. */
  functionSource: () => FormulaFunctionTableSource | undefined;
}

/** Try it's answers, its day and its drawing, for the open rule. */
export class LogicTryIt {
  private readonly host: LogicTryItHost;
  /** The answers typed into Try it, by component id; `$today` is the day the clock reads. */
  private readonly values = new Map<string, unknown>();
  /** The day Try it's clock reads, fixed when the rule opens, shown in a date box when the formula reads today(). */
  private today = authorCalendarDay(new Date());
  /** The Try it boxes as last drawn: the fields read, so a keystroke that changes none keeps the boxes. */
  private signature = "";
  private readonly text: LogicText = (key, params) => builderText(key, params, this.host.textOptions());

  public constructor(host: LogicTryItHost) {
    this.host = host;
  }

  /** A rule was opened: no answers, and the clock reads today. */
  public reset(): void {
    this.values.clear();
    this.today = authorCalendarDay(new Date());
  }

  /** Drops the typed answers. */
  public clear(): void {
    this.values.clear();
  }

  /**
   * An input or change in one of Try it's boxes (an answer, a flag, the day): the answer is kept
   * and the result alone is redrawn. `false` for a control that is not Try it's.
   */
  public onEdit(data: DOMStringMap, target: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): boolean {
    if (data.logicTry !== undefined) {
      const value = target instanceof HTMLInputElement && target.type === "checkbox" ? target.checked : target.value;
      if (value === "" || value === false) {
        this.values.delete(data.logicTry);
      } else {
        this.values.set(data.logicTry, value);
      }
      this.refreshResult();
      return true;
    }
    if (data.logicTryFlag !== undefined) {
      const flags = { ...((this.values.get(data.logicTryFlag) as Record<string, boolean> | undefined) ?? {}) };
      if ((target as HTMLInputElement).checked) {
        flags[target.value] = true;
      } else {
        delete flags[target.value];
      }
      if (Object.keys(flags).length === 0) {
        this.values.delete(data.logicTryFlag);
      } else {
        this.values.set(data.logicTryFlag, flags);
      }
      this.refreshResult();
      return true;
    }
    if (data.logicTryToday !== undefined) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(target.value)) {
        this.today = target.value;
        this.refreshResult();
      }
      return true;
    }
    return false;
  }

  /**
   * After a keystroke in the rule: Try it's boxes are redrawn only when the fields the formula
   * reads change; otherwise its answer alone.
   */
  public refresh(working: Working): void {
    const host = this.host.root.querySelector<HTMLElement>("[data-logic-try]");
    if (!host) {
      return;
    }
    // The boxes' html (which embeds the result) is built only when the fields read changed:
    // otherwise the result alone is refreshed, so one preview runtime runs per keystroke, not two.
    const next = this.signatureOf(working);
    if ((next?.signature ?? "") !== this.signature || host.innerHTML === "") {
      host.innerHTML = this.html(working, next);
    } else {
      this.refreshResult();
    }
  }

  private refreshResult(): void {
    const result = this.host.root.querySelector<HTMLElement>("[data-logic-try-result]");
    if (result) {
      result.innerHTML = this.resultHtml();
    }
  }

  /** The fields `working`'s formula reads, its clock and a cell's rows; `undefined` when Try it has nothing to try. */
  private signatureOf(working: Working): TrySignature | undefined {
    const expression = this.host.expression();
    // A Go to rule reads the form's answers but is about no field of its own.
    if (!expression.ok || !expression.expression || (!working.componentId && !working.route)) {
      return undefined;
    }
    if (working.kind === "filter" || working.kind === "gate") {
      return undefined;
    }
    const reads = this.host.reads;
    const read = this.fieldsRead(expression.expression);
    // A check is about its field's own answer, which `component` reads without naming it: its box comes first.
    if (working.kind === "validate") {
      const own = reads.formulaFields().find((field) => field.componentId === working.componentId);
      if (own && !read.includes(own)) {
        read.unshift(own);
      }
    }
    const clock = kernelExprReadsClock(expression.expression);
    // A cell of a section's entries is tried row by row: its own box and those of the cells its
    // rule reads through `row.`, once per row, beside the form's answers it reads.
    const cell = working.componentId !== undefined ? reads.rowCellOf(working.componentId) : undefined;
    if (cell === undefined || !TRY_ROW_KINDS.has(working.kind)) {
      return { signature: `${read.map((field) => field.path).join("|")}|${clock}`, read, clock, rowRead: [] };
    }
    const fields = reads.formulaFields();
    const cells = reads.rowFieldsAll();
    const ids: string[] = [working.componentId as string];
    for (const path of rowReadsOf(expression.expression)) {
      const within = path.slice("row.".length);
      const sibling = Object.keys(cells).find((id) => {
        const field = cells[id] as { collection: string; suffix: string };
        const key = field.suffix.slice(1);
        return field.collection === cell.collection && (within === key || within.startsWith(key + "."));
      });
      if (sibling !== undefined && !ids.includes(sibling)) {
        ids.push(sibling);
      }
    }
    const rowRead = ids
      .map((id) => {
        const field = fields.find((entry) => entry.componentId === id);
        const at = cells[id];
        return field !== undefined && at !== undefined ? { field, suffix: at.suffix } : undefined;
      })
      .filter((entry): entry is { field: FormulaField; suffix: string } => entry !== undefined);
    const formRead = read.filter((field) => !ids.includes(field.componentId ?? ""));
    return {
      signature: `${formRead.map((field) => field.path).join("|")}|${clock}|rows:${ids.join("|")}`,
      read: formRead,
      clock,
      rowRead,
      collection: cell.collection
    };
  }

  /** Try it's card for `working`: its boxes and its result; empty when the formula reads nothing to try. */
  public html(working: Working, known?: TrySignature | undefined): string {
    const computed = known ?? this.signatureOf(working);
    if (!computed) {
      this.signature = "";
      return "";
    }
    const { read, clock, rowRead, collection } = computed;
    this.signature = computed.signature;
    if (read.length === 0 && !clock && rowRead.length === 0) {
      return "";
    }
    const text = this.text;
    const formBoxes = read.map((field) => this.boxHtml(field, field.componentId ?? field.path)).join("");
    // Each row's boxes, at that row's keys (`items[0].qty`), under the row's name.
    let rowBoxes = "";
    if (collection !== undefined && rowRead.length > 0) {
      for (let at = 0; at < TRY_ROWS; at += 1) {
        rowBoxes += `<fieldset class="field try-row-boxes" data-logic-try-row="${at + 1}"><legend class="field-label">${esc(
          text("try.rowName", { row: String(at + 1) })
        )}</legend>${rowRead
          .map(({ field, suffix }) => this.boxHtml(field, `${collection}[${at}]${suffix}`))
          .join("")}</fieldset>`;
      }
    }
    const today = clock
      ? `<label class="field"><span class="field-label">${esc(text("try.today"))}</span><input type="date" data-logic-try-today value="${esc(this.today)}"></label>`
      : "";
    // The label is a row label above the box (the "Try it" heading), never a legend
    // over the box's border, so it cannot straddle the edge of the sunken panel.
    return `<div class="try-row"><h3 class="card-heading" id="logic-try-title">${esc(text("try.title"))}</h3><div class="try card-inset" role="group" aria-labelledby="logic-try-title"><div class="try-boxes">${formBoxes}${rowBoxes}${today}</div><p class="try-result" role="status" data-logic-try-result>${this.resultHtml()}</p></div></div>`;
  }

  /** One Try it box for `field`, its answer stored under `id` (a field's id, or a row's key for a cell). */
  private boxHtml(field: FormulaField, id: string): string {
    const value = this.values.get(id);
    if (field.kind === "boolean") {
      return `<label class="choice"><input type="checkbox" data-logic-try="${esc(id)}"${value === true ? " checked" : ""}> ${esc(field.label)}</label>`;
    }
    if (field.kind === "flags" && field.options.length > 0) {
      const flags = (value as Record<string, boolean> | undefined) ?? {};
      return `<fieldset class="field try-flags"><legend class="field-label">${esc(field.label)}</legend>${field.options
        .map(
          (option) =>
            `<label class="choice"><input type="checkbox" data-logic-try-flag="${esc(id)}" value="${esc(option.value)}"${flags[option.value] === true ? " checked" : ""}> ${esc(option.label)}</label>`
        )
        .join("")}</fieldset>`;
    }
    if (field.options.length > 0) {
      return `<label class="field"><span class="field-label">${esc(field.label)}</span><select data-logic-try="${esc(id)}"><option value=""></option>${field.options
        .map(
          (option) =>
            `<option value="${esc(option.value)}"${value === option.value ? " selected" : ""}>${esc(option.label)}</option>`
        )
        .join("")}</select></label>`;
    }
    const type = field.kind === "date" ? "date" : "text";
    return `<label class="field"><span class="field-label">${esc(field.label)}</span><input type="${type}" data-logic-try="${esc(id)}" value="${esc(value === undefined ? "" : String(value))}"></label>`;
  }

  /**
   * A Try it answer as the form stores it: digits typed for a number field as a number; a
   * choice's value and a text field's digits (a postal code, an id) stay text, as the form keeps them.
   * A plugin's or a binding's type (`gcds-number`) is read as the base the form's `kinds` map gives it.
   */
  private answerOf(id: string, value: unknown): unknown {
    if (typeof value !== "string" || value.trim() === "" || !Number.isFinite(Number(value))) {
      return value;
    }
    const reads = this.host.reads;
    // A row's key reads as its cell.
    const owner = reads.rowCellIdOfKey(id) ?? id;
    const field = reads.formulaFields().find((entry) => (entry.componentId ?? entry.path) === owner);
    let kind = field?.kind;
    const controller = this.host.controller();
    if (kind === "other" && field?.componentId !== undefined && controller) {
      const type = controller.snapshotNode(field.componentId)?.type;
      if (type !== undefined) {
        kind = formulaFieldKind(baseTypeOf(type, controller.definitionKinds(controller.openedKinds?.())));
      }
    }
    return kind === "number" ? Number(value) : value;
  }

  /** The fields a formula reads, in reading order, each once; a path into a field's value names the field. */
  private fieldsRead(expression: Expression): FormulaField[] {
    const fields = this.host.reads.formulaFields();
    const out: FormulaField[] = [];
    for (const path of expressionReads(expression)) {
      const field = fields.find(
        (entry) =>
          entry.path === path ||
          entry.componentId === path ||
          path.startsWith(entry.path + ".") ||
          (entry.componentId !== undefined && path.startsWith(entry.componentId + "."))
      );
      if (field && !out.includes(field)) {
        out.push(field);
      }
    }
    return out;
  }

  /** What the working rule makes of the Try it answers, in words, with the side it runs on. */
  private resultHtml(): string {
    const working = this.host.working();
    const controller = this.host.controller();
    const expression = this.host.expression();
    if (working?.route && controller && expression.ok && expression.expression) {
      return this.routeResultHtml(working.route, controller, expression.expression);
    }
    if (!working?.componentId || !controller || !expression.ok || !expression.expression) {
      return "";
    }
    const spine = withNodeCopy(controller.snapshot(), working.componentId);
    if (!spine) {
      return "";
    }
    const root = spine.root;
    const node = spine.node;
    // The tree itself, whatever its run scope: Try it shows the rule's result, which for a
    // server-only rule is the server's (the browser side would skip it). A default is tried as
    // a calculation: it seeds an empty answer once, so only the value it works out is of interest.
    const rules = { ...((node.rules as Record<string, unknown> | undefined) ?? {}) };
    if (working.kind === "default") {
      delete rules.defaultValue;
      rules.value = expression.expression;
    } else {
      rules[working.ruleKey] = expression.expression;
    }
    node.rules = rules as NonNullable<ComponentNode["rules"]>;
    const source = this.host.functionSource();
    const functions = pluginFunctionsOf(source);
    const options: BuilderPreviewRuntimeOptions = {
      locale: controller.currentLocale(),
      ...(controller.translations() !== undefined ? { translations: controller.translations() } : {}),
      ...(controller.translationCatalog() !== undefined ? { translationCatalog: controller.translationCatalog() } : {}),
      today: this.today,
      signatures: signaturesOf(source),
      ...(functions !== undefined ? { functions } : {})
    };
    let runtime: BuilderPreviewRuntime;
    try {
      runtime = new BuilderPreviewRuntime(root, options);
    } catch {
      return "";
    }
    for (const [id, value] of this.values) {
      runtime.setValue(id, this.answerOf(id, value));
    }
    const text = this.text;
    const componentId = working.componentId;
    const label = this.host.reads.labelOf(componentId);
    const states = runtime.effectiveStatesMap();
    const type = controller.snapshotNode(componentId)?.type ?? "";
    /** What the rule makes of one reading: the field's state, requiredness, answer key and verdict there. */
    const outcomeOf = (reading: {
      state: EffectiveNodeState | undefined;
      required: boolean;
      key: string;
      invalid: boolean;
    }): string | undefined => {
      const state = reading.state;
      switch (working.kind) {
        case "show":
        case "hide":
        case "show-step":
        case "hide-step":
          return text(state?.visible === false ? "try.hidden" : "try.shown", { field: label });
        case "require":
          return text(reading.required ? "try.required" : "try.notRequired", { field: label });
        case "validate": {
          // As the form judges it: an empty answer is never checked; otherwise the fold's verdict.
          const value = ownValue(runtime.state().values, reading.key);
          // The stage's own test, so a checkbox answered false is empty here as it is to the form.
          if (isEmptyValue(value, type)) {
            return text("try.unchecked", { field: label });
          }
          if (reading.invalid) {
            const message =
              working.message.trim() ||
              defaultValidationMessage("rule", controller.currentLocale(), {
                translations: controller.translations()
              }) ||
              "";
            return text("try.refused", { field: label, message });
          }
          return text("try.accepted", { field: label });
        }
        case "enable":
          return text(state?.disabled ? "try.disabled" : "try.enabled", { field: label });
        case "readonly":
          return text(state?.readonly ? "try.readonly" : "try.editable", { field: label });
        case "calculate":
        case "default": {
          const value = ownValue(runtime.state().values, reading.key);
          return value === undefined || value === null || value === ""
            ? text("try.empty", { field: label })
            : text("try.value", { field: label, value: tryValueText(value, text("tryValue.sep")) });
        }
        default:
          return undefined;
      }
    };
    // A cell of a section's entries is read per row, as the runtime reads it: `row.`,
    // `rowIndex()` and `rowCount()` bound to that row, its state, requiredness and check there.
    const cell = TRY_ROW_KINDS.has(working.kind) ? this.host.reads.rowCellOf(componentId) : undefined;
    let outcome: string | undefined;
    if (cell !== undefined) {
      const failing = runtime.invalidRowMap();
      const parts: string[] = [];
      for (let at = 0; at < TRY_ROWS; at += 1) {
        const entry = `${cell.collection}[${at}]`;
        const key = entry + cell.suffix;
        const read = outcomeOf({
          state: runtime.rowState(entry, componentId) ?? states.get(componentId),
          required: runtime.rowRequired(entry, componentId) ?? runtime.requiredMap().get(componentId) === true,
          key,
          invalid: failing[key] === true
        });
        if (read === undefined) {
          return "";
        }
        parts.push(text("try.row", { row: String(at + 1), outcome: read }));
      }
      outcome = parts.join(text("try.rowSep"));
    } else {
      outcome = outcomeOf({
        state: states.get(componentId),
        required: runtime.requiredMap().get(componentId) === true,
        key: componentId,
        invalid: runtime.invalidMap()[componentId] === true
      });
    }
    if (outcome === undefined) {
      return "";
    }
    let side: string;
    if (working.run === "server" || working.run === "server-secret") {
      side = text("try.serverOnly");
    } else if (working.run === "browser") {
      side = text("try.browserOnly");
    } else {
      side = text("try.bothSides");
    }
    return `${TICK_SVG}<span>${esc(outcome)}</span><span class="word side">${esc(side)}</span>`;
  }

  /**
   * What the condition of a Go to rule makes of the Try it answers: taken or not. Worked out by
   * the same fold the form runs, through a probe the preview runtime holds for the occasion (a
   * component whose visibility is the condition), so a clock and the plugin functions behave as
   * they do everywhere else. The probe is never in the form.
   */
  private routeResultHtml(route: WorkingRoute, controller: BuilderController, expression: Expression): string {
    const root = withNodeCopy(controller.snapshot(), controller.rootId())?.root;
    if (!root) {
      return "";
    }
    const slot = Object.keys(root.children ?? {})[0] ?? "content";
    const probe: ComponentNode = {
      id: ROUTE_PROBE_ID,
      type: "text",
      rules: { visibleWhen: expression }
    } as unknown as ComponentNode;
    root.children = { ...(root.children ?? {}), [slot]: [...(root.children?.[slot] ?? []), probe] };
    const source = this.host.functionSource();
    const functions = pluginFunctionsOf(source);
    let runtime: BuilderPreviewRuntime;
    try {
      runtime = new BuilderPreviewRuntime(root, {
        locale: controller.currentLocale(),
        ...(controller.translations() !== undefined ? { translations: controller.translations() } : {}),
        ...(controller.translationCatalog() !== undefined
          ? { translationCatalog: controller.translationCatalog() }
          : {}),
        today: this.today,
        signatures: signaturesOf(source),
        ...(functions !== undefined ? { functions } : {})
      });
    } catch {
      return "";
    }
    // The path tries a step's rules over the answers of the steps it has reached, this one's among them: an
    // answer asked on a later step is not there yet, so Try it leaves it out as the path does.
    const asked = this.host.journeyHost()?.askedThrough(route.journeyId, route.pageId);
    const reads = (id: string): boolean => asked === undefined || asked.includes(id);
    for (const [id, value] of this.values) {
      if (reads(id)) {
        runtime.setValue(id, this.answerOf(id, value));
      }
    }
    // Taken only when the condition holds: a probe the runtime gives no state is not a yes.
    const taken = runtime.effectiveStatesMap().get(ROUTE_PROBE_ID)?.visible === true;
    const text = this.text;
    const model = this.host.model();
    const target = (model ? routeToLabel(model, route, text) : undefined) ?? "…";
    const later = this.fieldsRead(expression).filter((field) => !reads(field.componentId ?? field.path));
    const note =
      later.length > 0
        ? `<span class="muted small" data-logic-try-later>${esc(text("try.route.later", { fields: later.map((field) => field.label).join(", ") }))}</span>`
        : "";
    return `${TICK_SVG}<span>${esc(text(taken ? "try.route.taken" : "try.route.notTaken", { target }))}</span><span class="word side">${esc(text("try.bothSides"))}</span>${note}`;
  }
}
