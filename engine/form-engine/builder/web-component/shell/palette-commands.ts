/**
 * The command palette as the shell opens it, and the commands it lists: the workspaces, the
 * panels, the documents, the file actions and what the shell itself does, with those a host
 * registered. Functions over the builder element.
 */
import type { BuilderWords, BuilderTextKey } from "../../logic/builder-texts.js";
import type { BuilderController } from "../../controller/builder-controller.js";
import type { BuilderMode } from "../builder-modes.js";
import type { DatumBuilderCanvasElement } from "../builder-panels.js";
import type { BuilderFeature } from "../builder-features.js";
import { loadCommandPalette } from "../../palette/palette-loader.js";
import type { DatumBuilderPaletteElement } from "../../palette/command-palette.js";
import type { BuilderCommand, BuilderCommandSource } from "../../palette/palette-filter.js";
import type { DatumBuilderPanel } from "./element-types.js";
import type { BuilderWorkspace } from "./workspace-ids.js";
import { SHELL_PANELS, panelLabel, panelTitle } from "./strip-panels.js";

/** What the command palette's commands read and run on the builder element. */
export interface PaletteCommandsHost extends HTMLElement {
  readonly rootNode: ShadowRoot;
  canvasEl: DatumBuilderCanvasElement;
  domGeneration: number;
  readonly modeMap: Map<string, BuilderMode>;
  activeMode: BuilderMode;
  readonly hiddenModes: Set<string>;
  autoPalette: boolean;
  workspaceValue: BuilderWorkspace;
  readonly words: BuilderWords;
  paletteEl: DatumBuilderPaletteElement | undefined;
  recentCommands: string[];
  readonly commandSources: Set<BuilderCommandSource>;
  phone: boolean;
  selectDocument(modeId: string, documentId: string): boolean;
  addDocument(mode: BuilderMode, kind?: string): void;
  workspaceLabel(id: BuilderWorkspace): string;
  modeLabel(mode: BuilderMode): string;
  reportFailure(message: string, cause: unknown): void;
  availableWorkspaces(): BuilderWorkspace[];
  modeExcluded(modeId: string): boolean;
  featureEnabled(feature: BuilderFeature): boolean;
  textKey(key: BuilderTextKey): BuilderTextKey;
  setWorkspace(id: BuilderWorkspace): boolean;
  paletteCommands(): BuilderCommand[];
  canvasTryable(): boolean;
  applyPanelTexts(): void;
  fullWindow: boolean;
  historyStep(direction: "undo" | "redo", controller?: BuilderController, options?: { own?: boolean }): void;
  canHistoryStep(direction: "undo" | "redo"): boolean;
  setPanel(requested: DatumBuilderPanel | undefined): void;
  toggleTryIt(): void;
  paintThemeVars(el: HTMLElement): void;
}

export async function openPalette(shell: PaletteCommandsHost): Promise<void> {
  // Without the `palette` feature there is no palette: a no-op, resolving with
  // nothing, and the palette's chunk is never fetched.
  if (!shell.featureEnabled("palette")) {
    return;
  }
  const opener = (shell.rootNode.activeElement as HTMLElement | null) ?? (document.activeElement as HTMLElement | null);
  const generation = shell.domGeneration;
  if (!shell.paletteEl) {
    let module: Awaited<ReturnType<typeof loadCommandPalette>>;
    try {
      module = await loadCommandPalette();
    } catch (cause) {
      if (generation !== shell.domGeneration) {
        return;
      }
      // Ctrl+K calls this with `void`: say it here, the next Ctrl+K retries.
      shell.reportFailure(shell.words.text("shell.palette.failed"), cause);
      return;
    }
    // A reconnect while the chunk loaded: this call belongs to markup that is gone. The person
    // asks again (Ctrl+K), and the palette then lands in the live root.
    if (generation !== shell.domGeneration) {
      return;
    }
    if (!shell.paletteEl) {
      shell.paletteEl = document.createElement(module.DATUM_BUILDER_PALETTE_TAG) as DatumBuilderPaletteElement;
      shell.paintThemeVars(shell.paletteEl);
      shell.paletteEl.toggleAttribute("data-phone", shell.phone);
      shell.rootNode.append(shell.paletteEl);
      shell.applyPanelTexts();
    }
  }
  if (shell.paletteEl.isOpen) {
    return;
  }
  shell.paletteEl.open({
    commands: shell.paletteCommands(),
    recent: shell.recentCommands,
    onRun: (id) => {
      shell.recentCommands = [id, ...shell.recentCommands.filter((entry) => entry !== id)].slice(0, 5);
    },
    onClose: () => {
      if (opener?.isConnected) {
        opener.focus();
      }
    }
  });
}

/**
 * Every command the palette offers now, derived from what the builder has rather than kept by
 * hand: the workspaces, the types the active tree can add, its components, the edits on the
 * selection, the documents, the panels and views, then the host's.
 */
export function paletteCommands(shell: PaletteCommandsHost): BuilderCommand[] {
  const commands: BuilderCommand[] = [];
  const controller = shell.activeMode.controller;
  const hasSelection = (): boolean => {
    const id = shell.activeMode.controller.selectedComponentId();
    return id !== undefined && id !== shell.activeMode.controller.rootId();
  };
  for (const id of shell.availableWorkspaces()) {
    commands.push({
      id: `workspace:${id}`,
      label: shell.words.text("shell.command.workspace", { workspace: shell.workspaceLabel(id) }),
      group: "workspaces",
      keywords: [shell.workspaceLabel(id)],
      enabled: () => shell.workspaceValue !== id,
      run: () => {
        shell.setWorkspace(id);
      }
    });
  }
  for (const entry of controller.offeredTypes()) {
    commands.push({
      id: `add:${entry.type}`,
      label: shell.words.text("shell.command.add", { type: entry.label }),
      group: "add",
      keywords: [entry.type],
      run: () => {
        const current = shell.activeMode.controller;
        const at = current.selectedComponentId();
        current.requestAddAfter(entry.type, at !== undefined && at !== current.rootId() ? at : undefined);
      }
    });
  }
  const walk = (view: ReturnType<BuilderController["treeView"]>): void => {
    for (const slot of view.slots) {
      for (const child of slot.children) {
        commands.push({
          id: `go:${child.id}`,
          label: shell.words.text("shell.command.go", { name: child.label || child.id }),
          group: "go to",
          keywords: [child.id, child.type],
          run: () => {
            shell.activeMode.controller.requestSelect(child.id);
          }
        });
        walk(child);
      }
    }
  };
  walk(controller.treeView());
  commands.push(
    { id: "edit:undo", label: shell.words.text("shell.bar.undo"), group: "edit", shortcut: "Ctrl+Z", enabled: () => shell.canHistoryStep("undo"), run: () => shell.historyStep("undo") },
    { id: "edit:redo", label: shell.words.text("shell.bar.redo"), group: "edit", shortcut: "Ctrl+Shift+Z", enabled: () => shell.canHistoryStep("redo"), run: () => shell.historyStep("redo") },
    { id: "edit:duplicate", label: shell.words.text("shell.command.duplicate"), group: "edit", enabled: hasSelection, run: () => shell.canvasEl.runAction("duplicate") },
    { id: "edit:move", label: shell.words.text("canvas.action.move"), group: "edit", shortcut: "M", enabled: hasSelection, run: () => shell.canvasEl.runAction("move") },
    { id: "edit:up", label: shell.words.text("shell.command.up"), group: "edit", shortcut: "Alt+↑", enabled: hasSelection, run: () => shell.canvasEl.runAction("up") },
    { id: "edit:down", label: shell.words.text("shell.command.down"), group: "edit", shortcut: "Alt+↓", enabled: hasSelection, run: () => shell.canvasEl.runAction("down") },
    ...(shell.featureEnabled("logic")
      ? [{ id: "edit:logic", label: shell.words.text("shell.command.logic"), group: "edit" as const, enabled: hasSelection, run: () => shell.canvasEl.runAction("logic") }]
      : []),
    { id: "edit:delete", label: shell.words.text("shell.command.delete"), group: "edit", shortcut: "Delete", enabled: hasSelection, run: () => shell.canvasEl.runAction("delete") }
  );
  for (const mode of shell.modeMap.values()) {
    const documents = mode.documents;
    // A hidden mode's documents and an excluded workspace's are not offered, as the bar leaves them out.
    if (!documents || shell.hiddenModes.has(mode.id) || shell.modeExcluded(mode.id)) {
      continue;
    }
    for (const document of documents.list()) {
      commands.push({
        id: `document:${mode.id}:${document.id}`,
        label: shell.words.text("shell.command.open", { name: document.label }),
        group: "documents",
        keywords: [shell.modeLabel(mode), document.id],
        run: () => {
          shell.selectDocument(mode.id, document.id);
        }
      });
    }
    if (documents.add) {
      const kinds = documents.addKinds ?? [{ id: "", noun: shell.modeLabel(mode).toLowerCase() }];
      for (const kind of kinds) {
        commands.push({
          id: `document:add:${mode.id}:${kind.id}`,
          label: shell.words.text("shell.command.new", { noun: kind.noun }),
          group: "documents",
          keywords: [shell.modeLabel(mode)],
          run: () => {
            shell.addDocument(mode, kind.id || undefined);
          }
        });
      }
    }
  }
  for (const panel of SHELL_PANELS) {
    if (!panel.workspaces.includes(shell.workspaceValue)) {
      continue;
    }
    const item = shell.rootNode.querySelector<HTMLElement>(`[data-strip] [data-panel="${panel.id}"]`);
    if (!item || item.hidden) {
      continue;
    }
    commands.push({
      id: `view:${panel.id}`,
      label: shell.words.text("shell.command.showPanel", { panel: panelLabel(panel, shell.words) }),
      group: "view",
      keywords: [panelTitle(panel, shell.words)],
      run: () => {
        shell.autoPalette = false;
        shell.setPanel(panel.id);
      }
    });
  }
  commands.push({
    id: "view:full-window",
    label: shell.words.text(shell.fullWindow ? "shell.bar.leaveFullWindow" : "shell.bar.fullWindow"),
    group: "view",
    keywords: ["maximize", "fullscreen", "expand"],
    enabled: () => shell.fullWindow || !shell.hasAttribute("no-full-window"),
    run: () => {
      shell.fullWindow = !shell.fullWindow;
    }
  });
  commands.push({
    id: "view:show-hidden",
    label: shell.words.text(controller.showHiddenComponents() ? "shell.command.stopHidden" : "shell.command.showHidden"),
    group: "view",
    run: () => {
      const current = shell.activeMode.controller;
      current.setShowHiddenComponents(!current.showHiddenComponents());
    }
  });
  // Try it on every canvas that has it, through the unsaved-edits guard as the bar's button.
  if (shell.canvasTryable()) {
    commands.push({
      id: "view:try-it",
      label: shell.words.text(shell.canvasEl.previewing ? "shell.command.backToEditing" : shell.textKey("shell.command.tryIt")),
      group: "view",
      run: () => shell.toggleTryIt()
    });
  }
  if (shell.workspaceValue === "form") {
    for (const [width, name] of [[1280, "desktop"], [768, "tablet"], [390, "phone"]] as const) {
      commands.push({ id: `view:width-${name}`, label: shell.words.text(`shell.command.width.${name}`), group: "view", keywords: [String(width)], run: () => shell.activeMode.controller.setPreviewWidth(width) });
    }
  }
  for (const source of shell.commandSources) {
    try {
      commands.push(...source.commands().map((command) => ({ ...command, group: "host" as const })));
    } catch (error) {
      console.warn("datum-builder: a host's command source failed; its commands are left out.", error);
    }
  }
  return commands;
}
