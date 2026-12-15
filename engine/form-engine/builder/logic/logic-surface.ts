/**
 * The Logic workspace's surface: every rule of the form
 * as a sentence, filtered by kind and grouped by step, with an editor for the one chosen. Loaded
 * in a chunk of its own the first time the author opens Logic (`logic-loader.ts`), and drawn
 * where the canvas is in Form.
 *
 * The editor is the formula builder: a
 * rule is one formula in a box that reads as a sentence, with Field and Runs in its head, a
 * helper row, a "Reads as" line, Try it and the foot. The box is the plain textarea first
 * (`formula/formula-textarea.ts`) and the CodeMirror editor once its chunk lands
 * (`formula/formula-editor-loader.ts`); on a failed load the textarea stays with a Retry. The
 * box's DOM is kept across repaints (moved into the fresh slot), as the JSON viewer's is.
 *
 * Paint contract: a keystroke in the box never repaints. The editor's `onChange` writes the
 * working copy and refreshes the live parts (the "Not applied" flag, the summary line, "Reads
 * as", Try it); `onCommit` does the same, since nothing structural changes on a blur and a
 * repaint under a mousedown would swallow the click on Apply. Structural changes (the field, the
 * run scope, the kind) repaint. `onCommit` is `onChange`, not a
 * repaint, because Apply's own mousedown blurs the box, and a repaint under the mousedown would
 * swallow the click.
 *
 * Every word the surface draws comes from the builder text catalog (`builder-texts.ts`) through
 * `text()`, with the surface's `locale` and `catalog`: the rule kinds (`logic.kind.*`), the
 * editor's rows and foot (`logic.editor.*`), Try it (`try.*`) and the findings (`logic.diag.*`).
 * No English is written into the markup, so a host's catalog reaches all of it.
 *
 * It edits the form's controller for the form's rules; a journey's Go to rule is
 * edited the same way, in a copy, but written through the Journeys mode's host
 * (`logic-journey-host.ts`) to that journey's own controller, never to the form's. A rule is worked on in a copy of its own and
 * written with Apply as one undo step (`setProperties`), always as text: a bare string, or the
 * object form `{ formula, run }` when it runs somewhere other than both sides. A rule stored as
 * a tree opens printed and is written back as text only when edited. Discard drops the copy.
 * While the copy differs from the tree the surface is the controller's leave guard, so a
 * workspace switch or the host's Save asks first, with the same prompt as the inspector's.
 */
import { rootStyleMarkup } from "../../render/web-component/root-styles.js";
import type { BuilderController, BuilderChangeReason } from "../controller/builder-controller.js";
import {
  builderTokens,
  composingKey,
  esc,
  unsavedChangesPromptHtml,
  unsavedAnswerOf
} from "../web-component/builder-shared.js";
import { SURFACE_SHEET_STYLES, SurfaceSheet } from "../web-component/shared/surface-sheet.js";
import { canDefineCustomElements } from "../../render/web-component/custom-element-base.js";
import { BuilderControllerElement } from "../web-component/controller-element.js";
import { defaultValidationMessage } from "../../core/localization/validation-messages.js";
import type { RunScope } from "../../core/expressions/expression.js";
import { DEFAULT_HIDDEN_VALUE_BEHAVIOR, type HiddenValueBehavior } from "../../core/state/effective-state.js";
import type { FormDefinition } from "../../core/schema/types.js";
import { feelName, formulaSignaturesKey, type FormulaFunctionTableSource } from "../formula/feel-functions.js";
import { FORMULA_EDITOR_STYLES } from "../formula/formula-editor-styles.js";
import { loadFormulaEditor, type FormulaEditorModule } from "../formula/formula-editor-loader.js";
import type { BuilderTextCatalog, BuilderTextKey, BuilderTextOptions } from "./builder-texts.js";
import { LOGIC_EN, areaWords, builderPlural, builderText } from "./logic-texts-en.js";
import {
  buildLogicModelAndWords,
  createLogicWords,
  failedLogicModel,
  rulesForFilter,
  type LogicWords
} from "./logic-model.js";
import {
  logicJourneyHostOf,
  watchLogicJourneyHost,
  type LogicJourneyHost,
  type LogicOpenRequest,
  type LogicRouteRef
} from "./logic-journey-host.js";
import type { LogicFilterId, LogicJourneySummary, LogicModel, LogicRule, LogicRuleKind } from "./logic-types.js";
import type {
  BuilderLogicOpenTestDetail,
  BuilderLogicWriteTestDetail,
  TestsPinsOf
} from "../form-tests/tests-model.js";
import { showBuilderModal } from "../web-component/shared/modal-place.js";
import { cssAttrValue } from "../web-component/shared/selectors.js";
import {
  attributesSelector,
  captureFocusSnapshot,
  restoreFocusSnapshot,
  type FocusSnapshot
} from "../web-component/shared/focus-snapshot.js";
import { LogicFormReads } from "./logic-form-reads.js";
import { LogicFormulaBox, signaturesOf } from "./logic-formula-box.js";
import {
  journeyOf,
  ordinalText,
  parseRouteKey,
  routeFromLabel,
  routeKey,
  routeRuleId,
  routeTargets,
  routeToLabel,
  type LogicText
} from "./logic-routes.js";
import {
  BROWSER_ONLY_KEYS,
  EDITABLE_KINDS,
  KIND_KEY_STEMS,
  NEGATED_KINDS,
  NEW_RULE_KINDS,
  RULE_KEY_KINDS,
  UNPINNABLE_KINDS,
  VALUE_KINDS
} from "./logic-rule-kinds.js";
import { sentenceHtml, sentenceText } from "./logic-sentence-html.js";
import { LOGIC_STYLES } from "./logic-styles.js";
import { LogicTryIt } from "./logic-try-it.js";
import {
  openedTextOf,
  serializeWorking,
  storedTextOf,
  type Working,
  type WorkingExpression,
  type WorkingRoute
} from "./logic-working-copy.js";

export const DATUM_BUILDER_LOGIC_TAG = "datum-builder-logic";

/** Detail of `logic-open-document`: a read-only rule's "Open in designer". */
export interface LogicOpenDocumentDetail {
  mode: "journeys" | "pdf";
  documentId: string;
}

/** The leave guard's subject id: the prompt the surface draws is the one naming it. */
/** The id this surface's leave guard names itself by: the held prompt carries it as `external.id`. */
export const GUARD_ID = "logic-rule";

const FILTERS: readonly LogicFilterId[] = ["all", "show", "require", "calculate", "steps", "journeys", "pdf"];

const HIDDEN_CHOICES: ReadonlyArray<{ value: HiddenValueBehavior; key: BuilderTextKey }> = [
  { value: "exclude-from-submission", key: "logic.hidden.exclude" },
  { value: "retain", key: "logic.hidden.retain" },
  { value: "clear", key: "logic.hidden.clear" }
];

/** The Runs menu's choices in order, each with its catalog label and one-line consequence. */
const RUN_CHOICES: ReadonlyArray<{ value: RunScope; label: BuilderTextKey; hint: BuilderTextKey }> = [
  { value: "both", label: "run.both", hint: "run.both.hint" },
  { value: "browser", label: "run.browser", hint: "run.browser.hint" },
  { value: "server", label: "run.server", hint: "run.server.hint" },
  { value: "server-secret", label: "run.secret", hint: "run.secret.hint" }
];

const RUN_LABELS: Record<RunScope, BuilderTextKey> = {
  both: "run.both",
  browser: "run.browser",
  server: "run.server",
  "server-secret": "run.secret"
};

/** The mark before the problem under the box. */
const PROBLEM_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true" class="problem-mark"><circle cx="12" cy="12" r="9"></circle><path d="M12 8v5M12 16h.01"></path></svg>';

/** The lock glyph on a secret rule's chip. */
const LOCK_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 018 0v4"></path></svg>';
const CHEVRON_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg>';

export class DatumBuilderLogicElement extends BuilderControllerElement {
  /** Listening to the Journeys mode's host (a journey changed, the map asks for a rule), while the surface is on the page. */
  private hostOff: (() => void) | undefined;
  /** Listening for the Journeys mode to register (or leave) after the surface looked: it may arrive late. */
  private hostWatchOff: (() => void) | undefined;
  /** Set while the surface moves a Go to rule itself, so the change it raises does not repaint over the rule's old position. */
  private movingRoute = false;
  private definitionSource: (() => FormDefinition | undefined) | undefined;
  private functionSource: FormulaFunctionTableSource | undefined;
  private filter: LogicFilterId = "all";
  /** "Show them" on a diagnostic: the rules it names, until the filter changes. */
  private spotlight: Set<string> | undefined;
  private working: Working | undefined;
  private newMenuOpen = false;
  private runMenuOpen = false;
  /** A switch to another rule held behind the surface's own prompt while the copy is not applied. */
  private heldSwitch: (() => void) | undefined;
  /** Bumped by every controller change: the key the model, the words and the field list are memoised under. */
  private changeStamp = 0;
  /** A change came while the surface was hidden and its paint waits for the surface to be shown. */
  private staleWhileHidden = false;
  /** The kind each rule was applied as this session; the model prefers it while the stored text is the one written. */
  private authoredStamp = 0;
  private readonly authoredKinds = new Map<string, { kind: LogicRuleKind; stored: string }>();
  private modelMemo:
    | {
        hostStamp: string;
        stamp: number;
        ctrl: BuilderController;
        definition: unknown;
        notes: unknown;
        locale: unknown;
        catalog: unknown;
        functions: string;
        authored: number;
        model: LogicModel;
        words: LogicWords;
      }
    | undefined;
  private model: LogicModel | undefined;
  /** The rules' sentences as the model last worded them (`buildLogicModelAndWords`). */
  private logicWords: LogicWords | undefined;
  private bound = false;
  /** How the CodeMirror editor is loaded; a test swaps in a rejecting loader to see the fallback. */
  public formulaEditorLoader: () => Promise<FormulaEditorModule> = loadFormulaEditor;
  /** A catalog key's words in the surface's locale and catalog. */
  private readonly text: LogicText = (key, params) => builderText(key, params, this.textOptions());
  /** The form's tree as the surface reads it: fields, labels, a section's cells, a component's stored keys. */
  private readonly reads = new LogicFormReads({ controller: () => this.ctrl, stamp: () => this.changeStamp });
  /** The open rule's formula box. */
  private readonly formulaBox = new LogicFormulaBox({
    root: this.root,
    working: () => this.working,
    textOptions: () => this.textOptions(),
    fields: () => this.reads.formulaFields(),
    functionSource: () => this.functionSource,
    loader: () => this.formulaEditorLoader(),
    edited: () => this.refreshLive()
  });
  /** Try it, beside the open rule. */
  private readonly tryIt = new LogicTryIt({
    root: this.root,
    controller: () => this.ctrl,
    working: () => this.working,
    expression: () => this.workingExpression(),
    textOptions: () => this.textOptions(),
    reads: this.reads,
    model: () => this.model,
    journeyHost: () => this.journeyHost(),
    functionSource: () => this.functionSource
  });

  /** The surface's words read the Logic area's English as well as the core's. */
  public constructor() {
    super(areaWords());
  }

  public connectedCallback(): void {
    this.bind();
    if (!this.listening && this.ctrl !== undefined) {
      // Back on the page: changes made while it was away are unseen, so cached reads are stale.
      this.changeStamp += 1;
    }
    this.subscribe();
    this.attachGuard();
    this.paint();
  }

  public disconnectedCallback(): void {
    this.unlisten();
    this.hostOff?.();
    this.hostOff = undefined;
    this.hostWatchOff?.();
    this.hostWatchOff = undefined;
    this.ctrl?.setLeaveGuard(undefined);
    this.sheet.dispose();
    // The formula editor's window and document listeners go with it; a return to the page
    // mounts a new one from the working copy.
    this.formulaBox.drop();
  }

  /** The surface hears the controller's changes. */
  protected override listeners(controller: BuilderController): Array<() => void> {
    return [controller.on("change", (event) => this.onChange(event.reason))];
  }

  /**
   * Listens to the controller (see {@link listen}) and to the Journeys mode's host while the
   * surface is on the page, and watches for that host to register late.
   */
  private subscribe(): void {
    this.listen();
    this.hostWatchOff?.();
    this.hostWatchOff = undefined;
    const form = this.ctrl;
    if (form !== undefined) {
      // The Journeys mode registers when its chunk arrives, or when `features` turns it on: a surface that looked before then
      // would list the journeys read-only for good, so it looks again when told (a tick later: the mode is still being made).
      this.hostWatchOff = watchLogicJourneyHost(form, () => {
        queueMicrotask(() => {
          if (this.isConnected && this.ctrl === form) {
            this.subscribeHost();
            this.changeStamp += 1;
            this.paint();
          }
        });
      });
    }
    this.subscribeHost();
  }

  /** The Journeys mode's host for the form's controller, when the builder has that mode (see `logic-journey-host.ts`). */
  private journeyHost(): LogicJourneyHost | undefined {
    return logicJourneyHostOf(this.ctrl);
  }

  /**
   * Follows the journeys while the surface is on the page: a change of a journey repaints, a
   * request from the map opens its rule, and one the map made while this chunk was loading is
   * taken once the shell's own opening (the selected field's rule) is done. Asks the host to load
   * what its writes need (when the form has a journey), so the Go to rules are editable as soon as it is ready.
   */
  private subscribeHost(): void {
    this.hostOff?.();
    this.hostOff = undefined;
    const host = this.journeyHost();
    if (!host || !this.isConnected) {
      return;
    }
    // The designer's chunk is loaded only for a form that has a journey to edit: opening Logic on
    // a form with none never pays for it.
    const prepare = (): void => {
      if (!host.ready() && host.journeys().length > 0) {
        void host.prepare();
      }
    };
    const offChange = host.subscribe(() => {
      if (this.movingRoute) {
        return;
      }
      this.changeStamp += 1;
      prepare();
      this.paint();
    });
    const offOpen = host.onOpen((request) => this.openRequest(request));
    this.hostOff = () => {
      offChange();
      offOpen();
    };
    prepare();
    queueMicrotask(() => {
      if (this.journeyHost() === host && this.isConnected) {
        const pending = host.takePending();
        if (pending) {
          this.openRequest(pending);
        }
      }
    });
  }

  public static get observedAttributes(): string[] {
    return ["data-phone"];
  }

  /** The tier changed under an open editor: it becomes (or stops being) a dialog without a repaint. */
  public attributeChangedCallback(): void {
    if (this.isConnected && this.bound) {
      this.sheet.sync(this.working !== undefined);
    }
  }

  /** The rule whose row the sheet came from, so focus goes back to it on close. */
  private sheetRuleId: string | undefined;

  /** The phone sheet over the rule list: dialog semantics, scrim, Escape, grabber, focus. */
  private readonly sheet = new SurfaceSheet({
    host: this,
    sheet: () => this.root.querySelector<HTMLElement>("[data-logic-editor]"),
    dismiss: () => this.requestOpen(() => this.discard()),
    grabLabel: (tall) => this.text(tall ? "shell.sheet.grabTall" : "shell.sheet.grab"),
    opener: () => {
      const byRule = this.sheetRuleId
        ? this.root.querySelector<HTMLElement>(`[data-logic-rule="${cssAttrValue(this.sheetRuleId)}"]`)
        : null;
      return byRule ?? this.root.querySelector<HTMLElement>("[data-logic-new]");
    },
    firstControl: (sheet) =>
      sheet.querySelector<HTMLElement>(
        "[data-logic-target], [data-logic-from], [data-logic-run-btn], [data-logic-close], [data-logic-discard]"
      )
  });

  /** The form's controller: Logic reads and writes the form only. */
  public get controller(): BuilderController | undefined {
    return this.ctrl;
  }

  public set controller(value: BuilderController | undefined) {
    if (value === this.ctrl) {
      // The shell hands the controller over each time Logic is shown: changes made meanwhile are drawn now.
      if (this.staleWhileHidden) {
        this.paint();
      }
      return;
    }
    this.unlisten();
    this.hostOff?.();
    this.hostOff = undefined;
    this.hostWatchOff?.();
    this.hostWatchOff = undefined;
    this.ctrl?.setLeaveGuard(undefined);
    this.ctrl = value;
    this.working = undefined;
    // A switch held behind the old copy's question goes with the copy.
    this.heldSwitch = undefined;
    this.forgetAuthoredKinds();
    this.formulaBox.drop();
    if (this.isConnected) {
      this.subscribe();
    }
    this.attachGuard();
    this.paint();
  }

  /** The whole definition, for the journeys' and PDF layouts' rules it lists read-only. */
  public set definition(source: (() => FormDefinition | undefined) | undefined) {
    this.definitionSource = source;
    this.paint();
  }

  private openableValue: { readonly pdf: boolean; readonly journeys: boolean } = { pdf: true, journeys: true };

  /**
   * Which read-only rules offer "Open layout / journey / in designer" (the `pdf` and `journeys`
   * features): a side the builder has no designer for lists its rules as sentences with
   * no button that would do nothing. Both, unless the shell says otherwise; an unchanged value
   * costs no paint.
   */
  public get openableDocuments(): { readonly pdf: boolean; readonly journeys: boolean } {
    return this.openableValue;
  }

  public set openableDocuments(value: { pdf?: boolean | undefined; journeys?: boolean | undefined }) {
    const next = { pdf: value.pdf !== false, journeys: value.journeys !== false };
    if (next.pdf === this.openableValue.pdf && next.journeys === this.openableValue.journeys) {
      return;
    }
    this.openableValue = next;
    if ((this.filter === "pdf" && !next.pdf) || (this.filter === "journeys" && !next.journeys)) {
      this.filter = "all";
    }
    this.paint();
  }

  private canOpen(mode: "form" | "journeys" | "pdf"): boolean {
    return mode === "form" ? false : this.openableValue[mode];
  }

  /**
   * The builder's own language for its words (the text catalog's locale), not the form's. The
   * shell sets this and {@link catalog}; they write the same words as `textLocale` and
   * `textCatalog`, but repaint on every assignment, as they always have.
   */
  public set locale(value: string | undefined) {
    this.words.locale = value;
    this.paint();
  }

  public set catalog(value: BuilderTextCatalog | undefined) {
    this.words.catalog = value;
    this.paint();
  }

  /** `textLocale` or `textCatalog` moved: the surface draws its words again. */
  protected override onWordsChange(): void {
    this.paint();
  }

  /** The plugin functions the host wired (`platform.formulaFunctions`, or their table rows), listed with the built-ins. */
  public set formulaFunctions(value: FormulaFunctionTableSource | undefined) {
    this.functionSource = value;
    // Set again, the same registry may hold other functions: the model is read anew.
    this.modelMemo = undefined;
    this.paint();
  }

  /** Where the "Formula reference" link goes; absent, the repository's `docs/formulas.md`. */
  public set referenceHref(value: string | undefined) {
    this.formulaBox.referenceHref = value;
  }

  /** Whether the editor holds a copy that Apply has not written. */
  public get dirty(): boolean {
    const working = this.working;
    return working !== undefined && serializeWorking(working) !== working.baseline;
  }

  /**
   * Opens the rule on `componentId` the way a click on its card would (the shell's selection).
   * `kind` is the rule key a test's expectation reads, as the Tests panel names it (`visibleWhen`, `requiredWhen`, `enabledWhen`, `readonlyWhen`, `validWhen`,
   * `calculate`); a field with several rules then opens the one the test is about. A Logic kind
   * (`show`, `validate`, ...) is taken as is, and a key the field has no rule for falls back to
   * its first rule, so Open rule never lands nowhere.
   */
  public openRuleFor(componentId: string, kind?: string): void {
    const own =
      this.model?.rules.filter((entry) => entry.source.mode === "form" && entry.target.id === componentId) ?? [];
    let wanted: readonly LogicRuleKind[] | undefined;
    if (kind !== undefined) {
      wanted = Object.prototype.hasOwnProperty.call(RULE_KEY_KINDS, kind)
        ? RULE_KEY_KINDS[kind]
        : [kind as LogicRuleKind];
    }
    const rule = (wanted ? own.find((entry) => wanted.includes(entry.kind)) : undefined) ?? own[0];
    if (rule) {
      this.requestOpen(() => this.open(rule));
    }
  }

  private pinsSource: TestsPinsOf | undefined;

  /**
   * The tests that pin each rule, fed by the shell once the Tests chunk has answered. `undefined` draws no "Pinned by" line at all: the surface never loads the
   * chunk itself, so a page without the Tests feature pays nothing and shows nothing.
   */
  public get testsPins(): TestsPinsOf | undefined {
    return this.pinsSource;
  }

  public set testsPins(value: TestsPinsOf | undefined) {
    if (value === this.pinsSource) {
      return;
    }
    this.pinsSource = value;
    // Only an open saved rule draws the line, so the list behind it needs no repaint.
    if (this.working?.ruleId !== undefined) {
      this.paint();
    }
  }

  // --- the controller and its leave guard ------------------------------------------

  private attachGuard(): void {
    if (!this.ctrl || !this.isConnected) {
      return;
    }
    this.ctrl.setLeaveGuard({
      pending: () => this.dirty,
      subject: () => ({ id: GUARD_ID, label: this.workingLabel(), blocked: this.workingProblem() !== undefined }),
      save: () => this.apply(),
      discard: () => this.discard()
    });
  }

  private onChange(reason: BuilderChangeReason): void {
    // A write of the surface's own is followed by this repaint; every other change (undo, an
    // edit in Form, a prompt raised or answered) repaints too, since any can move a rule.
    if (reason === "init") {
      // A different form was opened or created: the kinds noted for the last one are not its.
      this.forgetAuthoredKinds();
      // Nor is the rule open on it, nor the switch its question holds: they go with the form, as
      // its drafts do, so an Apply never writes them into the form loaded since.
      this.heldSwitch = undefined;
      this.working = undefined;
      this.formulaBox.drop();
      this.tryIt.clear();
    }
    this.changeStamp += 1;
    // Hidden behind another workspace (the shell hides the host it sits in), nobody sees a paint:
    // a keystroke in Form would pay for a whole Logic rebuild. It is made up when Logic is shown.
    if (this.parentElement?.hidden === true) {
      this.staleWhileHidden = true;
      return;
    }
    this.paint();
  }

  /** Drops the session's notes of the kind each rule was authored as, and the model that carries them. */
  private forgetAuthoredKinds(): void {
    if (this.authoredKinds.size > 0) {
      this.authoredKinds.clear();
    }
    this.authoredStamp += 1;
  }

  private textOptions(): BuilderTextOptions {
    return {
      ...(this.words.locale ? { locale: this.words.locale } : {}),
      ...(this.words.catalog ? { catalog: this.words.catalog } : {})
    };
  }

  /** The count's words ("1 rule", "3 rules") in the surface's locale. */
  private plural(count: number): string {
    return builderPlural("logic.rules.count", count, undefined, this.textOptions());
  }

  /** A kind's words from the catalog: its label, its one-line hint and the lead above the box with `field` in it. */
  private kindWords(kind: LogicRuleKind, field?: string): { label: string; description: string; lead: string } {
    const stem = KIND_KEY_STEMS[kind];
    if (stem === undefined) {
      return { label: this.text("logic.kind.rule"), description: "", lead: "" };
    }
    const leadKey = `logic.kind.${stem}.lead`;
    return {
      label: this.text(`logic.kind.${stem}` as BuilderTextKey),
      description: this.text(`logic.kind.${stem}.hint` as BuilderTextKey),
      lead: Object.prototype.hasOwnProperty.call(LOGIC_EN, leadKey)
        ? this.text(leadKey as BuilderTextKey, { field: field ?? "…" })
        : ""
    };
  }

  /** The model and its words, rebuilt only when the tree (a controller change), the definition, the rename notes, the locale, the catalog or the plugin functions moved. */
  private buildModel(): { model: LogicModel; words: LogicWords } | undefined {
    const controller = this.ctrl;
    if (!controller) {
      return undefined;
    }
    const definition = this.definitionSource?.();
    const notes = controller.renameNotes();
    const memo = this.modelMemo;
    // The journeys are the Journeys mode's own where the builder has one (always current, and
    // editable once its writes can run); a version moves with either.
    const host = this.journeyHost();
    const hostStamp = host ? `${host.version()}:${host.ready()}` : "";
    // By what the registry holds now, not by the registry: a plugin registered later keeps the object.
    const signatures = signaturesOf(this.functionSource);
    const functions = formulaSignaturesKey(signatures);
    if (
      memo !== undefined &&
      memo.hostStamp === hostStamp &&
      memo.stamp === this.changeStamp &&
      memo.ctrl === controller &&
      memo.definition === definition &&
      memo.notes === notes &&
      memo.locale === this.words.locale &&
      memo.catalog === this.words.catalog &&
      memo.functions === functions &&
      memo.authored === this.authoredStamp
    ) {
      return memo;
    }
    const root = controller.snapshot();
    const options = {
      ...(definition ? { definition } : {}),
      ...(host ? { journeys: host.journeys(), journeysEditable: host.ready() } : {}),
      ...(notes.length > 0 ? { renameNotes: notes } : {}),
      ...(this.words.locale ? { locale: this.words.locale } : {}),
      ...(this.words.catalog ? { catalog: this.words.catalog } : {}),
      // The form's translations name fields and options in the surface's language.
      translations: controller.translations(),
      translationCatalog: controller.translationCatalog(),
      // A rule calling one of the host's plugin functions parses as the formula editor parses it.
      signatures,
      ...(this.authoredKinds.size > 0 ? { authoredKinds: this.authoredKinds } : {})
    };
    let built: { model: LogicModel; words: LogicWords };
    try {
      built = buildLogicModelAndWords(root, options);
    } catch (error) {
      // One rule the model cannot read must not take the workspace down: no rules, and why.
      built = {
        model: failedLogicModel(error, { locale: this.words.locale, catalog: this.words.catalog }),
        words: createLogicWords(root, options)
      };
    }
    this.modelMemo = {
      hostStamp,
      stamp: this.changeStamp,
      ctrl: controller,
      definition,
      notes,
      locale: this.words.locale,
      catalog: this.words.catalog,
      functions,
      authored: this.authoredStamp,
      ...built
    };
    return this.modelMemo;
  }

  // --- painting ---------------------------------------------------------------------

  private paint(): void {
    if (!this.isConnected) {
      return;
    }
    this.staleWhileHidden = false;
    const controller = this.ctrl;
    if (!controller) {
      this.root.innerHTML = `${rootStyleMarkup(this.root, "surface", `${builderTokens()}${LOGIC_STYLES}${SURFACE_SHEET_STYLES}${FORMULA_EDITOR_STYLES}`)}<div class="logic"><p class="empty">${esc(this.text("logic.noController"))}</p></div>`;
      return;
    }
    const built = this.buildModel()!;
    const model = built.model;
    this.model = model;
    this.logicWords = built.words;
    // The rule being edited may have gone (an undo, a delete in Form): its copy goes with it.
    // A clean copy follows the stored rule (an undo after Apply puts the earlier text back).
    if (this.working?.ruleId !== undefined && !this.dirty) {
      const stored = model.rules.find((rule) => rule.id === this.working!.ruleId);
      if (!stored) {
        this.working = undefined;
        this.formulaBox.drop();
      } else {
        this.followStored(this.working, stored);
      }
    }
    const focus = this.captureFocus();
    const boxHadFocus = this.formulaBox.hasFocus;
    const prompt = this.promptHtml(controller);
    this.root.innerHTML = `${rootStyleMarkup(this.root, "surface", `${builderTokens()}${LOGIC_STYLES}${SURFACE_SHEET_STYLES}${FORMULA_EDITOR_STYLES}`)}
      <div class="logic" data-logic${this.working ? " data-editing" : ""}>
        ${this.filtersHtml(model)}
        <section class="logic-list" aria-labelledby="logic-list-title">
          <h2 class="sr-only" id="logic-list-title">${esc(this.text("logic.list.title"))}</h2>
          ${this.stepsHtml(model)}
          ${this.diagnosticsHtml(model)}
          ${this.listHtml(model)}
        </section>
        ${this.editorHtml(model)}
        ${prompt}
      </div>`;
    this.formulaBox.mount();
    if (boxHadFocus) {
      this.formulaBox.focus();
    } else {
      this.restoreFocus(focus);
    }
    if (this.working?.ruleId !== undefined) {
      this.sheetRuleId = this.working.ruleId;
    }
    this.sheet.sync(this.working !== undefined);
    const dialog = this.root.querySelector<HTMLDialogElement>("dialog[data-prompt]");
    if (dialog && showBuilderModal(dialog)) {
      dialog.querySelector<HTMLElement>("[autofocus]")?.focus();
    }
  }

  /**
   * A clean copy takes the stored rule's text, run scope and kind, and its field's "When hidden",
   * "On paper" and check words, when they moved under it (an undo, an edit in Form). The kind is
   * compared on its own: a Show over `c` and a Hide over `not(c)` open with the same box text, and
   * Apply wraps the box by the copy's kind.
   */
  private followStored(working: Working, rule: LogicRule): void {
    if (working.route !== undefined) {
      this.followStoredRoute(working, working.route, rule);
      return;
    }
    // What a hidden answer does, whether it prints on paper and a check's words are the
    // component's keys, which the inspector writes too: a clean copy shows what is stored now.
    // Apply compares "On paper" with the live `print.show`, so a stale tick would write it again.
    const hidden = rule.hiddenValueBehavior ?? this.reads.hiddenDefaultOf(working.componentId);
    if ((working.kind === "show" || working.kind === "hide") && hidden !== working.hidden) {
      working.hidden = hidden;
      working.baseline = serializeWorking(working);
    }
    const paper = working.componentId !== undefined && this.reads.printShowOf(working.componentId) === "always";
    const message = typeof rule.message === "string" ? rule.message : "";
    if (paper !== working.paper || message !== working.openedMessage) {
      working.paper = paper;
      working.message = message;
      working.openedMessage = message;
      working.baseline = serializeWorking(working);
    }
    const text = openedTextOf(rule);
    if (text === working.openedText && rule.run === working.openedRun && rule.kind === working.kind) {
      return;
    }
    working.text = text;
    working.openedText = text;
    working.run = rule.run;
    working.openedRun = rule.run;
    working.kind = rule.kind;
    working.hidden = rule.hiddenValueBehavior ?? this.reads.hiddenDefaultOf(working.componentId);
    working.baseline = serializeWorking(working);
    this.formulaBox.setText(text);
  }

  /** A clean Go to rule takes the stored text and target when they moved under it (an undo on the journey, an edit on the map). */
  private followStoredRoute(working: Working, route: WorkingRoute, rule: LogicRule): void {
    const text = rule.formula;
    if (text === working.openedText && rule.target.id === route.openedTo) {
      return;
    }
    working.text = text;
    working.openedText = text;
    route.to = rule.target.id;
    route.openedTo = rule.target.id;
    working.baseline = serializeWorking(working);
    this.formulaBox.setText(text);
  }

  private filtersHtml(model: LogicModel): string {
    const keyOf: Record<LogicFilterId, BuilderTextKey> = {
      all: "logic.filter.all",
      show: "logic.filter.show",
      require: "logic.filter.require",
      calculate: "logic.filter.calculate",
      steps: "logic.filter.steps",
      journeys: "logic.filter.journeys",
      pdf: "logic.filter.pdf"
    };
    // A side the builder has no designer for (the pdf / journeys features off) has no rules to filter by.
    const shown = FILTERS.filter((id) => (id === "pdf" || id === "journeys" ? this.openableValue[id] : true));
    const buttons = shown
      .map((id) => {
        const label = this.text(keyOf[id]);
        const count = model.counts[id];
        const pressed = this.filter === id && !this.spotlight;
        return `<button type="button" class="filter" data-logic-filter="${id}" aria-pressed="${pressed}"><span>${esc(label)}</span><span class="filter-count" aria-label="${esc(this.plural(count))}">${count}</span></button>`;
      })
      .join("");
    // A Go to rule is offered where a Journeys mode can write it and a journey has a step to leave.
    const routes =
      this.journeyHost()?.ready() === true &&
      model.journeys.some((journey) => journey.pages.some((page) => page.firstOfId && !page.stops));
    const kinds = NEW_RULE_KINDS.filter((kind) => {
      if (kind === "show-step") {
        return model.steps.length > 0;
      }
      return kind === "route" ? routes : true;
    });
    return `<nav class="logic-filters card" aria-label="${esc(this.text("logic.filters.aria"))}">
        <div class="filter-list">${buttons}</div>
        <div class="new-rule">
          <button type="button" class="btn primary new-rule-btn" data-logic-new aria-haspopup="menu" aria-expanded="${this.newMenuOpen}">${esc(this.text("logic.newRule"))}</button>
          <div class="menu new-menu" role="menu" data-logic-new-menu${this.newMenuOpen ? "" : " hidden"}>
            ${kinds
              .map((kind) => {
                const words = this.kindWords(kind);
                return `<button type="button" class="menu-item" role="menuitem" data-logic-new-kind="${kind}"><strong>${esc(words.label)}</strong><span>${esc(words.description)}</span></button>`;
              })
              .join("")}
          </div>
        </div>
      </nav>`;
  }

  /** The page-flow strip: the form's steps in order, a dashed one shown only when its rule applies. */
  private stepsHtml(model: LogicModel): string {
    if (model.steps.length === 0) {
      return "";
    }
    return `<div class="flow card" aria-label="${esc(this.text("logic.steps.aria"))}">
        <p class="flow-title">${esc(this.text("logic.steps.title"))} <span class="muted">· ${esc(this.text("logic.steps.hint"))}</span></p>
        <ol class="flow-steps">${model.steps
          .map(
            (step, index) =>
              `<li class="flow-step${step.conditional ? " flow-step--conditional" : ""}"><span class="flow-index" aria-hidden="true">${index + 1}</span><span>${esc(step.label)}${
                step.ruleCount > 0 ? ` <span class="muted">· ${esc(this.plural(step.ruleCount))}</span>` : ""
              }${step.conditional ? `<span class="sr-only"> (${esc(this.text("logic.steps.conditional"))})</span>` : ""}</span></li>`
          )
          .join("")}</ol>
      </div>`;
  }

  private diagnosticsHtml(model: LogicModel): string {
    if (model.diagnostics.length === 0) {
      return "";
    }
    return model.diagnostics
      .map(
        (diagnostic, index) =>
          `<div class="note diagnostic" data-tone="${diagnostic.severity === "error" ? "error" : "warning"}" role="status" data-logic-diagnostic="${esc(diagnostic.code)}"><span class="diag-mark" aria-hidden="true">!</span><p>${esc(diagnostic.message)}</p>${diagnostic.ruleIds.length > 0 ? `<button type="button" class="btn small" data-logic-spotlight="${index}">${esc(this.text("logic.diag.showThem"))}</button>` : ""}</div>`
      )
      .join("");
  }

  private listHtml(model: LogicModel): string {
    const shown = this.spotlight
      ? model.rules.filter((rule) => this.spotlight!.has(rule.id))
      : rulesForFilter(model, this.filter);
    if (model.rules.length === 0) {
      return `<div class="empty-state card"><h3>${esc(this.text("logic.empty.title"))}</h3><p>${esc(this.text("logic.empty.hint"))}</p><button type="button" class="btn primary" data-logic-new-kind="show">${esc(this.text("logic.empty.add"))}</button></div>`;
    }
    const spot = this.spotlight
      ? `<p class="spot-note">${esc(this.text("logic.spot.note"))} <button type="button" class="link-btn" data-logic-filter="all">${esc(this.text("logic.spot.all"))}</button></p>`
      : "";
    if (shown.length === 0) {
      return `${spot}<p class="empty">${esc(this.text("logic.empty.filter"))}</p>`;
    }
    const groups = model.groups.filter((group) => shown.some((rule) => rule.group.id === group.id));
    return `${spot}${groups
      .map(
        (group) => `<section class="rule-group" aria-labelledby="group-${esc(group.id)}">
          <h3 id="group-${esc(group.id)}">${esc(group.label)}</h3>
          <ul class="rules">${shown
            .filter((rule) => rule.group.id === group.id)
            .map((rule) => this.ruleCardHtml(rule))
            .join("")}</ul>
        </section>`
      )
      .join("")}`;
  }

  private ruleCardHtml(rule: LogicRule): string {
    const selected = this.working?.ruleId === rule.id;
    const chips: string[] = [];
    const hiddenSent =
      rule.hiddenValueBehavior ??
      (rule.source.mode === "form" ? this.reads.hiddenDefaultOf(rule.target.id) : DEFAULT_HIDDEN_VALUE_BEHAVIOR);
    if ((rule.kind === "show" || rule.kind === "hide") && hiddenSent !== "exclude-from-submission") {
      chips.push(
        `<span class="chip">${esc(this.text(hiddenSent === "clear" ? "logic.hidden.chip.clear" : "logic.hidden.chip.retain"))}</span>`
      );
    }
    if (rule.run === "server") {
      chips.push(
        `<span class="chip chip--run" data-logic-run-chip="server">${esc(this.text("chip.serverOnly"))}</span>`
      );
    } else if (rule.run === "server-secret") {
      chips.push(
        `<span class="chip chip--secret" data-logic-run-chip="server-secret">${LOCK_SVG}${esc(this.text("chip.secret"))}</span>`
      );
    }
    // A Go to rule the Journeys mode writes opens in this editor, so it has no button to the designer.
    const open =
      rule.source.mode === "form" || rule.editable || !this.canOpen(rule.source.mode)
        ? ""
        : `<button type="button" class="btn small" data-logic-open-doc="${rule.source.mode}" data-doc-id="${esc(rule.source.mode === "pdf" ? rule.source.layoutId : rule.source.journeyId)}">${esc(this.text(rule.source.mode === "pdf" ? "logic.open.layout" : "logic.open.journey"))}</button>`;
    // The button's name is its own visible sentence (WCAG 2.5.3, Label in Name): no aria-label
    // paraphrasing it. The pieces are spaced in the markup (the card is a flex row, so the gap
    // comes from CSS and the spaces cost nothing) so the text reads as words, and the read-only
    // note is visually hidden text inside the button, after the sentence.
    const readonlyNote = rule.editable
      ? ""
      : `<span class="sr-only"> (${esc(this.text("logic.readonly.aria"))})</span>`;
    return `<li class="rule-row">
        <button type="button" class="rule${selected ? " rule--selected" : ""}${rule.editable ? "" : " rule--readonly"}${rule.run === "server-secret" ? " rule--secret" : ""}" data-logic-rule="${esc(rule.id)}" aria-pressed="${selected}">${sentenceHtml(rule.sentence, " ")}${readonlyNote}</button>
        ${chips.join("")}${open}
      </li>`;
  }

  // --- the editor -----------------------------------------------------------------

  private editorHtml(model: LogicModel): string {
    const working = this.working;
    if (!working) {
      return "";
    }
    const rule = working.ruleId ? model.rules.find((entry) => entry.id === working.ruleId) : undefined;
    const fieldLabel = working.componentId ? this.reads.labelOf(working.componentId) : "";
    const head = this.kindWords(working.kind, fieldLabel || undefined);
    const editable = rule ? rule.editable : true;
    if (!editable && rule) {
      return `<section class="logic-editor card-stack" aria-labelledby="editor-title" data-logic-editor>
          <header class="card editor-section editor-head"><h2 class="card-title" id="editor-title">${esc(head.label)}</h2><p class="card-lead">${esc(head.description)}</p>
            <p class="sentence">${sentenceHtml(rule.sentence)}</p>
            <p class="card-lead">${esc(this.text("logic.readonly.note"))}</p></header>
          ${this.pinsLineHtml(rule.id, rule.kind)}
          <div class="card editor-foot">
            <button type="button" class="btn" data-logic-close>${esc(this.text("logic.editor.close"))}</button>
            ${
              this.canOpen(rule.source.mode)
                ? `<button type="button" class="btn primary" data-logic-open-doc="${rule.source.mode}" data-doc-id="${esc(rule.source.mode === "pdf" ? (rule.source as { layoutId: string }).layoutId : (rule.source as { journeyId: string }).journeyId)}">${esc(this.text("logic.open.designer"))}</button>`
                : ""
            }
          </div>
        </section>`;
    }
    if (working.route) {
      return this.routeEditorHtml(model, working, working.route);
    }
    const targets = this.reads.targetChoices(working.kind);
    const isValue = VALUE_KINDS.has(working.kind);
    const isStep = working.kind === "show-step" || working.kind === "hide-step";
    const dirty = this.dirty;
    const targetWord = this.text(isStep ? "logic.editor.step" : "logic.editor.field");
    const targetControl =
      working.ruleId === undefined
        ? `<select data-logic-target aria-label="${esc(targetWord)}"><option value="">${esc(this.text("logic.editor.choose"))}</option>${targets
            .map(
              (entry) =>
                `<option value="${esc(entry.id)}"${entry.id === working.componentId ? " selected" : ""}>${esc(entry.label)}</option>`
            )
            .join("")}</select>`
        : `<span class="ref-chip token--field field-pick">${esc(fieldLabel)}</span>`;
    const lead = head.lead;
    const runsControl = BROWSER_ONLY_KEYS.has(working.ruleKey)
      ? `<span class="chip chip--fixed" data-logic-run-fixed title="${esc(this.text("run.fixedBrowser.hint"))}">${esc(this.text("run.fixedBrowser"))}</span>`
      : `<div class="run-pick">
            <button type="button" class="btn run-btn" data-logic-run-btn aria-haspopup="menu" aria-expanded="${this.runMenuOpen}"><span>${esc(this.text(RUN_LABELS[working.run]))}</span>${CHEVRON_SVG}</button>
            <div class="menu run-menu" role="menu" data-logic-run-menu${this.runMenuOpen ? "" : " hidden"}>${RUN_CHOICES.map(
              (choice) =>
                `<button type="button" class="menu-item" role="menuitemradio" aria-checked="${choice.value === working.run}" data-logic-run="${choice.value}"><strong>${esc(this.text(choice.label))}</strong><span>${esc(this.text(choice.hint))}</span></button>`
            ).join("")}</div>
          </div>`;
    const secretNote =
      working.run === "server-secret"
        ? `<p class="note" data-tone="warning" data-logic-secret-note>${esc(this.text("run.secret.note"))}</p>`
        : "";
    const paper =
      working.kind === "show" || working.kind === "hide" || isStep
        ? `<label class="choice paper-choice"><input type="checkbox" data-logic-paper${working.paper ? " checked" : ""}> ${esc(this.text("logic.editor.paper"))}</label>`
        : "";
    const hidden =
      working.kind === "show" || working.kind === "hide"
        ? `<fieldset class="field hidden-choice"><legend class="field-label">${esc(this.text("logic.editor.hiddenAnswer"))}</legend>${HIDDEN_CHOICES.map(
            (choice) =>
              `<label class="choice"><input type="radio" name="logic-hidden" data-logic-hidden value="${choice.value}"${working.hidden === choice.value ? " checked" : ""}> ${esc(this.text(choice.key))}</label>`
          ).join("")}</fieldset>`
        : "";
    // The behaviour boxes (a check's message, what a hidden answer sends, the paper rule) share one card; none, no card.
    const options = [this.messageRowHtml(working), hidden, paper].filter((part) => part !== "").join("");
    return `<section class="logic-editor card-stack" aria-labelledby="editor-title" data-logic-editor data-logic-kind="${working.kind}">
        <div class="card editor-section editor-head">
          <header><h2 class="card-title" id="editor-title">${esc(head.label)}</h2><p class="card-lead">${esc(head.description)}</p>${this.savedAsHtml(working.kind)}</header>
          <div class="head-row">
            <div class="field"><span class="field-label">${esc(targetWord)}</span>${targetControl}</div>
            <div class="field"><span class="field-label">${esc(this.text("logic.editor.runs"))}</span>${runsControl}</div>
          </div>
          ${secretNote}
        </div>
        <div class="card editor-section formula-row">
          <div class="formula-lead"><h3 class="card-heading" id="logic-formula-lead">${esc(lead)}</h3><span class="card-lead">${esc(this.text("logic.editor.asFormula"))}</span></div>
          <div class="formula-slot" data-logic-formula-slot></div>
          ${this.problemLineHtml()}
          <div data-logic-try-one-row>${this.tryOneHtml(working)}</div>
        </div>
        <div class="card editor-section reads-row">
          <h3 class="card-heading">${esc(this.text("editor.readsAs"))}</h3>
          <p class="reads" data-logic-reads>${this.readsHtml()}</p>
        </div>
        ${options === "" ? "" : `<div class="card editor-section">${options}</div>`}
        <div class="card editor-section try-host" data-logic-try>${isValue && !working.componentId ? "" : this.tryIt.html(working)}</div>
        ${working.ruleId !== undefined ? this.pinsLineHtml(working.ruleId, working.kind) : ""}
        <div class="card editor-foot">
          ${working.ruleId !== undefined ? `<button type="button" class="btn danger" data-logic-remove>${esc(this.text("logic.editor.remove"))}</button>` : ""}
          <span class="spacer"></span>
          <span class="dirty-flag" data-logic-dirty${dirty ? "" : " hidden"}>${esc(this.text("logic.editor.notApplied"))}</span>
          <button type="button" class="btn" data-logic-discard>${esc(this.discardWord(dirty))}</button>
          <button type="button" class="btn primary" data-logic-apply${dirty ? "" : " disabled"} aria-describedby="logic-problem">${esc(this.text("logic.editor.apply"))}</button>
        </div>
      </section>`;
  }

  // --- a Go to rule's editor ---------------------------------

  /** The steps a new Go to rule may leave: every journey's, a step that stops the path (an exit or a review step) excepted, the first written under each id. */
  private routeFromChoices(model: LogicModel): string {
    const several = model.journeys.length > 1;
    const options = (journey: LogicJourneySummary): string =>
      journey.pages
        .filter((page) => page.firstOfId && !page.stops)
        .map((page) => {
          const value = routeKey(journey.id, page.id);
          const picked = this.working?.route?.journeyId === journey.id && this.working.route.pageId === page.id;
          return `<option value="${esc(value)}"${picked ? " selected" : ""}>${esc(page.label)}</option>`;
        })
        .join("");
    return model.journeys
      .map((journey) =>
        several ? `<optgroup label="${esc(journey.label)}">${options(journey)}</optgroup>` : options(journey)
      )
      .join("");
  }

  /** "Tried 1st of 2 from this step", with Move up and Move down: the order the step's rules are tried in (a saved rule's). */
  private routeOrderHtml(model: LogicModel, working: Working, route: WorkingRoute): string {
    const journey = journeyOf(model, route);
    const page = journey?.pages.find((candidate) => candidate.id === route.pageId);
    if (working.ruleId === undefined || route.routeIndex === undefined || !page || page.routes < 2) {
      return "";
    }
    const position = route.routeIndex + 1;
    const ordinal = ordinalText(position, this.words.locale, this.text);
    // A rule with no condition always applies, so the rules after it are never tried.
    const shadows = working.text.trim() === "" && route.routeIndex < page.routes - 1;
    // A rule after one with no condition is never tried, whatever its own condition says.
    const shadowed = page.unconditional.some((at) => at < (route.routeIndex as number));
    return `<div class="order-row" data-logic-order>
          <span class="order-text" id="logic-order-text">${esc(this.text("logic.editor.order", { position: ordinal, total: page.routes }))}</span>
          <button type="button" class="btn small" data-logic-move="-1"${route.routeIndex === 0 ? " disabled" : ""} aria-describedby="logic-order-text">${esc(this.text("logic.editor.order.up"))}</button>
          <button type="button" class="btn small" data-logic-move="1"${route.routeIndex >= page.routes - 1 ? " disabled" : ""} aria-describedby="logic-order-text">${esc(this.text("logic.editor.order.down"))}</button>
          ${shadows ? `<p class="muted small order-note">${esc(this.text("logic.editor.order.always"))}</p>` : ""}
          ${shadowed ? `<p class="muted small order-note" data-logic-shadowed>${esc(this.text("logic.editor.order.shadowed"))}</p>` : ""}
        </div>`;
  }

  private routeEditorHtml(model: LogicModel, working: Working, route: WorkingRoute): string {
    const head = this.kindWords("route", routeToLabel(model, route, this.text));
    const dirty = this.dirty;
    const fromWord = this.text("logic.editor.from");
    const toWord = this.text("logic.editor.goTo");
    const saved = working.ruleId !== undefined;
    const fromControl = saved
      ? `<span class="ref-chip token--field field-pick" data-logic-from-fixed>${esc(routeFromLabel(model, route))}</span>`
      : `<select data-logic-from aria-label="${esc(fromWord)}"><option value="">${esc(this.text("logic.editor.choose"))}</option>${this.routeFromChoices(model)}</select>`;
    const targets = route.pageId === "" ? [] : routeTargets(model, route, this.text);
    const toControl = `<select data-logic-to aria-label="${esc(toWord)}"${route.pageId === "" ? " disabled" : ""}><option value="">${esc(this.text("logic.editor.choose"))}</option>${targets
      .map(
        (entry) =>
          `<option value="${esc(entry.value)}"${entry.value === route.to ? " selected" : ""}>${esc(entry.label)}</option>`
      )
      .join("")}</select>`;
    return `<section class="logic-editor card-stack" aria-labelledby="editor-title" data-logic-editor data-logic-kind="route">
        <div class="card editor-section editor-head">
          <header><h2 class="card-title" id="editor-title">${esc(head.label)}</h2><p class="card-lead">${esc(head.description)}</p></header>
          <div class="head-row">
            <div class="field"><span class="field-label">${esc(fromWord)}</span>${fromControl}</div>
            <div class="field"><span class="field-label">${esc(toWord)}</span>${toControl}</div>
          </div>
          ${this.routeOrderHtml(model, working, route)}
        </div>
        <div class="card editor-section formula-row">
          <div class="formula-lead"><h3 class="card-heading" id="logic-formula-lead">${esc(head.lead)}</h3><span class="card-lead">${esc(this.text("logic.editor.asFormula"))}</span></div>
          <div class="formula-slot" data-logic-formula-slot></div>
          ${this.problemLineHtml()}
          <div data-logic-try-one-row>${this.tryOneHtml(working)}</div>
        </div>
        <div class="card editor-section reads-row">
          <h3 class="card-heading">${esc(this.text("editor.readsAs"))}</h3>
          <p class="reads" data-logic-reads>${this.readsHtml()}</p>
        </div>
        <div class="card editor-section try-host" data-logic-try>${this.tryIt.html(working)}</div>
        ${saved ? this.pinsLineHtml(working.ruleId!, "route") : ""}
        <div class="card editor-foot">
          ${saved ? `<button type="button" class="btn danger" data-logic-remove>${esc(this.text("logic.editor.remove"))}</button>` : ""}
          <span class="spacer"></span>
          <span class="dirty-flag" data-logic-dirty${dirty ? "" : " hidden"}>${esc(this.text("logic.editor.notApplied"))}</span>
          <button type="button" class="btn" data-logic-discard>${esc(this.discardWord(dirty))}</button>
          <button type="button" class="btn primary" data-logic-apply${dirty ? "" : " disabled"} aria-describedby="logic-problem">${esc(this.text("logic.editor.apply"))}</button>
        </div>
      </section>`;
  }

  /**
   * The editor's "Pinned by" line: the tests that read a saved rule, each
   * a button that opens it in the Tests panel, or "No test pins this rule." with Write a test.
   * Drawn only for a saved rule (a new one has nothing to pin yet), of a kind a test can name,
   * and only once the shell has fed {@link testsPins} and the Tests chunk has answered for it.
   */
  private pinsLineHtml(ruleId: string, kind: LogicRuleKind): string {
    const pins = UNPINNABLE_KINDS.has(kind) ? undefined : this.pinsSource?.(ruleId);
    if (pins === undefined) {
      return "";
    }
    if (pins.length === 0) {
      return `<p class="card pins-line" data-logic-pins>
          <span class="muted">${esc(this.text("logic.pins.none"))}</span>
          <button type="button" class="btn small" data-logic-write-test="${esc(ruleId)}" title="${esc(this.text("logic.pins.write.hint"))}">${esc(this.text("logic.pins.write"))}</button>
        </p>`;
    }
    return `<p class="card pins-line" data-logic-pins>
        <span class="row-label">${esc(this.text("logic.pins.label"))}</span>
        ${pins
          .map(
            (pin) =>
              `<button type="button" class="chip chip--pin" data-logic-open-test="${esc(pin.id)}" title="${esc(this.text("logic.pins.open", { name: pin.name }))}">${esc(pin.name)}</button>`
          )
          .join("")}
      </p>`;
  }

  /**
   * A validate rule's Message: the source text of the field's `messages.rule`, typed
   * without a repaint (`onEdit`), with the engine's wording named as what an empty box leaves.
   */
  private messageRowHtml(working: Working): string {
    if (working.kind !== "validate") {
      return "";
    }
    const fallback =
      defaultValidationMessage("rule", this.ctrl?.currentLocale() ?? "en", {
        translations: this.ctrl?.translations()
      }) ?? "";
    return `<div class="field message-row">
          <label for="logic-message">${esc(this.text("logic.editor.message"))}</label>
          <input type="text" id="logic-message" data-logic-message value="${esc(working.message)}" aria-describedby="logic-message-hint">
          <p class="muted small" id="logic-message-hint">${esc(this.text("logic.editor.message.hint", { fallback }))}</p>
        </div>`;
  }

  /**
   * Show over `not(…)` and Hide over a bare condition store the same JSON, so the editor says
   * which kind Apply will save; the other kinds are what their heading says.
   */
  private savedAsHtml(kind: LogicRuleKind): string {
    if (kind !== "show" && kind !== "hide" && kind !== "show-step" && kind !== "hide-step") {
      return "";
    }
    const key = kind === "show" || kind === "show-step" ? "logic.editor.savedAs.show" : "logic.editor.savedAs.hide";
    return `<p class="card-lead" data-logic-saved-as>${esc(this.text(key))}</p>`;
  }

  /**
   * The problem under the box: what holds Apply, else that Apply replaces the rule a new rule's
   * field already has, else the first unknown field, named with its span's words. This line is the one message: Apply describes itself by it
   * and it is the one announced.
   */
  private problemLineHtml(): string {
    const line = this.summaryLine();
    return `<p class="problem-line" data-logic-problem id="logic-problem"${line ? "" : " hidden"}${line?.severity === "error" ? ' role="alert"' : ""} data-severity="${line?.severity ?? ""}">${PROBLEM_SVG}<span data-logic-problem-text>${esc(line?.text ?? "")}</span></p>`;
  }

  /** The "Try one:" chips of an empty box: three formulas built from the form's own fields. */
  private tryOneHtml(working: Working): string {
    if (working.text.trim() !== "") {
      return "";
    }
    const fields = this.reads.formulaFields().filter((field) => field.componentId !== working.componentId);
    const examples: string[] = [];
    // A Calculate or Start-at rule makes a value, not a yes/no: its chips are values.
    if (VALUE_KINDS.has(working.kind)) {
      const numeric = fields.find((field) => field.kind === "number");
      if (numeric) {
        examples.push(`${feelName(numeric.path)} * 2`);
      }
      const flag = fields.find((field) => field.kind === "boolean");
      if (flag) {
        examples.push(`if ${feelName(flag.path)} then "yes" else "no"`);
      }
      const text = fields.find((field) => field.kind === "text" || field.kind === "choice" || field.kind === "date");
      if (text) {
        examples.push(feelName(text.path));
      }
      return examples.length === 0 ? "" : this.tryOneRowHtml(examples);
    }
    const choice = fields.find(
      (field) =>
        (field.kind === "choice" || field.kind === "flags" || field.kind === "list") && field.options.length > 0
    );
    if (choice) {
      examples.push(`${feelName(choice.path)} = ${JSON.stringify(choice.options[0]!.value)}`);
    }
    const answered = fields.find((field) => field.kind === "text" || field.kind === "date" || field.kind === "other");
    if (answered) {
      examples.push(`not(empty(${feelName(answered.path)}))`);
    }
    const number = fields.find((field) => field.kind === "number");
    if (number) {
      examples.push(`${feelName(number.path)} > 10`);
    }
    const boolean = fields.find((field) => field.kind === "boolean");
    if (boolean && examples.length < 3) {
      examples.push(feelName(boolean.path));
    }
    return examples.length === 0 ? "" : this.tryOneRowHtml(examples);
  }

  private tryOneRowHtml(examples: string[]): string {
    return `<div class="try-one"><span class="muted small">${esc(this.text("editor.tryOne"))}</span>${examples
      .map(
        (formula) =>
          `<button type="button" class="try-chip" data-logic-try-one="${esc(formula)}">${esc(formula)}</button>`
      )
      .join("")}</div>`;
  }

  /** The "Reads as" line: the rule-list sentence the copy would have. */
  private readsHtml(): string {
    const working = this.working;
    const words = this.logicWords;
    if (!working || !words) {
      return "";
    }
    const expression = this.workingExpression();
    if (working.route) {
      const destination = this.model ? routeToLabel(this.model, working.route, this.text) : undefined;
      return sentenceHtml(
        words.routeSentence(destination, expression.ok ? expression.expression : undefined, working.text)
      );
    }
    const tokens = words.ruleSentence({
      componentId: working.componentId,
      ruleKey: working.ruleKey,
      expression: expression.ok ? expression.expression : undefined,
      text: storedTextOf(working),
      run: working.run,
      kind: working.kind
    });
    return sentenceHtml(tokens);
  }

  private promptHtml(controller: BuilderController): string {
    const held = controller.unsavedChangesPrompt();
    if (held?.external?.id === GUARD_ID) {
      return unsavedChangesPromptHtml(
        {
          componentId: held.external.id,
          label: held.external.label,
          action: held.action,
          blocked: held.external.blocked,
          ...(this.workingProblem() ? { problems: [this.workingProblem()!] } : {})
        },
        this.textOptions()
      );
    }
    if (this.heldSwitch) {
      return unsavedChangesPromptHtml(
        {
          componentId: this.working?.componentId ?? GUARD_ID,
          label: this.workingLabel(),
          action: "select",
          blocked: this.workingProblem() !== undefined,
          ...(this.workingProblem() ? { problems: [this.workingProblem()!] } : {})
        },
        this.textOptions()
      );
    }
    return "";
  }

  // --- the working copy -------------------------------------------------------------

  private open(rule: LogicRule): void {
    const target = rule.source.mode === "form" ? rule.target.id : undefined;
    // A Go to rule the Journeys mode writes: its own parts, and no field of the form.
    const route: WorkingRoute | undefined =
      rule.kind === "route" && rule.editable && rule.source.mode === "journeys"
        ? {
            journeyId: rule.source.journeyId,
            pageId: rule.source.pageId,
            to: rule.target.id,
            openedTo: rule.target.id,
            routeIndex: rule.source.routeIndex
          }
        : undefined;
    const working: Working = {
      ruleId: rule.id,
      kind: rule.kind,
      componentId: target,
      ruleKey: rule.ruleKey,
      text: openedTextOf(rule),
      run: rule.run,
      openedText: openedTextOf(rule),
      openedRun: rule.run,
      hidden: rule.hiddenValueBehavior ?? this.reads.hiddenDefaultOf(target),
      paper: target !== undefined && this.reads.printShowOf(target) === "always",
      message: typeof rule.message === "string" ? rule.message : "",
      openedMessage: typeof rule.message === "string" ? rule.message : "",
      baseline: "",
      ...(route ? { route } : {})
    };
    working.baseline = serializeWorking(working);
    this.working = working;
    this.formulaBox.drop();
    this.runMenuOpen = false;
    this.tryIt.reset();
    // The selection follows the rule: Form opens on the same field; a Go to rule
    // selects its route on the journey, so the map marks the rule being edited.
    if (route && route.routeIndex !== undefined) {
      this.journeyHost()?.select({ journeyId: route.journeyId, pageId: route.pageId, routeIndex: route.routeIndex });
    } else if (target !== undefined && this.ctrl?.selectedComponentId() !== target) {
      this.ctrl?.select(target);
    }
    this.paint();
  }

  /** A request from the map: a rule to edit, or a new one from a step to the next. */
  private openRequest(request: LogicOpenRequest): void {
    if (request.kind === "rule") {
      const id = routeRuleId(request.ref);
      const rule = this.model?.rules.find((entry) => entry.id === id);
      if (rule) {
        this.requestOpen(() => this.open(rule));
      }
      return;
    }
    this.requestOpen(() =>
      this.openNew("route", { journeyId: request.journeyId, pageId: request.pageId, to: request.to })
    );
  }

  private openNew(kind: LogicRuleKind, preset?: { journeyId: string; pageId: string; to: string }): void {
    const ruleKey = kind === "route" ? "when" : (EDITABLE_KINDS[kind] ?? "visibleWhen");
    // A Go to rule starts from the step it leaves: the one the map names, else the form's only journey leaves it to choose.
    const only = this.model?.journeys.length === 1 ? this.model.journeys[0]!.id : "";
    const route: WorkingRoute | undefined =
      kind === "route"
        ? {
            journeyId: preset?.journeyId ?? only,
            pageId: preset?.pageId ?? "",
            to: preset?.to ?? "",
            openedTo: "",
            routeIndex: undefined
          }
        : undefined;
    const working: Working = {
      ruleId: undefined,
      kind,
      componentId: undefined,
      ruleKey,
      text: "",
      run: "both",
      openedText: "",
      openedRun: "both",
      hidden: DEFAULT_HIDDEN_VALUE_BEHAVIOR,
      paper: false,
      message: "",
      openedMessage: "",
      baseline: "",
      ...(route ? { route } : {})
    };
    // A new Go to rule from the map arrives with its step and target chosen: that is unsaved work, so the baseline is the blank rule.
    working.baseline = serializeWorking({
      ...working,
      kind,
      componentId: undefined,
      ...(route ? { route: { ...route, journeyId: only, pageId: "", to: "" } } : {})
    });
    this.working = working;
    this.formulaBox.drop();
    this.runMenuOpen = false;
    this.tryIt.reset();
    this.newMenuOpen = false;
    this.paint();
    this.root.querySelector<HTMLElement>("[data-logic-target], [data-logic-from]")?.focus();
  }

  /** Runs `next` now, or after the surface's prompt while the copy is not applied. */
  private requestOpen(next: () => void): void {
    if (!this.dirty) {
      next();
      return;
    }
    this.heldSwitch = next;
    this.paint();
  }

  /** The tree the box's text stands for (inside `not(…)` for a hide rule), or the parse problem. */
  private workingExpression(): WorkingExpression {
    const working = this.working;
    const state = this.formulaBox.state();
    if (!working || !state) {
      return { ok: true, expression: undefined };
    }
    if (!state.parsed.ok) {
      return {
        ok: false,
        error: state.problems.find((problem) => problem.kind === "parse")?.message ?? state.parsed.message
      };
    }
    const expression = state.parsed.expression;
    if (expression !== undefined && NEGATED_KINDS.has(working.kind)) {
      return { ok: true, expression: { kind: "unary", operator: "not", operand: expression } };
    }
    return { ok: true, expression };
  }

  /** What keeps Apply from writing the copy, in words; `undefined` when it can. */
  private workingProblem(): string | undefined {
    const working = this.working;
    if (!working) {
      return undefined;
    }
    if (working.route) {
      return this.routeProblem(working.route);
    }
    if (!working.componentId) {
      return this.text(
        working.kind === "show-step" || working.kind === "hide-step"
          ? "logic.problem.chooseStep"
          : "logic.problem.chooseField"
      );
    }
    const expression = this.workingExpression();
    if (!expression.ok) {
      return expression.error;
    }
    if (!expression.expression && working.ruleId === undefined) {
      return this.text(VALUE_KINDS.has(working.kind) ? "logic.problem.writeFormula" : "logic.problem.writeCondition");
    }
    return undefined;
  }

  /** What keeps a Go to rule from being written: no step to leave, nowhere to go, a condition that does not parse. */
  private routeProblem(route: WorkingRoute): string | undefined {
    if (route.pageId === "") {
      return this.text("logic.problem.chooseFrom");
    }
    if (route.to === "") {
      return this.text("logic.problem.chooseTo");
    }
    const expression = this.workingExpression();
    return expression.ok ? undefined : expression.error;
  }

  /**
   * The line above Apply: the problem that holds Apply, else that Apply replaces the rule a new
   * rule's field already has, else the first warning under the box.
   */
  private summaryLine(): { severity: "error" | "warning"; text: string } | undefined {
    const problem = this.workingProblem();
    if (problem !== undefined) {
      return { severity: "error", text: problem };
    }
    const replaced = this.replacedRule();
    if (replaced !== undefined) {
      return {
        severity: "warning",
        text: this.text("logic.problem.replaces", {
          field: replaced.target.label,
          rule: sentenceText(replaced.sentence)
        })
      };
    }
    const warning = this.formulaBox.state()?.problems.find((entry) => entry.kind === "unknownField");
    return warning ? { severity: "warning", text: warning.message } : undefined;
  }

  /**
   * The stored rule a new rule's Apply writes over: its field's rule under the same key. Choosing
   * such a field opens that rule instead while the copy has nothing else typed; once it has, the
   * target is kept and the summary line says what Apply replaces.
   */
  private replacedRule(): LogicRule | undefined {
    const working = this.working;
    if (!working || working.route || working.ruleId !== undefined || working.componentId === undefined) {
      return undefined;
    }
    return this.storedRuleOn(working.componentId, working.ruleKey);
  }

  private storedRuleOn(componentId: string, ruleKey: string): LogicRule | undefined {
    return this.model?.rules.find((rule) => rule.id === `form:${componentId}:${ruleKey}`);
  }

  private workingLabel(): string {
    const working = this.working;
    if (!working) {
      return this.text("logic.kind.rule");
    }
    const head = this.kindWords(working.kind).label;
    if (working.route) {
      return working.route.pageId !== "" && this.model ? `${head}: ${routeFromLabel(this.model, working.route)}` : head;
    }
    return working.componentId ? `${head}: ${this.reads.labelOf(working.componentId)}` : head;
  }

  /** Writes the copy as one undo step, as text; `false` when a problem holds it back. */
  private apply(): boolean {
    const working = this.working;
    const controller = this.ctrl;
    if (!working || !controller) {
      return true;
    }
    if (working.route) {
      return this.applyRoute(working, working.route);
    }
    if (this.workingProblem() !== undefined || !working.componentId) {
      this.paint();
      this.root.querySelector<HTMLElement>("#logic-problem")?.focus();
      return false;
    }
    const expression = this.workingExpression();
    if (!expression.ok) {
      return false;
    }
    const stored = storedTextOf(working);
    let value: unknown;
    if (stored !== "") {
      value =
        working.run === "both" || BROWSER_ONLY_KEYS.has(working.ruleKey)
          ? stored
          : { formula: stored, run: working.run };
    }
    const edits: Array<{ componentId: string; propertyPath: string; value: unknown; target?: "rules" }> = [];
    // The rule itself is written only when its text or run scope changed (or it is new): an
    // untouched rule stays byte-for-byte.
    if (
      working.ruleId === undefined ||
      working.text.trim() !== working.openedText.trim() ||
      working.run !== working.openedRun
    ) {
      edits.push({ componentId: working.componentId, propertyPath: working.ruleKey, value, target: "rules" });
    }
    // A check's words: `messages.rule`, a string in the form's default language. Its
    // translations are the map's and stay as they are, flagged "Source changed" when
    // the words change; an emptied text removes the entry, and the controller prunes its translations
    // with it. Same undo step as the rule.
    if (working.kind === "validate" && value !== undefined && working.message.trim() !== working.openedMessage.trim()) {
      const words = working.message.trim();
      edits.push({
        componentId: working.componentId,
        propertyPath: "messages.rule",
        value: words === "" ? undefined : words
      });
    } else if (
      working.kind === "validate" &&
      value === undefined &&
      this.reads.storedRuleMessage(working.componentId) !== undefined
    ) {
      // An emptied check is removed, and its words go with it, as Remove takes them.
      edits.push({ componentId: working.componentId, propertyPath: "messages.rule", value: undefined });
    }
    if (working.kind === "show" || working.kind === "hide") {
      const storedBehavior = (
        controller.snapshotNode(working.componentId)?.configuration as Record<string, unknown> | undefined
      )?.hiddenValueBehavior;
      // The same key the inspector's "When hidden" writes, and like it only for a choice other than the default.
      const next = working.hidden === this.reads.hiddenDefaultOf(working.componentId) ? undefined : working.hidden;
      if (storedBehavior !== next) {
        edits.push({ componentId: working.componentId, propertyPath: "hiddenValueBehavior", value: next });
      }
    }
    // On paper: printed always while the rule hides it, with the rule's own words as
    // its note the first time; a note the author has since reworded is kept.
    if (
      working.kind === "show" ||
      working.kind === "hide" ||
      working.kind === "show-step" ||
      working.kind === "hide-step"
    ) {
      const wasPaper = this.reads.printShowOf(working.componentId) === "always";
      if (working.paper && !wasPaper) {
        edits.push({ componentId: working.componentId, propertyPath: "print.show", value: "always" });
        const configuration = controller.snapshotNode(working.componentId)?.configuration as
          Record<string, unknown> | undefined;
        const existing = (configuration?.print as Record<string, unknown> | undefined)?.note;
        if (existing === undefined && expression.expression && this.logicWords) {
          const words = sentenceText(this.logicWords.conditionSentence(expression.expression));
          edits.push({
            componentId: working.componentId,
            propertyPath: "print.note",
            value: this.text("logic.paper.note", { condition: words })
          });
        }
      } else if (!working.paper && wasPaper) {
        edits.push({ componentId: working.componentId, propertyPath: "print.show", value: undefined });
      }
    }
    const ruleId = value !== undefined ? `form:${working.componentId}:${working.ruleKey}` : undefined;
    // Re-based before the write: the change it raises repaints with this as the clean copy.
    if (ruleId) {
      working.ruleId = ruleId;
      working.openedText = working.text;
      working.openedRun = working.run;
      working.openedMessage = working.message;
      working.baseline = serializeWorking(working);
      if (
        working.kind === "show" ||
        working.kind === "hide" ||
        working.kind === "show-step" ||
        working.kind === "hide-step"
      ) {
        this.authoredKinds.set(ruleId, { kind: working.kind, stored });
        this.authoredStamp += 1;
      }
    } else {
      this.working = undefined;
      this.formulaBox.drop();
    }
    controller.setProperties(edits);
    this.announce(this.text("logic.announce.applied"));
    return true;
  }

  /**
   * Writes a Go to rule through the Journeys mode's host, to the journey's own controller as one
   * undo step: a new rule is added to its step (before the step's first rule with no condition),
   * a saved one changes its target and condition together. The form's controller is not written.
   */
  private applyRoute(working: Working, route: WorkingRoute): boolean {
    const host = this.journeyHost();
    const refuse = (message?: string): boolean => this.refuseRoute(message);
    const problem = this.workingProblem();
    if (problem !== undefined) {
      return refuse();
    }
    if (!host?.ready()) {
      return refuse(this.text("logic.problem.notWritten"));
    }
    const stored = storedTextOf(working);
    if (working.ruleId === undefined) {
      const ref = host.create({
        journeyId: route.journeyId,
        pageId: route.pageId,
        to: route.to,
        ...(stored !== "" ? { when: stored } : {})
      });
      if (!ref) {
        return refuse(this.text("logic.problem.notWritten"));
      }
      working.ruleId = routeRuleId(ref);
      route.routeIndex = ref.routeIndex;
      route.openedTo = route.to;
      working.openedText = working.text;
      working.baseline = serializeWorking(working);
      this.announce(this.text("logic.announce.applied"));
      this.paint();
      return true;
    }
    if (route.routeIndex === undefined) {
      return refuse(this.text("logic.problem.routeGone"));
    }
    const change: { to?: string; when?: string } = {};
    if (route.to !== route.openedTo) {
      change.to = route.to;
    }
    if (working.text.trim() !== working.openedText.trim()) {
      change.when = stored;
    }
    if (change.to === undefined && change.when === undefined) {
      return true;
    }
    // Re-based before the write, as a form rule is: the repaint the journey's change brings sees a clean copy.
    const was = { to: route.openedTo, text: working.openedText, baseline: working.baseline };
    route.openedTo = route.to;
    working.openedText = working.text;
    working.baseline = serializeWorking(working);
    if (!host.update({ journeyId: route.journeyId, pageId: route.pageId, routeIndex: route.routeIndex }, change)) {
      route.openedTo = was.to;
      working.openedText = was.text;
      working.baseline = was.baseline;
      return refuse(this.text("logic.problem.notWritten"));
    }
    this.announce(this.text("logic.announce.applied"));
    return true;
  }

  /** Puts a Go to rule's refusal on the editor's problem line and focuses it: the copy stays as it was. */
  private refuseRoute(message?: string): boolean {
    this.paint();
    if (message !== undefined) {
      const line = this.root.querySelector<HTMLElement>("[data-logic-problem]");
      if (line) {
        line.hidden = false;
        line.dataset.severity = "error";
        line.setAttribute("role", "alert");
        const text = line.querySelector<HTMLElement>("[data-logic-problem-text]");
        if (text) {
          text.textContent = message;
        }
      }
    }
    this.root.querySelector<HTMLElement>("#logic-problem")?.focus();
    return false;
  }

  /** Moves a saved Go to rule one place in the order its step tries them in: one undo step, applied at once (the copy beside it is kept). */
  private moveRoute(delta: -1 | 1): void {
    const working = this.working;
    const route = working?.route;
    const host = this.journeyHost();
    if (!working || !route || route.routeIndex === undefined || working.ruleId === undefined || !host) {
      return;
    }
    this.movingRoute = true;
    let moved: LogicRouteRef | undefined;
    try {
      moved = host.move({ journeyId: route.journeyId, pageId: route.pageId, routeIndex: route.routeIndex }, delta);
    } finally {
      this.movingRoute = false;
    }
    if (!moved) {
      return;
    }
    // The rule is the same one a place further on: it is named by its position.
    route.routeIndex = moved.routeIndex;
    working.ruleId = routeRuleId(moved);
    this.changeStamp += 1;
    this.announce(
      this.text("logic.announce.moved", {
        position: ordinalText(moved.routeIndex + 1, this.words.locale, this.text),
        total:
          this.model?.journeys
            .find((journey) => journey.id === route.journeyId)
            ?.pages.find((page) => page.id === route.pageId)?.routes ?? 0
      })
    );
    this.paint();
    this.root.querySelector<HTMLElement>(`[data-logic-move="${delta}"]:not([disabled])`)?.focus();
  }

  /**
   * Drops the open rule, its tried values and any switch held behind its question, without a
   * question: the shell's way out of a workspace the host removed.
   */
  public discardPending(): void {
    // The leave question the controller holds for the open rule goes with it (a Stay: only the held run is dropped).
    if (this.ctrl?.unsavedChangesPrompt()?.external?.id === GUARD_ID) {
      this.ctrl.answerUnsavedChangesPrompt("stay");
    }
    // So does the surface's own switch question: left up, it would stay a modal in the hidden host.
    this.heldSwitch = undefined;
    this.discard();
  }

  private discard(): void {
    this.working = undefined;
    this.formulaBox.drop();
    this.tryIt.clear();
    this.paint();
  }

  private removeRule(): void {
    const working = this.working;
    if (working?.route) {
      const route = working.route;
      const host = this.journeyHost();
      if (route.routeIndex === undefined || working.ruleId === undefined || !host) {
        return;
      }
      // The editor closes before the write, so the repaint the journey's change brings draws the list; a rule that
      // was not removed (a stale position, a refusal) keeps its copy and says so rather than announcing a removal.
      this.working = undefined;
      this.formulaBox.drop();
      if (!host.remove({ journeyId: route.journeyId, pageId: route.pageId, routeIndex: route.routeIndex })) {
        this.working = working;
        this.refuseRoute(this.text("logic.problem.notWritten"));
        return;
      }
      this.announce(this.text("logic.announce.removed"));
      return;
    }
    if (!working?.componentId || working.ruleId === undefined) {
      return;
    }
    const componentId = working.componentId;
    this.working = undefined;
    this.formulaBox.drop();
    const edits: Array<{ componentId: string; propertyPath: string; value: unknown; target?: "rules" }> = [
      { componentId, propertyPath: working.ruleKey, value: undefined, target: "rules" }
    ];
    // A check's words go with it, in the same undo step.
    if (working.kind === "validate" && this.reads.storedRuleMessage(componentId) !== undefined) {
      edits.push({ componentId, propertyPath: "messages.rule", value: undefined });
    }
    this.ctrl?.setProperties(edits);
    this.announce(this.text("logic.announce.removed"));
  }

  /** The foot's second button: Discard while the copy differs from the stored rule, else Close. */
  private discardWord(dirty: boolean): string {
    return this.text(dirty ? "logic.editor.discard" : "logic.editor.close");
  }

  private announce(text: string): void {
    const live = this.root.querySelector<HTMLElement>("[data-logic-live]") ?? this.ownLiveRegion();
    live.textContent = text;
  }

  private ownLiveRegion(): HTMLElement {
    const region = document.createElement("p");
    region.className = "sr-only";
    region.setAttribute("aria-live", "polite");
    region.dataset.logicLive = "";
    this.root.append(region);
    return region;
  }

  // --- events -----------------------------------------------------------------------

  private bind(): void {
    if (this.bound) {
      return;
    }
    this.bound = true;
    this.root.addEventListener("click", (event) => this.onClick(event));
    this.root.addEventListener("change", (event) => this.onEdit(event, "change"));
    this.root.addEventListener("input", (event) => this.onEdit(event, "input"));
    this.root.addEventListener("keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      // An input method's Escape drops its candidate; it closes nothing here.
      if (key !== "Escape" || composingKey(event as KeyboardEvent)) {
        return;
      }
      if (this.newMenuOpen) {
        event.stopPropagation();
        this.newMenuOpen = false;
        this.paint();
        this.root.querySelector<HTMLElement>("[data-logic-new]")?.focus();
      } else if (this.runMenuOpen) {
        event.stopPropagation();
        this.runMenuOpen = false;
        this.paint();
        this.root.querySelector<HTMLElement>("[data-logic-run-btn]")?.focus();
      } else {
        this.sheet.onEscape(event as KeyboardEvent);
      }
    });
    // Escape on the prompt is Stay, as the inspector's is.
    this.root.addEventListener(
      "cancel",
      (event) => {
        // Whatever the event was dispatched on: not always an element.
        if ((event.target as Partial<HTMLElement> | null)?.dataset?.prompt !== undefined) {
          event.preventDefault();
          this.answerPrompt("stay");
        }
      },
      true
    );
  }

  private onClick(event: Event): void {
    const target = event.target as HTMLElement;
    const hit = (selector: string): HTMLElement | null => target.closest<HTMLElement>(selector);
    const answer = unsavedAnswerOf(event.target);
    if (answer) {
      this.answerPrompt(answer);
      return;
    }
    const filter = hit("[data-logic-filter]");
    if (filter) {
      this.filter = filter.dataset.logicFilter as LogicFilterId;
      this.spotlight = undefined;
      this.paint();
      return;
    }
    const spotlight = hit("[data-logic-spotlight]");
    if (spotlight && this.model) {
      const diagnostic = this.model.diagnostics[Number(spotlight.dataset.logicSpotlight)];
      this.spotlight = new Set(diagnostic?.ruleIds ?? []);
      this.paint();
      return;
    }
    if (hit("[data-logic-new]")) {
      this.newMenuOpen = !this.newMenuOpen;
      this.paint();
      if (this.newMenuOpen) {
        this.root.querySelector<HTMLElement>("[data-logic-new-kind]")?.focus();
      }
      return;
    }
    const kind = hit("[data-logic-new-kind]");
    if (kind) {
      const next = kind.dataset.logicNewKind as LogicRuleKind;
      this.requestOpen(() => this.openNew(next));
      return;
    }
    const doc = hit("[data-logic-open-doc]");
    if (doc) {
      this.dispatchEvent(
        new CustomEvent<LogicOpenDocumentDetail>("logic-open-document", {
          detail: { mode: doc.dataset.logicOpenDoc as "journeys" | "pdf", documentId: doc.dataset.docId ?? "" },
          bubbles: true,
          composed: true
        })
      );
      return;
    }
    // The Pinned-by line asks the shell to open a test or scaffold one; the shell owns the Tests panel.
    const openTest = hit("[data-logic-open-test]");
    if (openTest) {
      this.dispatchEvent(
        new CustomEvent<BuilderLogicOpenTestDetail>("builder-logic-open-test", {
          detail: { entryId: openTest.dataset.logicOpenTest ?? "" },
          bubbles: true,
          composed: true
        })
      );
      return;
    }
    const writeTest = hit("[data-logic-write-test]");
    if (writeTest) {
      this.dispatchEvent(
        new CustomEvent<BuilderLogicWriteTestDetail>("builder-logic-write-test", {
          detail: { ruleId: writeTest.dataset.logicWriteTest ?? "" },
          bubbles: true,
          composed: true
        })
      );
      return;
    }
    const card = hit("[data-logic-rule]");
    if (card && this.model) {
      const rule = this.model.rules.find((entry) => entry.id === card.dataset.logicRule);
      if (rule && rule.id !== this.working?.ruleId) {
        this.requestOpen(() => this.open(rule));
      }
      return;
    }
    if (hit("[data-logic-apply]")) {
      this.apply();
      return;
    }
    if (hit("[data-logic-discard]") || hit("[data-logic-close]")) {
      this.discard();
      return;
    }
    if (hit("[data-logic-remove]")) {
      this.removeRule();
      return;
    }
    const move = hit("[data-logic-move]");
    if (move) {
      if (!(move as HTMLButtonElement).disabled) {
        this.moveRoute(move.dataset.logicMove === "-1" ? -1 : 1);
      }
      return;
    }
    const working = this.working;
    if (!working) {
      if (this.newMenuOpen && !hit(".new-rule")) {
        this.newMenuOpen = false;
        this.paint();
      }
      return;
    }
    if (hit("[data-logic-run-btn]")) {
      this.runMenuOpen = !this.runMenuOpen;
      this.paint();
      if (this.runMenuOpen) {
        this.root.querySelector<HTMLElement>(`[data-logic-run="${working.run}"]`)?.focus();
      }
      return;
    }
    const run = hit("[data-logic-run]");
    if (run) {
      working.run = run.dataset.logicRun as RunScope;
      this.runMenuOpen = false;
      this.paint();
      this.root.querySelector<HTMLElement>("[data-logic-run-btn]")?.focus();
      return;
    }
    const tryOne = hit("[data-logic-try-one]");
    if (tryOne) {
      const formula = tryOne.dataset.logicTryOne ?? "";
      working.text = formula;
      this.formulaBox.setText(formula);
      this.formulaBox.focus();
      this.refreshLive();
      return;
    }
    if (hit("[data-logic-editor-retry]")) {
      this.formulaBox.retry();
      return;
    }
    if (this.runMenuOpen && !hit(".run-pick")) {
      this.runMenuOpen = false;
      this.paint();
    }
  }

  private answerPrompt(decision: "save" | "discard" | "stay"): void {
    const controller = this.ctrl;
    if (controller?.unsavedChangesPrompt()?.external?.id === GUARD_ID) {
      controller.answerUnsavedChangesPrompt(decision);
      return;
    }
    const next = this.heldSwitch;
    this.heldSwitch = undefined;
    if (decision === "stay") {
      this.paint();
      return;
    }
    if (decision === "save" && !this.apply()) {
      return;
    }
    if (decision === "discard") {
      this.working = undefined;
      this.formulaBox.drop();
    }
    next?.();
    if (!next) {
      this.paint();
    }
  }

  private onEdit(event: Event, type: "input" | "change"): void {
    const target = event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    // An element with no `dataset` (one outside HTML and SVG) is read as one with no data.
    const data = (target as Partial<HTMLElement>).dataset ?? {};
    const working = this.working;
    if (this.tryIt.onEdit(data, target)) {
      return;
    }
    if (!working) {
      return;
    }
    if (
      working.route &&
      type === "change" &&
      (data.logicFrom !== undefined || data.logicTo !== undefined) &&
      this.model
    ) {
      const route = working.route;
      if (data.logicFrom !== undefined) {
        const picked = parseRouteKey(target.value);
        route.journeyId = picked?.journeyId ?? "";
        route.pageId = picked?.pageId ?? "";
        // Where the step goes by default: the next step in order, else the end; a target the new step cannot name is dropped first.
        const targets = route.pageId === "" ? [] : routeTargets(this.model, { ...route, to: "" }, this.text);
        if (!targets.some((choice) => choice.value === route.to)) {
          route.to = targets[0]?.value ?? "";
        }
      } else {
        route.to = target.value;
      }
      this.paint();
      return;
    }
    if (data.logicTarget !== undefined && type === "change") {
      const componentId = target.value || undefined;
      // A target that already has this rule opens it rather than writing over it; a copy with other
      // changes keeps them and the target, and the summary line says Apply replaces that rule.
      const existing = componentId ? this.storedRuleOn(componentId, working.ruleKey) : undefined;
      if (existing && !this.dirtyBeyondTarget()) {
        this.open(existing);
        return;
      }
      working.componentId = componentId;
      if (componentId) {
        const stored = (this.ctrl!.snapshotNode(componentId)?.configuration as Record<string, unknown> | undefined)
          ?.hiddenValueBehavior;
        working.hidden = (stored as HiddenValueBehavior | undefined) ?? this.reads.hiddenDefaultOf(componentId);
        // "On paper" starts from the field as stored: Apply compares it with the live `print.show`,
        // so an unticked box would clear an "Always printed" the Print workspace set.
        working.paper = this.reads.printShowOf(componentId) === "always";
        if (working.kind === "validate" && working.message.trim() === working.openedMessage.trim()) {
          // The field's stored words are what a save would replace, so the box starts from them.
          // Words the author already typed are theirs: only an untouched box is seeded.
          const cleanBefore = !this.dirtyBeyondTarget();
          const messages = (this.ctrl!.snapshotNode(componentId)?.configuration as Record<string, unknown> | undefined)
            ?.messages;
          const storedWords =
            messages && typeof messages === "object" && !Array.isArray(messages)
              ? (messages as Record<string, unknown>).rule
              : undefined;
          const words = typeof storedWords === "string" ? storedWords : "";
          working.message = words;
          working.openedMessage = words;
          if (cleanBefore) {
            // The seeded words are the copy's starting point, not an edit: the baseline moves with them,
            // so a later target switch still opens the other field's rule.
            working.baseline = serializeWorking({ ...working, componentId: undefined });
          }
        }
      }
      this.paint();
      return;
    }
    if (data.logicPaper !== undefined) {
      working.paper = (target as HTMLInputElement).checked;
      this.refreshLive();
      return;
    }
    if (data.logicMessage !== undefined) {
      // A keystroke: the copy and the live parts follow, the box keeps its caret (no repaint).
      working.message = target.value;
      this.refreshLive();
      return;
    }
    if (data.logicHidden !== undefined) {
      working.hidden = target.value as HiddenValueBehavior;
      this.refreshLive();
    }
  }

  /** Whether the copy has changes besides its target (a target switch then keeps them). */
  private dirtyBeyondTarget(): boolean {
    const working = this.working;
    if (!working) {
      return false;
    }
    return serializeWorking({ ...working, componentId: undefined }) !== working.baseline;
  }

  /**
   * After a keystroke: the parts that follow the copy ("Not applied", Apply, the summary line,
   * "Reads as", Try it) without a repaint, so the box being typed in keeps its caret. Try it's
   * boxes are redrawn only when the fields the formula reads change; otherwise its answer alone.
   */
  private refreshLive(): void {
    const working = this.working;
    const dirty = this.dirty;
    const flag = this.root.querySelector<HTMLElement>("[data-logic-dirty]");
    if (flag) {
      flag.hidden = !dirty;
    }
    const apply = this.root.querySelector<HTMLButtonElement>("[data-logic-apply]");
    if (apply) {
      apply.disabled = !dirty;
    }
    const discard = this.root.querySelector<HTMLButtonElement>("[data-logic-discard]");
    if (discard) {
      discard.textContent = this.discardWord(dirty);
    }
    const line = this.summaryLine();
    const problem = this.root.querySelector<HTMLElement>("[data-logic-problem]");
    if (problem) {
      problem.hidden = line === undefined;
      problem.dataset.severity = line?.severity ?? "";
      const text = problem.querySelector<HTMLElement>("[data-logic-problem-text]");
      if (text) {
        text.textContent = line?.text ?? "";
      }
      if (line?.severity === "error") {
        problem.setAttribute("role", "alert");
      } else {
        problem.removeAttribute("role");
      }
    }
    const reads = this.root.querySelector<HTMLElement>("[data-logic-reads]");
    if (reads) {
      reads.innerHTML = this.readsHtml();
    }
    const tryOne = this.root.querySelector<HTMLElement>("[data-logic-try-one-row]");
    if (tryOne && working) {
      tryOne.innerHTML = this.tryOneHtml(working);
    }
    if (working) {
      this.tryIt.refresh(working);
    }
  }

  // --- focus across repaints --------------------------------------------------------

  /** The focused control by its first Logic attribute (a checkbox or radio by its value too); no caret is kept. */
  private captureFocus(): FocusSnapshot | undefined {
    return captureFocusSnapshot(this.root, (active) =>
      attributesSelector(active, (name) => name.startsWith("data-logic") || name === "data-unsaved-stay", {
        valueFor: ["checkbox", "radio"]
      })
    );
  }

  /** A selector the repaint no longer matches leaves focus where the browser put it. */
  private restoreFocus(snapshot: FocusSnapshot | undefined): void {
    restoreFocusSnapshot(this.root, snapshot);
  }
}

export function defineBuilderLogic(): void {
  if (!canDefineCustomElements()) {
    return;
  }
  if (!customElements.get(DATUM_BUILDER_LOGIC_TAG)) {
    customElements.define(DATUM_BUILDER_LOGIC_TAG, DatumBuilderLogicElement);
  }
}

defineBuilderLogic();
