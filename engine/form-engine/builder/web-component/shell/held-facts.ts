/**
 * The shell's facts for held work ({@link hold}): what a switch, a load or an answer held for
 * later was decided against, each read the same way wherever work is held.
 */
import { holds, type HeldFact } from "../../held.js";

// The helper itself, for the shell's modules: imported through this one module, an unminified
// bundle (the conformance CLI's) starts it once here rather than once per shell module.
export { hold, holds, newest, whileHeld } from "../../held.js";
import type { BuilderMode } from "../builder-modes.js";
import type { BuilderWorkspace } from "./workspace-ids.js";
import type { ShellInternals } from "./shell-internals.js";

/** The shell's markup, on the page: a reconnect builds it again (`domGeneration`) and a disconnect takes it off. */
export function shellDom(shell: ShellInternals): HeldFact {
  return () => shell.isConnected && shell.domGeneration;
}

/** The mode switch in turn: every switch, move to a document and return to the form takes the next (`modeToken`). */
export function modeTurn(shell: ShellInternals): HeldFact {
  return () => shell.modeToken;
}

/** Whether `mode` is still the one registered under its id: the host may remove (and dispose) it. */
export function registered(shell: ShellInternals, mode: BuilderMode): HeldFact {
  return holds(() => shell.modeMap.get(mode.id) === mode);
}

/** Whether `mode` is the one on the page. */
export function onPage(shell: ShellInternals, mode: BuilderMode): HeldFact {
  return holds(() => shell.activeMode === mode);
}

/** Whether `workspace` is offered: the host may take it away (`features`, `hidden-workspaces`, a mode removed). */
export function offered(shell: ShellInternals, workspace: BuilderWorkspace): HeldFact {
  return holds(() => shell.availableWorkspaces().includes(workspace));
}

/** The form the controller has loaded (`testsGeneration`, moved by every load). */
export function testsTurn(shell: ShellInternals): HeldFact {
  return () => shell.testsGeneration;
}
