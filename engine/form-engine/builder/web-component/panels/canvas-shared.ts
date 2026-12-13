/**
 * What the canvas element and the modules that hold parts of its work (canvas-*.ts) share: kept
 * apart so a module never imports the element's own module for a value.
 */
import type { DatumBuilderCanvasElement } from "./canvas-element.js";

/**
 * The canvas as the modules that hold parts of its work (Try it, pan and zoom, drag and drop,
 * the selection's actions, the bar's parts) read and write it: its own state and the methods
 * those modules call, each typed as the class declares it. The class hands them itself under
 * this type, so a module reads, writes and calls the canvas's own members just as its methods
 * did. Only those modules take it: it is not part of the canvas's API.
 */
export interface CanvasInternals extends HTMLElement {
  activeZone: DatumBuilderCanvasElement["activeZone"];
  announce: DatumBuilderCanvasElement["announce"];
  appliedSheetWidth: DatumBuilderCanvasElement["appliedSheetWidth"];
  readonly canvasFeaturesValue: DatumBuilderCanvasElement["canvasFeaturesValue"];
  clearTriedAnswers: DatumBuilderCanvasElement["clearTriedAnswers"];
  readonly ctrl: DatumBuilderCanvasElement["ctrl"];
  readonly deleteActionValue: DatumBuilderCanvasElement["deleteActionValue"];
  deleteConfirmFor: DatumBuilderCanvasElement["deleteConfirmFor"];
  deleteRelabelled: DatumBuilderCanvasElement["deleteRelabelled"];
  dragPlaces: DatumBuilderCanvasElement["dragPlaces"];
  dragSourceNode: DatumBuilderCanvasElement["dragSourceNode"];
  dropTarget: DatumBuilderCanvasElement["dropTarget"];
  fitIfOverflowing: DatumBuilderCanvasElement["fitIfOverflowing"];
  fitObserved: DatumBuilderCanvasElement["fitObserved"];
  fitObserver: DatumBuilderCanvasElement["fitObserver"];
  givensLater: DatumBuilderCanvasElement["givensLater"];
  guarded: DatumBuilderCanvasElement["guarded"];
  marker: DatumBuilderCanvasElement["marker"];
  readonly measureFit: DatumBuilderCanvasElement["measureFit"];
  modeActionsLabel: DatumBuilderCanvasElement["modeActionsLabel"];
  modeActionsObserver: DatumBuilderCanvasElement["modeActionsObserver"];
  modeActionsValue: DatumBuilderCanvasElement["modeActionsValue"];
  mover: DatumBuilderCanvasElement["mover"];
  readonly openAddAfter: DatumBuilderCanvasElement["openAddAfter"];
  readonly onPanEnd: DatumBuilderCanvasElement["onPanEnd"];
  readonly onPanMove: DatumBuilderCanvasElement["onPanMove"];
  readonly onSheetDrag: DatumBuilderCanvasElement["onSheetDrag"];
  readonly onSheetDragEnd: DatumBuilderCanvasElement["onSheetDragEnd"];
  panDrag: DatumBuilderCanvasElement["panDrag"];
  panEndedAt: DatumBuilderCanvasElement["panEndedAt"];
  panX: DatumBuilderCanvasElement["panX"];
  panY: DatumBuilderCanvasElement["panY"];
  pendingEditOptions: DatumBuilderCanvasElement["pendingEditOptions"];
  readonly preview: DatumBuilderCanvasElement["preview"];
  previewing: DatumBuilderCanvasElement["previewing"];
  readonly previewingValue: DatumBuilderCanvasElement["previewingValue"];
  previewRoot: DatumBuilderCanvasElement["previewRoot"];
  recordingListener: DatumBuilderCanvasElement["recordingListener"];
  readonly rendererEl: DatumBuilderCanvasElement["rendererEl"];
  readonly root: DatumBuilderCanvasElement["root"];
  readonly serverChecksValue: DatumBuilderCanvasElement["serverChecksValue"];
  sessionWatch: DatumBuilderCanvasElement["sessionWatch"];
  sheetController: DatumBuilderCanvasElement["sheetController"];
  sheetDrag: DatumBuilderCanvasElement["sheetDrag"];
  showingGivens: DatumBuilderCanvasElement["showingGivens"];
  showingRoot: DatumBuilderCanvasElement["showingRoot"];
  showingValue: DatumBuilderCanvasElement["showingValue"];
  shownSurface: DatumBuilderCanvasElement["shownSurface"];
  readonly stepperAt: DatumBuilderCanvasElement["stepperAt"];
  syncCanvasChrome: DatumBuilderCanvasElement["syncCanvasChrome"];
  readonly syncCanvasTools: DatumBuilderCanvasElement["syncCanvasTools"];
  tryCss: DatumBuilderCanvasElement["tryCss"];
  tryDayUndo: DatumBuilderCanvasElement["tryDayUndo"];
  readonly tryFormValue: DatumBuilderCanvasElement["tryFormValue"];
  tryIt: DatumBuilderCanvasElement["tryIt"];
  tryLoadFailed: DatumBuilderCanvasElement["tryLoadFailed"];
  tryLoading: DatumBuilderCanvasElement["tryLoading"];
  tryMode: DatumBuilderCanvasElement["tryMode"];
  readonly tryPdfModeValue: DatumBuilderCanvasElement["tryPdfModeValue"];
  readonly tryPdfValue: DatumBuilderCanvasElement["tryPdfValue"];
  tryRefresh: DatumBuilderCanvasElement["tryRefresh"];
  tryRetried: DatumBuilderCanvasElement["tryRetried"];
  trySession: DatumBuilderCanvasElement["trySession"];
  readonly trySettingsControllerValue: DatumBuilderCanvasElement["trySettingsControllerValue"];
  readonly words: DatumBuilderCanvasElement["words"];
  wordsFor: DatumBuilderCanvasElement["wordsFor"];
  zoomChosen: DatumBuilderCanvasElement["zoomChosen"];
  zoomTo: DatumBuilderCanvasElement["zoomTo"];
  zoomValue: DatumBuilderCanvasElement["zoomValue"];
}

/**
 * Writes `text` as the whole of `element`'s content, only when it is not that already. Writing
 * `textContent` replaces the text node even with the same words, which marks the canvas's bar for
 * layout; the inspector reads its scroll offset in the same commit, so an unchanged readout would
 * force a layout of the whole builder there (about 10 ms at 200 fields).
 */
export function writeText(element: Element, text: string): void {
  if (element.textContent !== text || element.children.length > 0) {
    element.textContent = text;
  }
}
