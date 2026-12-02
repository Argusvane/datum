/**
 * The Tests panel as the shell wires it: the canvas it records and asserts on, its count on the
 * strip, the rule it opens in Logic, the pins it reads from the form, and the follow-ups that
 * keep the form's tests in step when a key, a page, a journey or a language is renamed. Functions
 * over the builder element, which keeps the queue and the generation those follow-ups check.
 */
import type { ComponentNode, FormDefinition } from "../../../core/schema/types.js";
import { findJourney, readJourneys } from "../../../core/schema/journey.js";
import type { BuilderWords } from "../../logic/builder-texts.js";
import { pluckKeyMovesOf, type PluckKeyMove, type ValuePathMove } from "../../formula/rename.js";
import { formulaSignatures, formulaSignaturesKey } from "../../formula/feel-functions.js";
import type { FormulaFunctionsSource, DatumBuilderCanvasElement } from "../builder-panels.js";
import type { BuilderController } from "../../controller/builder-controller.js";
import { supportedLocaleCodes } from "../../../core/localization/supported-locales.js";
import type { DatumBuilderTestsPanelElement } from "../builder-tests-panel.js";
import type {
  BuilderTestsOpenRuleDetail,
  BuilderTestsStatusDetail,
  CanvasScenarioShowing,
  TestsAssertSnapshot,
  TestsCanvasRecording,
  TestsEntryModel,
  TestsPin,
  TestsPinsOf,
  TestsRecordListener
} from "../../form-tests/tests-model.js";
import type { FormulaFunctionSignature } from "../../../core/expressions/formula-types.js";
import type { FormTestConfiguration } from "../../../core/form-tests/form-test-types.js";
import { loadTestsPanel, testsPanelLoaded } from "../tests-panel-loader.js";
import { featureOn, type BuilderFeatureSet } from "../builder-features.js";
import type { DatumBuilderLogicElement } from "../../logic/logic-surface.js";
import type { DatumBuilderPanel } from "./element-types.js";
import type { BuilderWorkspace } from "./workspace-ids.js";
import type { LazyPanelId } from "./strip-panels.js";

/** What a refusal says: an Error's (or a DOMException's) message, or the thrown value itself. */
/** The node with this id in a tree, if any. */
export function findNodeById(node: ComponentNode, id: string): ComponentNode | undefined {
  if (node.id === id) {
    return node;
  }
  for (const children of Object.values(node.children ?? {})) {
    for (const child of children) {
      const found = findNodeById(child, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

/** What the Tests panel's wiring reads and drives on the builder element. */
export interface TestsWiringHost {
  readonly rootNode: ShadowRoot;
  readonly ctrl: BuilderController;
  canvasEl: DatumBuilderCanvasElement;
  testsPanelEl: DatumBuilderTestsPanelElement | undefined;
  testsPanelHost: HTMLElement | undefined;
  testsFailing: number;
  testsRenameChain: Promise<void>;
  testsGeneration: number;
  droppedFollows: Array<{ key: { from: string; to: string }; again: () => void }>;
  pendingRuleOpen: string | undefined;
  pendingRuleKind: string | undefined;
  testsPinsStamp: number;
  testsPinsMemo: { stamp: number; key: string; source: TestsPinsOf } | undefined;
  testsPinsRequest: number;
  activePanel: DatumBuilderPanel | undefined;
  workspaceValue: BuilderWorkspace;
  featuresValue: BuilderFeatureSet;
  logicEl: DatumBuilderLogicElement | undefined;
  formulaFunctionsValue: FormulaFunctionsSource | undefined;
  readonly words: BuilderWords;
  logicDefinitionSource: (() => FormDefinition | undefined) | undefined;
  overviewShown: boolean;
  reportFailure(message: string, cause: unknown): void;
  availableWorkspaces(): BuilderWorkspace[];
  panelOff(id: string | undefined): boolean;
  setWorkspace(id: BuilderWorkspace): boolean;
  enterOfferedWorkspace(id: BuilderWorkspace, options?: { fromMode?: boolean }): boolean;
  readonly activeController: BuilderController;
  switchPanel(panel: DatumBuilderPanel | undefined): void;
  setPanel(requested: DatumBuilderPanel | undefined): void;
  showScenarioOnCanvas(showing: CanvasScenarioShowing | undefined): void;
  readonly recordOnCanvasForTests: (listener: TestsRecordListener) => () => void;
  readonly assertSnapshotForTests: () => TestsAssertSnapshot | undefined;
  readonly assertReadyForTests: () => boolean;
  applyTestsCount(): void;
  flushPendingRuleOpen(): void;
  localeTargets: Map<string, string>;
  ensureLazyPanel(id: LazyPanelId): Promise<void>;
}

/**
 * Hands a scenario's step to the canvas for Show me, or ends the showing. The canvas method is
 * the canvas role's (`showScenario`); until it exists the call is a no-op, and ending a showing
 * asks nothing of a canvas that never showed one.
 */
export function showScenarioOnCanvas(shell: TestsWiringHost, showing: CanvasScenarioShowing | undefined): void {
  const canvas = shell.canvasEl as unknown as { showScenario?(value: CanvasScenarioShowing | undefined): void; scenarioShowing?: CanvasScenarioShowing } | undefined;
  if (showing === undefined) {
    const current = canvas?.scenarioShowing;
    if (current === undefined) {
      return;
    }
    canvas?.showScenario?.(undefined);
    // The shell's own ending (the panel closed, Back to editing) tells the panel, as the canvas's does.
    try {
      current.onStop();
    } catch (error) {
      console.warn("datum-builder: the Tests panel's onStop failed.", error);
    }
    return;
  }
  // Logic, Data and an overview put the canvas away: Show me brings the form's canvas back first, past the
  // unsaved-edits guard, with the Tests panel the one open. A switch the prompt holds back shows nothing.
  if (canvasPutAway(shell)) {
    if (!shell.availableWorkspaces().includes("form")) {
      showing.onStop();
      return;
    }
    let now = true;
    const ran = shell.activeController.requestLeave(() => {
      if (shell.enterOfferedWorkspace("form") && now) {
        shell.setPanel("tests");
        canvas?.showScenario?.(showing);
      }
    });
    if (!ran) {
      now = false;
      showing.onStop();
    }
    return;
  }
  canvas?.showScenario?.(showing);
}

/**
 * What the Tests panel offers that another feature owns: Show me needs Try it's step control
 * (the `try-it` feature), Open rule the Logic workspace. Called when the panel is
 * wired and whenever the features move.
 */
export function syncTestsPanelFeatures(shell: TestsWiringHost, panel: DatumBuilderTestsPanelElement | undefined = shell.testsPanelEl): void {
  if (!panel) {
    return;
  }
  const tryIt = featureOn(shell.featuresValue, "try-it");
  panel.showOnCanvas = tryIt ? (showing) => shell.showScenarioOnCanvas(showing) : undefined;
  panel.openRuleAvailable = shell.availableWorkspaces().includes("logic");
  // Record and Assert this ride on Try it's runtime: offered while the feature is on, else the
  // panel draws neither. The callbacks reach the canvas when called, so a canvas rebuilt since is the one asked.
  const recording = panel as unknown as {
    recordOnCanvas?: ((listener: TestsRecordListener) => () => void) | undefined;
    assertSnapshot?: (() => TestsAssertSnapshot | undefined) | undefined;
    assertReady?: (() => boolean) | undefined;
  };
  // Stable functions, set only when the answer changes: the panel ends a recording when it loses the callback.
  const record = tryIt ? shell.recordOnCanvasForTests : undefined;
  if (recording.recordOnCanvas !== record) {
    recording.recordOnCanvas = record;
  }
  const assert = tryIt ? shell.assertSnapshotForTests : undefined;
  if (recording.assertSnapshot !== assert) {
    recording.assertSnapshot = assert;
  }
  // Whether Assert this has a form to read, without building the snapshot to find out: set before a paint asks.
  const ready = tryIt ? shell.assertReadyForTests : undefined;
  if (recording.assertReady !== ready) {
    recording.assertReady = ready;
  }
}

/** Whether the Tests panel is recording (its `recording` getter); false before its chunk is wired. */
export function testsPanelRecording(shell: TestsWiringHost): boolean {
  return (shell.testsPanelEl as unknown as { recording?: unknown } | undefined)?.recording === true;
}

/** The canvas as the Tests panel's Record and Assert this see it; absent until the canvas role's methods land. */
export function recordingCanvas(shell: TestsWiringHost): TestsCanvasRecording | undefined {
  const canvas = shell.canvasEl as unknown as Partial<TestsCanvasRecording> | undefined;
  return typeof canvas?.recordTry === "function" && typeof canvas.assertSnapshot === "function" ? (canvas as TestsCanvasRecording) : undefined;
}

/** Whether the workspace on the page puts the canvas away (the styles' `display: none` for these). */
export function canvasPutAway(shell: TestsWiringHost): boolean {
  const workspace = shell.workspaceValue;
  return workspace === "logic" || workspace === "data" || workspace === "languages" || workspace === "print" || shell.overviewShown;
}

/** Listens to the panel's events on its host, which outlives the upgrade; the markup redraw makes a new host and listens again. */
export function wireTestsPanelHost(shell: TestsWiringHost): void {
  const host = shell.testsPanelHost;
  if (!host) {
    return;
  }
  host.addEventListener("builder-tests-status", (event) => {
    const failed = (event as CustomEvent<BuilderTestsStatusDetail>).detail?.failed;
    shell.testsFailing = typeof failed === "number" && failed > 0 ? Math.floor(failed) : 0;
    shell.applyTestsCount();
  });
  host.addEventListener("builder-tests-open-rule", (event) => {
    const detail = (event as CustomEvent<BuilderTestsOpenRuleDetail>).detail;
    if (detail && typeof detail.componentId === "string") {
      openRuleInLogic(shell, detail.componentId, typeof detail.kind === "string" ? detail.kind : undefined);
    }
  });
  // A leave held for the panel's unapplied edit is asked in the panel: a closed panel is opened to ask it.
  host.addEventListener("builder-tests-reveal", () => {
    if (shell.activePanel !== "tests" && !shell.panelOff("tests")) {
      shell.setPanel("tests");
    }
  });
  shell.applyTestsCount();
}

/**
 * The count on the Tests strip item: tests failing, erroring or not parsing, as the panel last
 * said. Drawn as the workspace tabs draw theirs (a danger chip, hidden from a screen reader and
 * put into the item's name in words) and gone at zero.
 */
export function applyTestsCount(shell: TestsWiringHost): void {
  const item = shell.rootNode?.querySelector<HTMLElement>("[data-tests-panel-item]");
  if (!item) {
    return;
  }
  const label = shell.words.text("shell.panel.tests.label");
  let badge = item.querySelector<HTMLElement>(".strip-count");
  if (shell.testsFailing > 0) {
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "strip-count";
      badge.setAttribute("aria-hidden", "true");
      item.append(badge);
    }
    badge.textContent = String(shell.testsFailing);
    item.setAttribute("aria-label", shell.words.text("phoneMenu.row", { label, problems: shell.words.plural("problems.count", shell.testsFailing) }));
  } else {
    badge?.remove();
    item.setAttribute("aria-label", label);
  }
}

/**
 * Open rule: Logic comes up on the component's rule. Logic is a lazy
 * surface, so the request waits in {@link pendingRuleOpen} until the surface is there. A switch
 * the unsaved-edits prompt holds back drops the request: it should not fire later, when the
 * author opens Logic for another reason.
 */
export function openRuleInLogic(shell: TestsWiringHost, componentId: string, kind?: string): void {
  if (!shell.availableWorkspaces().includes("logic")) {
    return;
  }
  shell.pendingRuleOpen = componentId;
  shell.pendingRuleKind = kind;
  if (!shell.setWorkspace("logic")) {
    shell.pendingRuleOpen = undefined;
    shell.pendingRuleKind = undefined;
    return;
  }
  shell.flushPendingRuleOpen();
}

export function flushPendingRuleOpen(shell: TestsWiringHost): void {
  if (shell.pendingRuleOpen === undefined || !shell.logicEl) {
    return;
  }
  const componentId = shell.pendingRuleOpen;
  const kind = shell.pendingRuleKind;
  shell.pendingRuleOpen = undefined;
  shell.pendingRuleKind = undefined;
  // A field with several rules opens the one the test reads; no kind: its first.
  if (kind === undefined) {
    shell.logicEl.openRuleFor(componentId);
  } else {
    shell.logicEl.openRuleFor(componentId, kind);
  }
}

/**
 * Opens the Tests panel (the drawer of the workspace the author is in) and, once its chunk is
 * wired, calls `call` on it: the Logic editor's Pinned-by buttons land here.
 * Nothing happens where the Tests panel is off; a drawer switch the unsaved-edits prompt holds
 * back drops the call, which should not fire later when the panel opens for another reason.
 */
export async function withTestsPanel(shell: TestsWiringHost, call: (panel: { openEntry?(id: string): void; writeTestFor?(ruleId: string): void }) => void): Promise<void> {
  if (shell.panelOff("tests")) {
    return;
  }
  shell.switchPanel("tests");
  await shell.ensureLazyPanel("tests");
  const panel = shell.testsPanelEl as unknown as { openEntry?(id: string): void; writeTestFor?(ruleId: string): void } | undefined;
  if (panel && shell.activePanel === "tests") {
    call(panel);
  }
}

/**
 * Feeds the Logic surface's "Pinned by" line. With no scenarios there is
 * nothing to read, so the surface gets an answer of "none" without the Tests chunk being
 * fetched (its Write a test is then the way in); with scenarios the chunk is loaded and
 * the pins are the coverage of the committed tree by the parsed entries, memoised by the
 * controller change and the tests block. Until the chunk answers the surface draws no line.
 * Recomputed only while Logic is the workspace, since nothing else shows the line.
 */
export function feedTestsPins(shell: TestsWiringHost): void {
  const logic = shell.logicEl;
  if (!logic) {
    return;
  }
  if (shell.panelOff("tests")) {
    shell.testsPinsMemo = undefined;
    logic.testsPins = undefined;
    return;
  }
  if (shell.workspaceValue !== "logic") {
    return;
  }
  const tests = shell.ctrl.tests();
  // The controller hands out a copy of the block each time, so the memo compares what it holds;
  // and what the host's registry holds now, which can change while it stays the same object.
  const key = tests ? `${formulaSignaturesKey(shell.formulaFunctionsValue?.signatures() ?? [])}\u0000${JSON.stringify(tests)}` : "";
  const memo = shell.testsPinsMemo;
  if (memo && memo.stamp === shell.testsPinsStamp && memo.key === key) {
    logic.testsPins = memo.source;
    return;
  }
  const request = ++shell.testsPinsRequest;
  const stamp = shell.testsPinsStamp;
  const settle = (source: TestsPinsOf | undefined): void => {
    if (request !== shell.testsPinsRequest) {
      return;
    }
    shell.testsPinsMemo = source ? { stamp, key, source } : undefined;
    if (shell.logicEl === logic) {
      logic.testsPins = source;
    }
  };
  if (!tests?.scenarios.length) {
    settle(() => []);
    return;
  }
  const loaded = testsPanelLoaded();
  if (loaded) {
    settle(testsPinsFrom(shell, loaded, tests));
    return;
  }
  // Pins from before this change could name tests that are gone: draw nothing until the chunk answers.
  logic.testsPins = undefined;
  loadTestsPanel().then(
    (module) => settle(testsPinsFrom(shell, module, tests)),
    (cause: unknown) => shell.reportFailure(`${shell.words.text("shell.load.failed.tests")} ${shell.words.text("shell.load.check")}`, cause)
  );
}

/** The pins of a tests block over the committed tree, through the chunk's coverage; `undefined` when the chunk cannot answer. */
export function testsPinsFrom(shell: TestsWiringHost, module: unknown, tests: FormTestConfiguration): TestsPinsOf | undefined {
  // The entries come from the chunk's parser: its own `parseTestsEntries`, else the runner it builds (`parse` is pure).
  const chunk = module as {
    parseTestsEntries?(tests: FormTestConfiguration, signatures: readonly FormulaFunctionSignature[]): TestsEntryModel[];
    createTestsRunner?(options: { definition(): FormDefinition | undefined; root(): ComponentNode; signatures(): readonly FormulaFunctionSignature[] }): { parse(tests: FormTestConfiguration | undefined): TestsEntryModel[] };
    testsPinsOf?(root: ComponentNode, definition: FormDefinition, entries: readonly TestsEntryModel[], signatures: readonly FormulaFunctionSignature[]): ReadonlyMap<string, readonly TestsPin[]>;
  };
  if (!chunk.testsPinsOf || (!chunk.parseTestsEntries && !chunk.createTestsRunner)) {
    return undefined;
  }
  try {
    const plugins: readonly FormulaFunctionSignature[] = shell.formulaFunctionsValue?.signatures() ?? [];
    // Coverage reads the rules with exactly the signatures it is given: the built-ins and the
    // host's, as the Tests panel's own pins are read. The runner adds the built-ins itself.
    const signatures = formulaSignatures(shell.formulaFunctionsValue);
    const root = shell.ctrl.snapshot();
    const whole = shell.logicDefinitionSource?.();
    const definition: FormDefinition = whole ? { ...whole, root } : { id: "builder-tests", version: "0.0.0", schemaVersion: "1", root };
    const entries = chunk.parseTestsEntries
      ? chunk.parseTestsEntries(tests, signatures)
      : chunk.createTestsRunner!({ definition: () => undefined, root: () => root, signatures: () => plugins }).parse(tests);
    const pins = chunk.testsPinsOf(root, definition, entries, signatures);
    return (ruleId) => pins.get(ruleId) ?? [];
  } catch (cause) {
    console.warn("datum-builder: the Pinned-by line could not be read from the tests.", cause);
    return undefined;
  }
}

/**
 * A rename in the form is followed in the scenarios that name the field:
 * the tests panel's chunk rewrites the sources, in the rename's own step of the history. The
 * chunk loads here when it has not (a form with scenarios renames before the panel was ever
 * opened); a failed load is the host's datum-error and the scenarios stay as they were. Each
 * rename waits for the one before it, so two quick renames both land.
 */
export function followRenameInTests(shell: TestsWiringHost, renamed: { from: string; to: string; dataPath?: ValuePathMove | undefined }, root: ComponentNode): void {
  // No Tests panel on this page, no chunk to fetch: an absent-code host would answer each rename with a datum-error.
  if (shell.panelOff("tests") || !shell.ctrl.tests()?.scenarios.length) {
    return;
  }
  // A component with a data key keeps its value path under a new id: the scenarios' value
  // paths stay, and only an `expect <formula>`, which reads the component by id, follows.
  const node = findNodeById(root, renamed.to);
  const dataKey = (node?.configuration as { dataKey?: unknown } | undefined)?.dataKey;
  // A row field's key moved with its id: a `pluck(<section>, "<key>")` follows it, read against the form now.
  const pluckKeys = renamed.dataPath !== undefined ? pluckKeyMovesOf(root, [renamed.dataPath]) : [];
  queueTestsRename(shell, { from: renamed.from, to: renamed.to }, undefined, undefined, typeof dataKey === "string" && dataKey !== "", pluckKeys);
}

/**
 * The scenarios' value paths follow a move of the data as a rename's ids do: queued
 * behind any rename before it, every move of the edit applied as one map, and the rewrite joined
 * to the edit's step of the history while nothing else was done since, or held for its Redo
 * while the edit is undone. A step that also renamed the component is the rename's, so its ids
 * are the step's key.
 */
export function followDataMovedInTests(shell: TestsWiringHost, moves: readonly ValuePathMove[], renamed: { from: string; to: string } | undefined): void {
  if (shell.panelOff("tests") || !shell.ctrl.tests()?.scenarios.length) {
    return;
  }
  const [first] = moves;
  const key = renamed ? { from: renamed.from, to: renamed.to } : first ? { from: first.from, to: first.to } : undefined;
  if (!key) {
    return;
  }
  // The row keys among the moves, with the sections that hold them as the form stands now.
  const pluckKeys = pluckKeyMovesOf(shell.ctrl.snapshot(), moves);
  const generation = shell.testsGeneration;
  shell.testsRenameChain = shell.testsRenameChain.then(async () => {
    try {
      const module = await loadTestsPanel();
      if (generation !== shell.testsGeneration) {
        return;
      }
      const signatures: readonly FormulaFunctionSignature[] = shell.formulaFunctionsValue?.signatures() ?? [];
      const next = module.moveValuePathsInTests(shell.ctrl.tests(), moves, signatures, pluckKeys);
      if (next !== undefined) {
        followInStep(shell, key, () => shell.ctrl.setTests(next), () => followDataMovedInTests(shell, moves, renamed));
      }
    } catch (cause) {
      shell.reportFailure(`${shell.words.text("shell.load.failed.tests")} ${shell.words.text("shell.load.check")}`, cause);
    }
  });
}

/** The scenarios follow every language whose code changed since the last change, in `given locale`. */
export function followLocaleRenames(shell: TestsWiringHost): void {
  const now = new Map(shell.ctrl.localeChangesSinceSave().renamed.map((entry) => [entry.from, entry.to]));
  // The controller also starts its lineage over without a rename or an undo (the languages set
  // again as they stand), which leaves a rename it had seen looking undone. A move counts only
  // when it ends in a code the form declares and starts from one it no longer does.
  const declared = new Set(supportedLocaleCodes(shell.ctrl.localization()));
  const moves: Array<{ from: string; to: string }> = [];
  for (const [origin, code] of now) {
    const before = shell.localeTargets.get(origin) ?? origin;
    if (before !== code && declared.has(code) && !declared.has(before)) {
      moves.push({ from: before, to: code });
    }
  }
  for (const [origin, before] of shell.localeTargets) {
    if (!now.has(origin) && before !== origin && declared.has(origin) && !declared.has(before)) {
      moves.push({ from: before, to: origin });
    }
  }
  shell.localeTargets = now;
  if (moves.length > 0 && !shell.panelOff("tests") && shell.ctrl.tests()?.scenarios.length) {
    queueLocaleRename(shell, moves);
  }
}

/** The same queue the component renames wait in, so a language rename and a component rename land in order. */
export function queueLocaleRename(shell: TestsWiringHost, moves: ReadonlyArray<{ from: string; to: string }>): void {
  const generation = shell.testsGeneration;
  shell.testsRenameChain = shell.testsRenameChain.then(async () => {
    try {
      const module = await loadTestsPanel();
      if (generation !== shell.testsGeneration) {
        return;
      }
      const signatures: readonly FormulaFunctionSignature[] = shell.formulaFunctionsValue?.signatures() ?? [];
      for (const move of moves) {
        const current = shell.ctrl.tests();
        const next = current ? module.renameLocaleInTests(current, move.from, move.to, signatures) : undefined;
        if (next !== undefined) {
          shell.ctrl.setTests(next);
        }
      }
    } catch (cause) {
      shell.reportFailure(`${shell.words.text("shell.load.failed.tests")} ${shell.words.text("shell.load.check")}`, cause);
    }
  });
}

export function followJourneyChange(shell: TestsWiringHost, detail: { reason?: string; renamed?: { journeyId?: unknown; from?: unknown; to?: unknown } | undefined } | undefined): void {
  const kind = detail?.reason === "page-rename" ? "page" : detail?.reason === "journey-rename" ? "journey" : undefined;
  const from = detail?.renamed?.from;
  const to = detail?.renamed?.to;
  if (kind === undefined || typeof from !== "string" || typeof to !== "string" || from === to) {
    return;
  }
  if (shell.panelOff("tests") || !shell.ctrl.tests()?.scenarios.length) {
    return;
  }
  // A page id is the journey's own: another journey's page of the same id stays.
  const journeyId = kind === "page" && typeof detail?.renamed?.journeyId === "string" ? detail.renamed.journeyId : undefined;
  queueTestsRename(shell, { from, to }, kind, journeyId);
}

/**
 * One rename's rewrite of the scenarios, queued behind the one before it: the chunk loads if it
 * has not, and a form opened meanwhile drops the follow. A component's rename takes the rewrite
 * into its own step of the history while nothing but other renames was done since (one Undo
 * puts the id and the scenarios back together), writes nothing while the rename is undone (its Redo brings the
 * rewrite back, {@link followInStep}), and is a step of its own after other edits; a page's or
 * a journey's is always a step of its own.
 */
export function queueTestsRename(shell: TestsWiringHost, 
    renamed: { from: string; to: string },
    kind: "page" | "journey" | undefined,
    journeyId?: string,
    formulaReadsOnly = false,
    pluckKeys: readonly PluckKeyMove[] = []): void {
  const generation = shell.testsGeneration;
  shell.testsRenameChain = shell.testsRenameChain.then(async () => {
    try {
      const module = await loadTestsPanel();
      // Another form opened while the chunk came: the rename was the last form's.
      if (generation !== shell.testsGeneration) {
        return;
      }
      const current = shell.ctrl.tests();
      if (!current?.scenarios.length) {
        return;
      }
      const signatures: readonly FormulaFunctionSignature[] = shell.formulaFunctionsValue?.signatures() ?? [];
      // The journey a scenario with no `given journey` runs, as coverage and the kernel pick it.
      const whole = journeyId !== undefined ? shell.logicDefinitionSource?.() : undefined;
      const defaultJourneyId = whole !== undefined ? (findJourney(whole) ?? readJourneys(whole)[0])?.id : undefined;
      const next =
        kind === undefined
          ? formulaReadsOnly
            ? module.renameInTests(current, renamed.from, renamed.to, signatures, { formulaReadsOnly })
            : module.renameInTests(current, renamed.from, renamed.to, signatures, pluckKeys.length > 0 ? { pluckKeys } : {})
          : module.renameInTests(current, renamed.from, renamed.to, signatures, {
              kind,
              ...(journeyId !== undefined ? { journeyId } : {}),
              ...(defaultJourneyId !== undefined ? { defaultJourneyId } : {})
            });
      if (next === undefined) {
        return;
      }
      if (kind === undefined) {
        // A component's rename: the scenarios join its entry of the history while it is still the last thing done.
        followInStep(shell, renamed, () => shell.ctrl.setTests(next), () => queueTestsRename(shell, renamed, undefined, undefined, formulaReadsOnly, pluckKeys));
      } else {
        shell.ctrl.setTests(next);
      }
    } catch (cause) {
      shell.reportFailure(`${shell.words.text("shell.load.failed.tests")} ${shell.words.text("shell.load.check")}`, cause);
    }
  });
}

/**
 * Writes a follow-up that landed a moment after its step (`write`: the scenarios rewritten once
 * their chunk is in) into that step of the history, named by `key` (the rename's ids, or the
 * first value path the edit moved). The controller drops a follow-up whose step was undone
 * meanwhile, so the scenarios never name an id or a path the form no longer has and the Redo
 * stays; the follow is kept to run again (`again`, against the scenarios as they are then) when
 * that step is redone.
 */
export function followInStep(shell: TestsWiringHost, key: { from: string; to: string }, write: () => void, again: () => void): void {
  let wrote = false;
  const joined = shell.ctrl.followRename(key, () => {
    wrote = true;
    write();
  });
  if (!joined && !wrote) {
    shell.droppedFollows.push({ key: { from: key.from, to: key.to }, again });
  }
}

/** A Redo put a step back: the follow-ups dropped while it was undone run now, named by the ids or the first path it moves. */
export function followRedone(shell: TestsWiringHost, event: { renameStepped?: { from: string; to: string } | undefined; dataMoved?: readonly ValuePathMove[] | undefined }): void {
  const keys = [event.renameStepped, event.dataMoved?.[0]].filter((key): key is { from: string; to: string } => key !== undefined);
  if (keys.length === 0 || shell.droppedFollows.length === 0) {
    return;
  }
  const redone = shell.droppedFollows.filter((follow) => keys.some((key) => key.from === follow.key.from && key.to === follow.key.to));
  shell.droppedFollows = shell.droppedFollows.filter((follow) => !redone.includes(follow));
  for (const follow of redone) {
    follow.again();
  }
}
