/**
 * The test editor's loader: its CodeMirror chunk is fetched the first time the Tests panel opens
 * a scenario for editing, once per page, and never as part of the panel's own chunk. The panel
 * mounts the plain textarea (`tests-textarea.ts`) first and swaps the editor in when the chunk
 * lands, keeping the text and the caret's line. On failure it keeps the textarea and shows no
 * note. A failed load is forgotten, so opening the next test tries it again.
 */
import { loadChunk } from "../retrying-import.js";

export type TestsEditorModule = typeof import("./tests-editor.js");

const chunk = { fetch: () => import("./tests-editor.js") };

/** The editor's module, loaded once; a rejected load is forgotten so the next call tries again. */
export function loadTestsEditor(): Promise<TestsEditorModule> {
  return loadChunk(chunk);
}
