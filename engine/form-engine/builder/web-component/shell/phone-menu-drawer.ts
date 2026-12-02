/**
 * The phone's menu drawer: opening and closing it, the sections it lists for the page as it
 * stands (drawn by phone-menu.ts) and what each row runs. Functions over the builder element.
 */
import type { BuilderWords, BuilderTextKey } from "../../logic/builder-texts.js";
import { PRIMARY_BUILDER_MODE, type BuilderDocument, type BuilderMode } from "../builder-modes.js";
import type { DatumBuilderCanvasElement } from "../builder-panels.js";
import type { BuilderScheme } from "../panel-memory.js";
import { PHONE_MENU_ICONS, phoneMenuSectionsHtml, type PhoneMenuRow, type PhoneMenuSection } from "../phone-menu.js";
import type { BuilderFeature } from "../builder-features.js";
import type { DatumBuilderPanel, BuilderFileActionDetail } from "./element-types.js";
import { type BuilderWorkspace, DESIGNER_WORKSPACES, isDesignerWorkspace, isWorkspace } from "./workspace-ids.js";
import { isApplePlatform } from "./glyphs-and-keys.js";
import { documentNoun } from "./document-words.js";
import { STRIP_PANEL_IDS } from "./strip-panels.js";

/** What the phone's menu drawer reads and runs on the builder element. */
export interface PhoneMenuDrawerHost extends HTMLElement {
  readonly rootNode: ShadowRoot;
  canvasEl: DatumBuilderCanvasElement;
  readonly modeMap: Map<string, BuilderMode>;
  activeMode: BuilderMode;
  workspaceValue: BuilderWorkspace;
  readonly words: BuilderWords;
  phone: boolean;
  menuOpen: boolean;
  saveStateValue: "saved" | "unsaved" | undefined;
  selectDocument(modeId: string, documentId: string): boolean;
  workspaceLabel(id: BuilderWorkspace): string;
  availableWorkspaces(): BuilderWorkspace[];
  featureEnabled(feature: BuilderFeature): boolean;
  textKey(key: BuilderTextKey): BuilderTextKey;
  setWorkspace(id: BuilderWorkspace): boolean;
  openPalette(): Promise<void>;
  backToOverview(): void;
  canvasTryable(): boolean;
  fullWindow: boolean;
  scheme: BuilderScheme;
  schemeToggleOffered(): boolean;
  toggleScheme(): void;
  suppliedFileActions(): Record<BuilderFileActionDetail["action"], boolean>;
  fileSave(): void;
  fileNew(opener: HTMLElement): void;
  fileOpen(): void;
  fileDownload(): void;
  switchPanel(panel: DatumBuilderPanel | undefined): void;
  syncMenuHostSection(): void;
  workspaceCount(id: BuilderWorkspace): number;
  syncPhone(): void;
  toggleTryIt(): void;
  closeMore(): void;
  closeMenu(): void;
  renderMenu(): void;
  runPhoneDocumentAction(action: string): void;
  coarsePointer: boolean;
  documentTabs(): Array<{ mode: BuilderMode; document?: BuilderDocument }>;
  modeTabLabel(mode: BuilderMode): string;
  isTabSelected(tab: { mode: BuilderMode; document?: BuilderDocument }): boolean;
  removeNoteHtml(mode: BuilderMode, document: BuilderDocument, deleteAttribute: string, keepAttribute: string): string;
}

export function openMenu(shell: PhoneMenuDrawerHost): void {
  const drawer = shell.rootNode.querySelector<HTMLElement>("[data-menu-drawer]");
  if (!drawer || !shell.phone) {
    return;
  }
  shell.closeMore();
  shell.renderMenu();
  drawer.hidden = false;
  shell.menuOpen = true;
  shell.syncPhone();
}

export function closeMenu(shell: PhoneMenuDrawerHost): void {
  if (!shell.menuOpen) {
    return;
  }
  shell.menuOpen = false;
  shell.rootNode.querySelector<HTMLElement>("[data-menu-drawer]")?.toggleAttribute("hidden", true);
  shell.syncPhone();
}

/** Draws the drawer's head and sections from the shell as it stands. */
export function renderMenu(shell: PhoneMenuDrawerHost): void {
  const title = shell.rootNode.querySelector<HTMLElement>("[data-menu-title]");
  const state = shell.rootNode.querySelector<HTMLElement>("[data-menu-state]");
  const sections = shell.rootNode.querySelector<HTMLElement>("[data-menu-sections]");
  if (!title || !state || !sections) {
    return;
  }
  title.textContent = shell.modeTabLabel(shell.modeMap.get(PRIMARY_BUILDER_MODE)!);
  const saved = shell.saveStateValue === "unsaved" ? shell.words.text("shell.menu.unsaved") : shell.saveStateValue === "saved" ? shell.words.text("shell.menu.saved") : "";
  state.textContent = saved;
  state.hidden = saved === "";
  sections.innerHTML = phoneMenuSectionsHtml(phoneMenuSections(shell), shell.words);
  shell.syncMenuHostSection();
}

/** What the drawer lists (spec 3.6): workspaces, the designer's documents, the canvas, files, tools. */
export function phoneMenuSections(shell: PhoneMenuDrawerHost): PhoneMenuSection[] {
  const workspace = shell.workspaceValue;
  const controller = shell.activeMode.controller;
  const sections: PhoneMenuSection[] = [
    {
      id: "workspaces",
      heading: shell.words.text("shell.menu.workspaces"),
      rows: shell.availableWorkspaces().map((id) => ({
        go: `workspace:${id}`,
        label: shell.workspaceLabel(id),
        icon: PHONE_MENU_ICONS[id],
        current: id === workspace,
        count: shell.workspaceCount(id)
      }))
    }
  ];
  // A designer workspace lists its documents, and the one on the page its options (the overview stays one tap away).
  if (isDesignerWorkspace(workspace)) {
    const mode = shell.modeMap.get(DESIGNER_WORKSPACES[workspace]);
    const documents = mode?.documents;
    const open = mode && shell.activeMode === mode ? documents?.selectedId() : undefined;
    const noun = mode ? documentNoun(mode, undefined, shell.words) : shell.words.text("shell.doc.noun");
    const rows: PhoneMenuRow[] = (documents?.list() ?? []).map((document) => ({
      go: "document",
      label: document.label,
      icon: PHONE_MENU_ICONS.document,
      current: document.id === open,
      chip: document.isDefault === true ? shell.words.text("shell.doc.default") : document.badge,
      attributes: { "data-menu-mode": mode!.id, "data-menu-document": document.id }
    }));
    if (shell.activeMode !== shell.modeMap.get(PRIMARY_BUILDER_MODE)) {
      rows.push({ go: "overview", label: shell.words.text(workspace === "pdf" ? "shell.menu.allLayouts" : "shell.menu.allJourneys"), icon: PHONE_MENU_ICONS.overview });
    }
    sections.push({ id: "documents", heading: shell.words.text(workspace === "pdf" ? "shell.menu.layouts" : "shell.menu.journeys"), rows });
    const active = shell.documentTabs().find((tab) => shell.isTabSelected(tab));
    if (mode && shell.activeMode === mode && active?.document && documents) {
      const list = documents.list();
      const place = list.findIndex((document) => document.id === active.document!.id);
      const actions: PhoneMenuRow[] = [];
      if (documents.rename) actions.push({ go: "docaction:rename", label: shell.words.text("shell.doc.rename"), icon: PHONE_MENU_ICONS.rename });
      if (documents.duplicate) actions.push({ go: "docaction:duplicate", label: shell.words.text("shell.doc.duplicate"), icon: PHONE_MENU_ICONS.duplicate });
      if (documents.move) {
        actions.push({ go: "docaction:move-up", label: shell.words.text("shell.doc.moveUp"), icon: PHONE_MENU_ICONS.up, disabled: place <= 0 });
        actions.push({ go: "docaction:move-down", label: shell.words.text("shell.doc.moveDown"), icon: PHONE_MENU_ICONS.down, disabled: place < 0 || place >= list.length - 1 });
      }
      if (documents.setDefault) actions.push({ go: "docaction:default", label: shell.words.text("shell.doc.setDefault"), icon: PHONE_MENU_ICONS.star, disabled: active.document.isDefault === true });
      if (documents.remove) actions.push({ go: "docaction:remove", label: shell.words.text("shell.doc.delete"), icon: PHONE_MENU_ICONS.delete, danger: true });
      sections.push({ id: "document", heading: shell.words.text("shell.menu.thisDocument", { noun }), rows: actions });
    }
  }
  const canvasRows: PhoneMenuRow[] = [];
  const formCanvas = workspace === "form" && shell.activeMode.id === PRIMARY_BUILDER_MODE;
  const designer = shell.activeMode.id !== PRIMARY_BUILDER_MODE;
  // A designer's document is tried too; its zoom rows follow.
  if (shell.canvasTryable()) {
    const trying = shell.canvasEl.previewing;
    canvasRows.push({ go: "try", label: shell.words.text(trying ? "shell.menu.backToEditing" : shell.textKey("shell.menu.tryIt")), icon: PHONE_MENU_ICONS.try });
    if (trying && shell.featureEnabled("try-it")) {
      canvasRows.push({ go: "panel:settings", label: shell.words.text("shell.menu.trySettings"), icon: PHONE_MENU_ICONS.settings });
    }
  }
  if (formCanvas || designer) {
    canvasRows.push({ go: "show-hidden", label: shell.words.text("shell.menu.showHidden"), icon: PHONE_MENU_ICONS.hidden, checked: controller.showHiddenComponents() });
  }
  if (designer && controller.sheetWidth() !== undefined) {
    canvasRows.push({ go: "zoom:in", label: shell.words.text("shell.menu.zoomIn"), icon: PHONE_MENU_ICONS.zoomIn });
    canvasRows.push({ go: "zoom:out", label: shell.words.text("shell.menu.zoomOut"), icon: PHONE_MENU_ICONS.zoomOut });
    canvasRows.push({ go: "zoom:fit", label: shell.words.text("shell.menu.fit"), icon: PHONE_MENU_ICONS.fit });
  }
  sections.push({ id: "canvas", heading: shell.words.text("shell.menu.canvas"), rows: canvasRows });
  const supplied = shell.suppliedFileActions();
  const apple = isApplePlatform();
  sections.push({
    id: "file",
    heading: shell.words.text("shell.menu.file"),
    rows: [
      ...(supplied.save ? [{ go: "file:save", label: shell.words.text("shell.file.save"), icon: PHONE_MENU_ICONS.save, ...(shell.coarsePointer ? {} : { shortcut: apple ? "⌘S" : "Ctrl+S" }) }] : []),
      ...(supplied.new ? [{ go: "file:new", label: shell.words.text("shell.file.new"), icon: PHONE_MENU_ICONS.new }] : []),
      ...(supplied.open ? [{ go: "file:open", label: shell.words.text("shell.file.open"), icon: PHONE_MENU_ICONS.open }] : []),
      ...(supplied.download ? [{ go: "file:download", label: shell.words.text("shell.file.download"), icon: PHONE_MENU_ICONS.download }] : [])
    ]
  });
  const fullWindowOffered = shell.fullWindow || !shell.hasAttribute("no-full-window");
  sections.push({
    id: "tools",
    heading: shell.words.text("shell.menu.tools"),
    rows: [
      ...(shell.featureEnabled("palette")
        ? [{ go: "search", label: shell.words.text("shell.menu.search"), icon: PHONE_MENU_ICONS.search, ...(shell.coarsePointer ? {} : { shortcut: apple ? "⌘K" : "Ctrl+K" }) }]
        : []),
      ...(fullWindowOffered
        ? [{ go: "full-window", label: shell.words.text(shell.fullWindow ? "shell.bar.leaveFullWindow" : "shell.bar.fullWindow"), icon: shell.fullWindow ? PHONE_MENU_ICONS.leaveFullWindow : PHONE_MENU_ICONS.fullWindow }]
        : []),
      ...(shell.schemeToggleOffered()
        ? [{ go: "scheme", label: shell.words.text(shell.scheme === "dark" ? "shell.menu.lightMode" : "shell.menu.darkMode"), icon: shell.scheme === "dark" ? PHONE_MENU_ICONS.lightMode : PHONE_MENU_ICONS.darkMode }]
        : [])
    ]
  });
  return sections;
}

/** A drawer row: a switch and a first Delete keep the drawer up; everything else puts it away, then runs. */
export function onMenuGo(shell: PhoneMenuDrawerHost, row: HTMLElement): void {
  const go = row.dataset.menuGo ?? "";
  const at = go.indexOf(":");
  const verb = at < 0 ? go : go.slice(0, at);
  const argument = at < 0 ? "" : go.slice(at + 1);
  if (verb === "show-hidden") {
    const controller = shell.activeMode.controller;
    controller.setShowHiddenComponents(!controller.showHiddenComponents());
    shell.renderMenu();
    shell.rootNode.querySelector<HTMLElement>('[data-menu-go="show-hidden"]')?.focus();
    return;
  }
  if (verb === "docaction" && argument === "remove" && row.dataset.confirm === undefined) {
    // Asked in place, under the row (see removeNoteHtml); the drawer stays up meanwhile.
    const active = shell.documentTabs().find((tab) => shell.isTabSelected(tab));
    if (active?.document && !row.nextElementSibling?.hasAttribute("data-remove-note")) {
      row.insertAdjacentHTML("afterend", shell.removeNoteHtml(active.mode, active.document, "data-menu-go=\"docaction:remove\"", "data-menu-remove-keep"));
    }
    row.nextElementSibling?.querySelector<HTMLElement>("[data-menu-remove-keep]")?.focus();
    return;
  }
  const opener = shell.rootNode.querySelector<HTMLElement>("[data-menu-open]") ?? row;
  shell.closeMenu();
  switch (verb) {
    case "scheme":
      // Dark mode / Light mode: the other scheme, the drawer put away like any action,
      // and focus back on the button that opened it (the row went with the drawer).
      shell.toggleScheme();
      opener.focus();
      return;
    case "workspace":
      if (isWorkspace(argument)) {
        shell.setWorkspace(argument);
      }
      return;
    case "document": {
      const mode = row.dataset.menuMode;
      const id = row.dataset.menuDocument;
      if (mode && id !== undefined && shell.modeMap.has(mode)) {
        shell.selectDocument(mode, id);
      }
      return;
    }
    case "overview":
      shell.backToOverview();
      return;
    case "docaction":
      shell.runPhoneDocumentAction(argument);
      return;
    case "try":
      shell.toggleTryIt();
      return;
    case "panel":
      if (STRIP_PANEL_IDS.has(argument)) {
        shell.switchPanel(argument as DatumBuilderPanel);
      }
      return;
    case "zoom": {
      const zoom = shell.canvasEl.zoom;
      shell.canvasEl.zoomTo(argument === "in" ? zoom * 1.25 : argument === "out" ? zoom / 1.25 : "fit-width");
      return;
    }
    case "file":
      if (argument === "save") {
        shell.fileSave();
      } else if (argument === "new") {
        shell.fileNew(opener);
      } else if (argument === "open") {
        shell.fileOpen();
      } else if (argument === "download") {
        shell.fileDownload();
      }
      return;
    case "search":
      void shell.openPalette();
      return;
    case "full-window":
      shell.fullWindow = !shell.fullWindow;
      opener.focus();
      return;
    default:
      return;
  }
}
