/**
 * The Journeys mode's Go to rules as the Logic workspace edits them (`logic-journey-host.ts`): the
 * host the Logic surface reads and writes a journey's routes through, each write one step of the
 * form's history as well as the journey's own; and the ways into the Logic editor from the
 * Journeys workspace — a rule's label or the New rule on the flow map, and a step's Logic tab.
 *
 * The mode (`journey-builder-mode.ts`) registers {@link JourneyLogicRules.journeyHost} under the
 * form's controller and tells it when the journeys move ({@link JourneyLogicRules.notify}); the
 * rules read the mode through {@link JourneyLogicHost}.
 */
import { JOURNEY_END, type Journey, type JourneyConfiguration } from "../../core/schema/journey.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { sameData } from "../../core/localization/locale-documents.js";
import type { BuilderCommand } from "../history/command-history.js";
import type { BuilderModeContext, BuilderModeWays } from "../web-component/shell/builder-modes.js";
import type { LogicJourneyHost, LogicOpenRequest, LogicRouteRef } from "../logic/logic-journey-host.js";
import type { JourneyDesigner } from "./journey-designer.js";
import {
  JOURNEY_CONTENT_SLOT,
  JOURNEY_PAGE_TYPE,
  JOURNEY_PAGES_SLOT,
  JOURNEY_ROUTE_TYPE,
  JOURNEY_ROUTES_SLOT,
  type JourneyModeModel
} from "./journey-mode-model.js";
import { collectNodes, walkNodes } from "../../core/tree/walk.js";
import { asRecord } from "../../core/util/values.js";
import { Listeners } from "../listeners.js";
import type { JourneyEntry } from "./journey-mode-entry.js";
import type { JourneyBuilderModeOptions } from "./journey-builder-mode-types.js";

/** How long a request for the Logic editor waits for a surface that is still loading. */
const LOGIC_REQUEST_LIFE_MS = 10_000;

/** What the Go to rules read of the mode. */
export interface JourneyLogicHost {
  readonly options: Pick<JourneyBuilderModeOptions, "form" | "onError">;
  readonly model: JourneyModeModel;
  readonly entries: ReadonlyMap<string, JourneyEntry>;
  /** The designer, once its chunk is in. */
  designer(): JourneyDesigner | undefined;
  /** Whether the Logic surface's writes can run: the designer and the page-only fields in, the mode not disposed of. */
  ready(): boolean;
  /** Loads the designer and the page-only fields; rejects when the designer cannot load. */
  ensureDesigner(): Promise<unknown>;
  /** A journey's entry with its designer built, built now when it is not; `undefined` while it cannot be. */
  entry(journeyId: string): JourneyEntry | undefined;
  /** The journey on the page, when its designer is built. */
  builtEntry(): JourneyEntry | undefined;
  /** The form's tree as committed. */
  formRoot(): ComponentNode;
  /** The journeys' block as a step of the form's history, from `before` to `after`. */
  blockCommand(before: JourneyConfiguration | undefined, after: JourneyConfiguration | undefined): BuilderCommand;
  /** The shell the mode is on, while it is active. */
  context(): BuilderModeContext | undefined;
}

/** The Logic workspace's way to edit the journeys' Go to rules, and the Journeys workspace's ways to it. */
export class JourneyLogicRules {
  private readonly host: JourneyLogicHost;
  private readonly listeners = new Listeners();
  private readonly openListeners = new Listeners<[LogicOpenRequest]>();
  /** What the Logic host last reported to its listeners, and the number it reads as its version. */
  private seen: { configuration: unknown; ready: boolean } | undefined;
  private version = 0;
  private memo: { configuration: unknown; journeys: Journey[] } | undefined;
  /** A request from the map made while no Logic surface was listening: held a few seconds for the one the workspace is loading. */
  private pending: { request: LogicOpenRequest; at: number } | undefined;
  /** See {@link stepping}. */
  private steppingLogic = false;

  constructor(host: JourneyLogicHost) {
    this.host = host;
  }

  /**
   * Set while a step of the form's history that a Logic write recorded ({@link withFormStep})
   * steps the journey's own controller: the form's step is that change's follow-up, so the
   * journey's change writes none of its own.
   */
  public get stepping(): boolean {
    return this.steppingLogic;
  }

  /**
   * Drops the request held for a Logic surface still loading: a rule of journeys another
   * definition replaced, which Logic must not open at whatever now sits at that journey, step and route.
   */
  public dropPending(): void {
    this.pending = undefined;
  }

  /** Tells the Logic surface the journeys moved, or that its writes can run now. A listener is told once per change. */
  public notify(): void {
    const configuration = this.host.model.configuration;
    const ready = this.host.ready();
    const seen = this.seen;
    if (seen !== undefined && seen.configuration === configuration && seen.ready === ready) {
      return;
    }
    this.seen = { configuration, ready };
    this.version += 1;
    this.listeners.notify();
  }

  /** The nodes a written route stands for: its page's and its own, and the route nodes of the page in tree order (written or not). */
  private locateRoute(
    entry: JourneyEntry,
    ref: Pick<LogicRouteRef, "pageId"> & { routeIndex?: number | undefined }
  ):
    | {
        pageNode: ComponentNode;
        routeNodeId: string | undefined;
        treeRoutes: ComponentNode[];
        placed: { nodeId: string; pageId: string; routes: readonly string[] };
      }
    | undefined {
    const placed = entry.design?.view().check.placement.pages.find((page) => page.pageId === ref.pageId);
    if (!placed) {
      return undefined;
    }
    const tree = entry.controller.snapshot();
    const pageNode = (tree.children?.[JOURNEY_PAGES_SLOT] ?? []).find((node) => node.id === placed.nodeId);
    if (!pageNode) {
      return undefined;
    }
    const treeRoutes = (pageNode.children?.[JOURNEY_ROUTES_SLOT] ?? []).filter(
      (node) => node.type === JOURNEY_ROUTE_TYPE
    );
    const routeNodeId = ref.routeIndex !== undefined ? placed.routes[ref.routeIndex] : undefined;
    return {
      pageNode,
      routeNodeId: routeNodeId !== undefined && routeNodeId !== "" ? routeNodeId : undefined,
      treeRoutes,
      placed
    };
  }

  /** A page id of the journey, or the end, as the node id a route stores; `undefined` for a page the journey does not have. */
  private routeTargetNode(entry: JourneyEntry, to: string): string | undefined {
    if (to === JOURNEY_END) {
      return JOURNEY_END;
    }
    const placed = entry.design?.view().check.placement.pages.find((page) => page.pageId === to);
    return placed !== undefined && placed.nodeId !== "" ? placed.nodeId : undefined;
  }

  /**
   * The form components a route's condition can read as answered: those asked on the page at `at`
   * in the entry's tree and the pages before it (a route is tried once its page is on the path),
   * each with all it holds. A question listed as a layout stands for everything inside it, as the
   * path engine's ownership does.
   */
  private askedThroughPage(entry: JourneyEntry, at: number): readonly string[] {
    const pages = entry.controller.previewSnapshot().children?.[JOURNEY_PAGES_SLOT] ?? [];
    const listed = new Set<string>();
    const collect = (node: ComponentNode): void => {
      const configuration = asRecord(node.configuration);
      for (const key of ["componentId", "fills"]) {
        const value = configuration[key];
        if (typeof value === "string" && value !== "") {
          listed.add(value);
        }
      }
    };
    for (const page of pages.slice(0, at + 1)) {
      (page.children?.[JOURNEY_CONTENT_SLOT] ?? []).forEach((node) => walkNodes(node, collect));
    }
    // Each listed component with all it holds.
    const found = new Set<string>();
    const walk = (node: ComponentNode, inside: boolean): void => {
      const within = inside || listed.has(node.id);
      if (within) {
        found.add(node.id);
      }
      for (const group of Object.values(node.children ?? {})) {
        for (const child of group) {
          walk(child, within);
        }
      }
    };
    walk(this.host.formRoot(), false);
    return [...found];
  }

  /** The host the Logic workspace edits this mode's Go to rules through; the controller's own undo takes each write back whole. */
  public journeyHost(): LogicJourneyHost {
    const blank = (when: unknown): boolean =>
      when === undefined || when === null || (typeof when === "string" && when.trim() === "");
    return {
      version: () => this.version,
      journeys: () => {
        const configuration = this.host.model.configuration;
        const memo = this.memo;
        if (memo !== undefined && memo.configuration === configuration) {
          return memo.journeys;
        }
        const journeys = this.host.model.journeys;
        this.memo = { configuration, journeys };
        return journeys;
      },
      ready: () => this.host.ready(),
      prepare: () =>
        this.host.ensureDesigner().then(
          () => {
            this.notify();
            return this.host.ready();
          },
          () => false
        ),
      subscribe: (listener) => this.listeners.add(listener),
      select: (ref) => {
        const entry = this.host.entry(ref.journeyId);
        const found = entry ? this.locateRoute(entry, ref) : undefined;
        const nodeId = found?.routeNodeId ?? found?.pageNode.id;
        if (entry && nodeId !== undefined && entry.controller.selectedComponentId() !== nodeId) {
          entry.controller.select(nodeId);
        }
      },
      update: (ref, change) =>
        this.withFormStep(() => {
          const entry = this.host.entry(ref.journeyId);
          const found = entry ? this.locateRoute(entry, ref) : undefined;
          if (!entry || !found?.routeNodeId) {
            return false;
          }
          const edits: Array<{ componentId: string; propertyPath: string; value: unknown }> = [];
          if (change.to !== undefined) {
            const to = this.routeTargetNode(entry, change.to);
            if (to === undefined) {
              return false;
            }
            edits.push({ componentId: found.routeNodeId, propertyPath: "to", value: to });
          }
          if (change.when !== undefined) {
            edits.push({
              componentId: found.routeNodeId,
              propertyPath: "when",
              value: change.when.trim() === "" ? undefined : change.when
            });
          }
          if (edits.length > 0) {
            entry.controller.setProperties(edits);
          }
          return true;
        }),
      create: (spec) =>
        this.withFormStep(() => {
          const entry = this.host.entry(spec.journeyId);
          const found = entry ? this.locateRoute(entry, { pageId: spec.pageId }) : undefined;
          const to = entry ? this.routeTargetNode(entry, spec.to) : undefined;
          if (!entry || !found || to === undefined) {
            return undefined;
          }
          // Before the step's first rule with no condition, which would win over it for good; else last.
          const committed = this.host.model.journeys
            .find((journey) => journey.id === spec.journeyId)
            ?.pages.find((page) => page.id === spec.pageId);
          const firstBlank = (committed?.routes ?? []).findIndex((route) => blank(route.when));
          const before = firstBlank >= 0 ? found.placed.routes[firstBlank] : undefined;
          const index = before !== undefined ? found.treeRoutes.findIndex((node) => node.id === before) : -1;
          const taken = new Set<string>(collectNodes(this.host.formRoot()).map((node) => node.id));
          walkNodes(entry.controller.snapshot(), (node) => {
            taken.add(node.id);
          });
          let n = 1;
          while (taken.has(`${JOURNEY_ROUTE_TYPE}_${n}`)) {
            n += 1;
          }
          const id = `${JOURNEY_ROUTE_TYPE}_${n}`;
          const node: ComponentNode = {
            id,
            type: JOURNEY_ROUTE_TYPE,
            configuration: { to, ...(spec.when !== undefined && spec.when.trim() !== "" ? { when: spec.when } : {}) }
          };
          const result = entry.controller.insertComponents([
            { node, parentId: found.pageNode.id, slotId: JOURNEY_ROUTES_SLOT, ...(index >= 0 ? { index } : {}) }
          ]);
          if (!result.ok) {
            return undefined;
          }
          const routeIndex = this.locateRoute(entry, { pageId: spec.pageId })?.placed.routes.indexOf(id) ?? -1;
          return routeIndex >= 0 ? { journeyId: spec.journeyId, pageId: spec.pageId, routeIndex } : undefined;
        }),
      move: (ref, delta) =>
        this.withFormStep(() => {
          const entry = this.host.entry(ref.journeyId);
          const found = entry ? this.locateRoute(entry, ref) : undefined;
          const neighbour = found?.placed.routes[ref.routeIndex + delta];
          if (!entry || !found?.routeNodeId || neighbour === undefined || neighbour === "") {
            return undefined;
          }
          const at = found.treeRoutes.findIndex((node) => node.id === neighbour);
          if (
            at < 0 ||
            !entry.controller.move(found.routeNodeId, {
              parentId: found.pageNode.id,
              slotId: JOURNEY_ROUTES_SLOT,
              index: delta < 0 ? at : at + 1
            })
          ) {
            return undefined;
          }
          return { journeyId: ref.journeyId, pageId: ref.pageId, routeIndex: ref.routeIndex + delta };
        }),
      remove: (ref) =>
        this.withFormStep(() => {
          const entry = this.host.entry(ref.journeyId);
          const found = entry ? this.locateRoute(entry, ref) : undefined;
          if (!entry || !found?.routeNodeId) {
            return false;
          }
          try {
            entry.controller.remove(found.routeNodeId);
            return true;
          } catch (error) {
            this.host.options.onError?.("The rule could not be removed", error);
            return false;
          }
        }),
      askedThrough: (journeyId, pageId) => {
        const entry = this.host.entry(journeyId);
        const placed = entry?.design?.view().check.placement.pages.find((page) => page.pageId === pageId);
        if (!entry || !placed) {
          return undefined;
        }
        const at = (entry.controller.previewSnapshot().children?.[JOURNEY_PAGES_SLOT] ?? []).findIndex(
          (node) => node.id === placed.nodeId
        );
        return at < 0 ? undefined : this.askedThroughPage(entry, at);
      },
      takePending: () => {
        const pending = this.pending;
        this.pending = undefined;
        return pending !== undefined && Date.now() - pending.at < LOGIC_REQUEST_LIFE_MS ? pending.request : undefined;
      },
      onOpen: (listener) => this.openListeners.add(listener)
    };
  }

  /**
   * A write the Logic workspace makes on a journey's own controller, as a step of the form's
   * history too. While Logic is on the page the form's controller is the one behind the bar's Undo,
   * Ctrl+Z and `undo()`, which cannot reach the journey's: without this step an Undo there would
   * quietly take back the last unrelated form edit and leave the rule as written. The step is the
   * journeys' block as it stood before and after (the host's `blockCommand`), put back by Undo and
   * Redo; the journey's own Undo (in the Journeys mode) still takes the rule back there.
   */
  private withFormStep<T>(write: () => T): T {
    const before = this.host.model.configuration;
    const marks = new Map(
      [...this.host.entries.values()].map((entry) => [entry, entry.controller.undoMark()] as const)
    );
    const result = write();
    const after = this.host.model.configuration;
    if (after !== before && !sameData(after, before)) {
      // An entry the write made (a journey not opened before, built for it) had no mark: its
      // history began empty, so any step on it now is the write's.
      const written = [...this.host.entries.values()].find(
        (entry) => entry.built && entry.controller.undoMark() !== marks.get(entry)
      );
      const block = this.host.blockCommand(before, after);
      (this.host.options.form as { recordStep?(command: BuilderCommand): void }).recordStep?.(
        written ? this.logicStep(written, block) : block
      );
    }
    return result;
  }

  /**
   * The form's step for a Logic write on `entry`'s controller: Undo and Redo step that
   * controller's own entry for the write first, while it is still the entry on top of that
   * history, as the Step view's history does (`step-history.ts`), then put the block back. The
   * block then already reads as the journey's tree, so it writes nothing and the designer is not
   * built again: the journey's undo history (an edit made before the write, the write itself to
   * redo) survives the form's Undo. A journey edited since, or built again, is past reach: the
   * block alone is put back, as before.
   */
  private logicStep(entry: JourneyEntry, block: BuilderCommand): BuilderCommand {
    const controller = entry.controller;
    const mark = controller.undoMark();
    const reachable = (): boolean =>
      entry.built && this.host.entries.get(entry.id) === entry && entry.controller === controller;
    const step = (run: () => void): void => {
      this.steppingLogic = true;
      try {
        run();
      } finally {
        this.steppingLogic = false;
      }
    };
    let first = true;
    return {
      id: block.id,
      execute: () => {
        if (first) {
          first = false;
        } else if (reachable() && controller.redoMark() === mark) {
          step(() => controller.redo());
        }
        block.execute();
      },
      undo: () => {
        if (reachable() && controller.undoMark() === mark) {
          step(() => controller.undo());
        }
        block.undo();
      }
    };
  }

  /**
   * Whether the shell offers the Logic workspace (the `features` list, `hidden-workspaces`): the
   * map's New rule and a click on a rule's label ask for it, and a shell that refuses leaves
   * them dead, so the map does not offer them. A host that cannot say counts as offering it.
   */
  public available(): boolean {
    const host = this.host.context()?.host as { availableWorkspaces?: () => readonly string[] } | undefined;
    return typeof host?.availableWorkspaces !== "function" || host.availableWorkspaces().includes("logic");
  }

  /**
   * Asks for the Logic workspace to edit a rule: heard at once by a surface on the page, else held
   * a few seconds for the one the workspace is loading. The shell is asked for the workspace by the
   * event a panel uses; a shell that has no Logic (the feature off) leaves the request to expire.
   */
  private request(request: LogicOpenRequest): void {
    if (this.openListeners.size > 0) {
      this.pending = undefined;
      this.openListeners.notify(request);
    } else {
      this.pending = { request, at: Date.now() };
    }
    const root = this.host.context()?.root;
    if (typeof root?.dispatchEvent === "function") {
      root.dispatchEvent(
        new CustomEvent("builder-open-workspace", { bubbles: true, composed: true, detail: { workspace: "logic" } })
      );
    }
  }

  /** The map's click on a rule's label (or its stub): that Go to rule in the Logic editor. A route with no target yet is not a written rule, so only the selection happens. */
  public openRuleFromMap(nodeId: string): void {
    const selected = this.host.model.selected();
    const entry = selected ? this.host.entries.get(selected.id) : undefined;
    const placement = entry?.built ? entry.design?.view().check.placement.pages : undefined;
    for (const page of placement ?? []) {
      const routeIndex = page.routes.indexOf(nodeId);
      if (routeIndex >= 0 && selected) {
        this.request({ kind: "rule", ref: { journeyId: selected.id, pageId: page.pageId, routeIndex } });
        return;
      }
    }
  }

  /**
   * A step's Go to rules as its Logic tab lists them: each opens in the Logic editor as a
   * click on its label on the map does, and New rule makes one to the next step, as the map's
   * does. Without the Logic workspace they are listed with neither.
   */
  public stepWays(nodeId: string): BuilderModeWays | undefined {
    const selected = this.host.model.selected();
    const entry = this.host.builtEntry();
    const view = entry?.controller.editedNode(nodeId)?.type === JOURNEY_PAGE_TYPE ? entry.design?.view() : undefined;
    const rules = selected && view ? this.host.designer()?.stepRules(view, nodeId, selected.id) : undefined;
    if (!selected || !rules) {
      return undefined;
    }
    const logic = this.available();
    const journeyId = selected.id;
    const { pageId, next } = rules;
    return {
      note: rules.note,
      rows: rules.rows.map(({ title, reads, routeIndex }) => ({
        title,
        ...(reads !== undefined ? { reads } : {}),
        ...(logic && routeIndex !== undefined
          ? { open: () => this.request({ kind: "rule", ref: { journeyId, pageId, routeIndex } }) }
          : {})
      })),
      ...(logic && next !== undefined
        ? {
            newRule: {
              label: rules.newRule,
              run: () => this.request({ kind: "new", journeyId, pageId, to: next })
            }
          }
        : {})
    };
  }

  /** The map's New rule: a new Go to rule from the step to the next one, in the Logic editor, written when it is applied. */
  public newRuleFromMap(fromNodeId: string, toNodeId: string): void {
    const selected = this.host.model.selected();
    const entry = selected ? this.host.entries.get(selected.id) : undefined;
    const pages = entry?.built ? entry.design?.view().check.placement.pages : undefined;
    const from = pages?.find((page) => page.nodeId === fromNodeId);
    const to = pages?.find((page) => page.nodeId === toNodeId);
    if (selected && from && to) {
      this.request({ kind: "new", journeyId: selected.id, pageId: from.pageId, to: to.pageId });
    }
  }
}
