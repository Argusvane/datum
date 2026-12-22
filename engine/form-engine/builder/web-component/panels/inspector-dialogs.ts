/**
 * The inspector's dialogs as one lazy chunk: the options and messages editor with its discard
 * question (inspector-options-dialog.ts), the larger text editor (inspector-text-dialog.ts), their
 * markup (shared/dialog-markup.ts), rules (shared/options-editor-styles.ts) and English
 * (inspector-dialogs-texts-en.ts). The inspector loads it the first time Edit options…, Edit
 * messages… or Open larger is pressed (inspector-dialogs-loader.ts) and reaches it only through
 * that loader, never by a static import, so none of it is in the builder's first load.
 */
export {
  addOptionRow,
  beginOptionsDrag,
  captureOptionsFrame,
  escapeActiveDialog,
  handleOptionsClick,
  handleOptionsInput,
  importOptions,
  openOptionsEditor,
  optionsDiscardHtml,
  pasteOptionList,
  startMessagesEditor,
  startOptionsEditor
} from "./inspector-options-dialog.js";
export { handleTextEditorInput, startTextEditor } from "./inspector-text-dialog.js";
export { optionsEditorHtml, textEditorHtml } from "../shared/dialog-markup.js";
export { OPTIONS_EDITOR_STYLES } from "../shared/options-editor-styles.js";
