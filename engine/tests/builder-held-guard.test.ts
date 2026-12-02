import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Work the builder decides now and runs later is held through builder/held.ts: a ticket names the
 * facts it was decided against and is asked before the work runs. These scans keep a new held
 * path from being written without it.
 *
 * - No hand-rolled run counter anywhere in the builder: a token, generation, request or run
 *   counter captured before a wait and compared after it is `hold(() => counter)` and `ticket()`.
 * - In the shell (web-component/shell/ and the element), the hub where switches, loads and
 *   document actions are held behind the unsaved-edits prompt, every such hold (`requestLeave`,
 *   `requestPanelLeave`, `holdInspected`) and every wait (`await`, `.then(`) asks a ticket close
 *   by, or is listed below with the reason it needs none.
 *
 * The shell's list is short enough to read; the rest of the builder (the designers, the panels)
 * has hundreds of waits whose continuations touch only their own element, so a per-wait list
 * there would be noise. It is held to the first rule alone.
 */

const builder = join(import.meta.dirname, "..", "form-engine", "builder");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return sources(path);
    }
    return name.endsWith(".ts") && !name.endsWith(".d.ts") ? [path] : [];
  });
}

/** A line that is a comment (doc comment, line comment): its words are not code. */
const commentLine = (line: string): boolean => /^\s*(\/\/|\/\*|\*)/.test(line);

describe("held work in the builder", () => {
  it("compares no hand-rolled run counter after a wait: it holds a ticket on it", () => {
    // The capture is what gives a hand-rolled counter away: `const mine = token;`,
    // `const generation = shell.domGeneration;`, `const run = (refreshRun += 1);`.
    const counter = /\bconst \w+ = (?:\w+\.)*(?:token|generation|\w*(?:Token|Generation|Request|Turn))\s*;|= \+\+[\w.]+|= \([\w.]+ \+= 1\)/;
    const found: string[] = [];
    for (const file of sources(builder)) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (!commentLine(line) && counter.test(line)) {
            found.push(`${relative(builder, file)}:${index + 1}: ${line.trim()}`);
          }
        });
    }
    expect(found, "hold the counter with `const ticket = hold(() => counter)` and ask `ticket()` after the wait (builder/held.ts)").toEqual([]);
  });

  /**
   * The shell's held paths that need no ticket, by file and the line as written, each with the
   * reason. A new one asks a ticket (`whileHeld(hold(...), run)`, `if (!ticket()) return;`), or
   * is added here with its reason.
   */
  const NEEDS_NO_TICKET: Record<string, string> = {
    "shell/file-actions.ts: shell.activeController.requestLeave(() => {":
      "Save, New, Open's confirmation and Download read the host's file actions and the form live when the prompt lets them run; nothing is decided before it.",
    "shell/file-actions.ts: return result.then(":
      "The host's own save settling: the Saving… latch and the languages baseline it puts back belong to this save, whatever happened since.",
    "shell/file-actions.ts: text = await readFileText(file, shell.words.text(\"shell.file.unreadable\"));":
      "Open reads the file the author chose; the host's check, the prompt and the confirmation naming the file decide against the page as it stands after.",
    "shell/file-actions.ts: apply = await open({ name, text });":
      "As the read above: what the host hands back replaces whatever form is on the page, only after the confirmation naming the file.",
    "shell/inspection.ts: holdInspected(shell,":
      "holdInspected is the shell's own slot over the inspected component's prompt: a newer move replaces one waiting, and the controller's events settle it.",
    "shell/inspection.ts: holdInspected(shell, () => action.run());": "As above: the inspector's own action through the slot.",
    "shell/inspection.ts: canvas.selectionGuard = mode.inspection ? (run) => holdInspected(shell, run) : undefined;": "As above: the canvas's selection through the slot.",
    "shell/modes-and-documents.ts: return shell.activeMode.controller.requestLeave(() => {":
      "The switch runs through activateMode or moveToDocument, which check the mode is still registered and offered when they run.",
    "shell/modes-and-documents.ts: return mode.controller.requestLeave(() => {": "As above: moveToDocument checks the mode when it runs.",
    "shell/modes-and-documents.ts: shell.activeMode.controller.requestLeave(() => {": "As above: activateMode checks the mode when it runs.",
    "shell/modes-and-documents.ts: void activateMode(shell, mode).then(() => {": "Adds only once the switch has landed: it reads the mode on the page then.",
    "shell/modes-and-documents.ts: await documents.add(anchor, kind, { fromOverview: true, onEnd: end });":
      "The add flow's end, which holds its activation against the mode still registered (`still`).",
    "shell/modes-and-documents.ts: holdForInspector: (run) => (shell.activeMode === mode ? holdInspected(shell, run) : (run(), true))": "A mode's own move, through holdInspected's slot.",
    "shell/phone-tier.ts: shell.activeMode.controller.requestLeave(() => foldInspector(shell, true));": "Folds a phone's inspector: reads the layout live; nothing is decided before.",
    "shell/strip-panel-state.ts: controller.requestPanelLeave(() => setPanel(shell, panel));": "setPanel opens only a panel the features and hidden-panels offer when it runs.",
    "shell/tests-wiring.ts: await ensureLazyPanel(shell, \"tests\");": "Calls the panel only while the Tests panel is still the one open after the load, read live (the switch may itself be held).",
    "shell/tests-wiring.ts: loadTestsPanel().then(": "feedTestsPins: `settle` asks the ticket of the newest request (`newest`) before it lands.",
    "shell/try-it-wiring.ts: shell.activeMode.controller.requestLeave(() => {":
      "Turns Try it on for the canvas on the page; a newer switch of workspace or mode replaces the held run in the controller's slot.",
    "shell/try-it-wiring.ts: return shell.activeMode.controller.requestLeave(() => {": "As above, from the host's setTrying."
  };

  it("holds every wait and every prompt-held run in the shell through a ticket, or says why not", () => {
    const shellFiles = [...sources(join(builder, "web-component", "shell")), join(builder, "web-component", "default-builder-element.ts")];
    const site = /requestLeave\(|requestPanelLeave\(|holdInspected\(|\bawait |\.then\(/;
    const held = /whileHeld\(|ticket\(\)|\bhold\(/;
    const unlisted: string[] = [];
    const listed = new Set<string>();
    for (const file of shellFiles) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (commentLine(line) || !site.test(line) || /function holdInspected\(/.test(line)) {
          return;
        }
        // The ticket is asked within a few lines of the hold or the wait.
        if (held.test(lines.slice(Math.max(0, index - 4), index + 7).join("\n"))) {
          return;
        }
        const key = `${relative(join(builder, "web-component"), file)}: ${line.trim()}`;
        if (NEEDS_NO_TICKET[key] === undefined) {
          unlisted.push(`${key} (line ${index + 1})`);
        } else {
          listed.add(key);
        }
      });
    }
    expect(unlisted, "hold the work with a ticket (builder/held.ts), or list it in NEEDS_NO_TICKET with the reason it needs none").toEqual([]);
    // An entry whose line is gone is dropped from the list, so the list says only what is true.
    expect(Object.keys(NEEDS_NO_TICKET).filter((key) => !listed.has(key))).toEqual([]);
  });
});
