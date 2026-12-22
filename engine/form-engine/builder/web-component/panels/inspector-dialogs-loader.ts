/**
 * The inspector's dialogs (the options and messages editor, with its discard question, and the
 * larger text editor) are a lazy chunk, inspector-dialogs.ts, loaded the first time Edit options…,
 * Edit messages… or Open larger is pressed, or the canvas's "No options yet" asks for the options
 * editor. A rejected load is forgotten, as the Move to… chunk's is, so the next press asks again.
 *
 * Until the chunk is in, no dialog can be up: every dialog's state is set by the chunk's own code.
 * So a paint and a listener read the module through {@link loadedDialogs}, which never fetches it,
 * and find nothing to do while it is `undefined`.
 */
import { loadChunk, loadedChunk } from "../../retrying-import.js";
import { formLoad, hold, holds, newest } from "../../held.js";
import { builderModalUp } from "../shared/modal-place.js";
import { isRendered } from "../shared/rendered.js";
import type { InspectorInternals } from "./inspector-shared.js";

export type InspectorDialogsModule = typeof import("./inspector-dialogs.js");

const dialogsChunk = { fetch: () => import("./inspector-dialogs.js") };

/** The dialogs' module once a load of it has finished, `undefined` before. */
export function loadedDialogs(): InspectorDialogsModule | undefined {
  return loadedChunk(dialogsChunk);
}

/**
 * The slot of {@link newest} a press to open a dialog takes, one for the whole page rather than
 * one per panel: the inspector and the Form panel are both on screen, and only the latest press
 * on either opens.
 */
const OPENING = "inspector-dialog";

/** The panels that have opened a dialog: one with a dialog up blocks an open on any other. */
const openers = new Set<InspectorInternals>();

/** Whether `panel` has a dialog up. */
const dialogUp = (panel: InspectorInternals): boolean =>
  panel.optionsEditor !== undefined || panel.textEditor !== undefined;

/**
 * Whether `panel` can show a dialog: it is drawn, and not folded to its stub (the Form panel never
 * folds). One that cannot would hold a dialog nobody sees.
 */
const canShowDialog = (panel: InspectorInternals): boolean =>
  isRendered(panel) && !(panel.collapsed && panel.subjectValue !== "root");

/**
 * Whether any panel on the page has a dialog up. A dialog is modal, so on screen the rest of the
 * page is inert while one is; this keeps the same rule for an open that waited for the chunk, or
 * one asked for in code. Panels whose dialog has closed, or that left the page, are forgotten; one
 * that is not drawn shows nothing, so it does not count.
 */
function anyDialogUp(): boolean {
  let up = false;
  for (const panel of openers) {
    if (!panel.isConnected || !dialogUp(panel)) {
      openers.delete(panel);
    } else if (canShowDialog(panel)) {
      up = true;
    }
  }
  return up;
}

/**
 * Opens through `open` unless a dialog is already up, the panel cannot show one, or any builder
 * modal is up (the unsaved-changes prompt, a delete question, the palette): whether `panel` now
 * has a dialog.
 */
function openOnce(
  panel: InspectorInternals,
  open: (dialogs: InspectorDialogsModule) => void,
  dialogs: InspectorDialogsModule
): boolean {
  if (dialogUp(panel) || !canShowDialog(panel) || builderModalUp() || anyDialogUp()) {
    return false;
  }
  open(dialogs);
  if (!dialogUp(panel)) {
    return false;
  }
  openers.add(panel);
  return true;
}

/**
 * Opens a dialog through `open` once the chunk is in: at once when it already is. A press while it
 * loads is held: the latest press on any panel is the one that opens, once, and only while its
 * panel can show it and inspects the component it was pressed on, in the same form, with no
 * dialog up on any panel. A load that fails is told to the host as a `datum-error`
 * (`file.unavailable`), as the command palette's is; the panel stays as it was, and the next press
 * asks again. Resolves to whether a dialog opened.
 */
export function openDialog(
  panel: InspectorInternals,
  open: (dialogs: InspectorDialogsModule) => void
): Promise<boolean> {
  // A request in the slot even when the chunk is in: it drops a press still waiting for it.
  const latest = hold(
    newest(dialogsChunk, OPENING),
    holds(() => panel.isConnected)
  );
  const loaded = loadedDialogs();
  if (loaded) {
    return Promise.resolve(openOnce(panel, open, loaded));
  }
  const same = hold(
    formLoad(() => panel.ctrl),
    () => panel.subjectId()
  );
  return loadChunk(dialogsChunk).then(
    (dialogs) => latest() && same() && openOnce(panel, open, dialogs),
    (cause: unknown) => {
      if (latest()) {
        panel.dispatchEvent(
          new CustomEvent("datum-error", {
            bubbles: true,
            composed: true,
            detail: { code: "file.unavailable", message: panel.words.text("shell.load.failed.dialog"), cause }
          })
        );
      }
      return false;
    }
  );
}
