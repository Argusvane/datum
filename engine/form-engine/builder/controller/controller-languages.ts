/**
 * The form's languages as the controller edits them: adding, naming, removing, renaming a language
 * and making one the default, each with the translations, the documents beside the form and the
 * canvas's language that follow it as one step of the history, and the translations map's own
 * writes. Kept apart from the controller, which holds the languages and the map.
 */
import { isEngineTextAddress } from "../languages/engine-texts.js";
import type { LocalizationConfiguration } from "../../core/schema/types.js";
import { normalizeLocaleTag } from "../../core/localization/localized-text.js";
import { supportedLocaleCodes, supportedLocaleEntries } from "../../core/localization/supported-locales.js";
import {
  addressKey,
  isStale,
  makeDefaultLocale as swapDefaultTranslations,
  reconcileTranslation,
  removeLocale as removeLocaleTranslations,
  renameLocale as renameLocaleTranslations,
  readTranslation,
  writeTranslations,
  type FormTranslations,
  type TranslationEdit,
  type TextAddress
} from "../../core/localization/translations.js";
import {
  carryChange,
  carryLocalization,
  sameData,
  type OutsideDefaultEdit,
  type OutsideDocument
} from "../../core/localization/locale-documents.js";
import { CompositeCommand, EditComponentCommand } from "../tree-editor/tree-editor.js";
import type { BuilderCommand } from "../history/command-history.js";
import { renamePdfLayoutLanguage } from "../references/rewrite-pdf.js";
import { normalizeLocalizationConfiguration } from "./controller-form-settings.js";
import type { ControllerInternals } from "./controller-internals.js";
import { isRecord } from "../../core/util/values.js";
import { defaultsByAddress, allTexts } from "./controller-texts.js";
import type { DefaultSwapPlan } from "./controller-types.js";
import {
  defaultAfterRemoval,
  effectiveDefaultLocale,
  languageCodeProblem,
  languageRenameProblem,
  withDefaultLanguage,
  withLanguageAdded,
  withLanguageLabel,
  withLanguageRemoved,
  withLanguageRenamed
} from "./language-edits.js";
import { writeTextInConfiguration, type RenamedTextId } from "./translation-rules.js";

/**
 * One history command rewriting the outside documents `rewrite` changes, or `undefined` when
 * it changes none. Its first run writes the rewritten block; an Undo or Redo carries just that
 * change onto the block as it stands then ({@link carryChange}), so what the author did to a
 * journey or a layout in its own tab since is not thrown away with it.
 */
export function outsideCommand(
  controller: ControllerInternals,
  rewrite: (document: OutsideDocument, value: unknown) => unknown
): BuilderCommand | undefined {
  const changes: Array<{ document: OutsideDocument; before: unknown; after: unknown }> = [];
  for (const document of controller.outsideDocuments?.() ?? []) {
    const before = document.read();
    const after = rewrite(document, before);
    if (after !== before && !sameData(after, before)) {
      changes.push({ document, before, after });
    }
  }
  if (changes.length === 0) {
    return undefined;
  }
  let first = true;
  return {
    id: "OUTSIDE_TEXTS",
    execute: () => {
      for (const { document, before, after } of changes) {
        document.write(first ? after : carryChange(document.read(), before, after));
      }
      first = false;
    },
    undo: () => {
      for (const { document, before, after } of [...changes].reverse()) {
        document.write(carryChange(document.read(), after, before));
      }
    }
  };
}

/**
 * The localization as a history command: Undo and Redo put the languages (and the default)
 * back with the texts that went with them. `renamed` moves the canvas's language along.
 * The first run writes `after`; an Undo or Redo carries just this entry's change onto the
 * localization as it stands then ({@link carryLocalization}), so a language added since —
 * which is no step of the history — is not lost with it.
 */
export function localizationCommand(
  controller: ControllerInternals,
  before: LocalizationConfiguration | undefined,
  after: LocalizationConfiguration | undefined,
  renamed?: { from: string; to: string }
): BuilderCommand {
  const put = (value: LocalizationConfiguration | undefined, move?: { from: string; to: string }): void => {
    const codes = supportedLocaleCodes(controller.localizationValue);
    controller.localizationValue = value ? structuredClone(value) : undefined;
    if (move && controller.locale === move.from) {
      controller.locale = move.to;
    }
    followLocales(controller, move);
    leaveLocaleIfGone(controller, codes);
  };
  let first = true;
  return {
    id: "LOCALIZATION",
    execute: () => {
      put(
        first
          ? after
          : normalizeLocalizationConfiguration(carryLocalization(controller.localizationValue, before, after)),
        renamed
      );
      first = false;
    },
    undo: () =>
      put(
        normalizeLocalizationConfiguration(carryLocalization(controller.localizationValue, after, before)),
        renamed && { from: renamed.to, to: renamed.from }
      )
  };
}

/**
 * Brings the lineage of the languages in step with the committed localization, after it moved
 * (`move`: by a rename of `move.from` to `move.to`): a rename carries the baseline origin along,
 * a language gone loses it, and a baseline language that has come back (an Undo of its removal)
 * takes its own origin again unless a rename already holds it.
 */
export function followLocales(controller: ControllerInternals, move?: { from: string; to: string }): void {
  const codes = supportedLocaleCodes(controller.localizationValue);
  if (move) {
    const origin = controller.localeLineage.get(move.from);
    controller.localeLineage.delete(move.from);
    if (origin !== undefined && codes.includes(move.to)) {
      controller.localeLineage.set(move.to, origin);
    }
  }
  for (const code of [...controller.localeLineage.keys()]) {
    if (!codes.includes(code)) {
      controller.localeLineage.delete(code);
    }
  }
  const owned = new Set(controller.localeLineage.values());
  for (const code of codes) {
    if (!controller.localeLineage.has(code) && controller.localeBaseline.includes(code) && !owned.has(code)) {
      controller.localeLineage.set(code, code);
      owned.add(code);
    }
  }
}

/**
 * The map as a history command: Undo and Redo put the entries back with the edit that moved
 * them, or alone. The first run writes `after`; an Undo or Redo carries just this entry's change
 * onto the map as it stands then ({@link carryChange}), so a translation typed since is not
 * lost with it.
 * `undefined` when `after` is the map as it was.
 */
export function translationsCommand(
  controller: ControllerInternals,
  before: FormTranslations | undefined,
  after: FormTranslations | undefined
): BuilderCommand | undefined {
  if (sameData(before ?? {}, after ?? {})) {
    return undefined;
  }
  const record = { before: structuredClone(before ?? {}), after: structuredClone(after ?? {}) };
  const put = (value: FormTranslations): void => {
    controller.translationsValue = Object.keys(value).length > 0 ? structuredClone(value) : undefined;
  };
  const carry = (from: FormTranslations, to: FormTranslations): FormTranslations =>
    (carryChange(controller.translationsValue ?? {}, from, to) ?? {}) as FormTranslations;
  let first = true;
  return {
    id: "TRANSLATIONS",
    execute: () => {
      put(first ? record.after : carry(record.before, record.after));
      first = false;
    },
    undo: () => put(carry(record.after, record.before))
  };
}

/**
 * One undo step that runs `update` over the map (pure functions of `translations.ts`: a prune,
 * a move, a copy, a write). For a mode whose own rule touches its texts (a journey page deleted,
 * a layout removed) when the step is not one of the controller's own. `false` and no step when
 * `update` changes nothing.
 *
 * `alongside` is a command (or several) the mode's own change of the definition made: it is
 * composed with the map's command into one history entry, so "journey removed + its entries
 * pruned" is one Undo that brings both back. The mode has already applied its change when it
 * calls, so an `alongside` command's first `execute()` must leave things as they are (the
 * entry's first run is the call itself); its `undo()` and later `execute()` do the work. It is
 * recorded only when the map changes: a mode whose change is a step of the form's history
 * either way (a journey or layout removed) records it alone through {@link recordStep} on
 * `false`. `renamed` lists the ids the update re-keyed, for the change event's `renamedIds`
 * ({@link BuilderChangeEvent.renamedIds}).
 */
export function rewriteTranslations(
  controller: ControllerInternals,
  update: (map: FormTranslations) => FormTranslations,
  alongside?: BuilderCommand | readonly BuilderCommand[],
  renamed?: readonly RenamedTextId[]
): boolean {
  const before = controller.translationsValue ?? {};
  const command = translationsCommand(controller, before, update(before));
  if (!command) {
    return false;
  }
  let extra: readonly BuilderCommand[] = [];
  if (Array.isArray(alongside)) {
    extra = alongside;
  } else if (alongside !== undefined) {
    extra = [alongside as BuilderCommand];
  }
  controller.executeJoining(extra.length === 0 ? command : new CompositeCommand(command.id, [command, ...extra]));
  controller.announceRenames(renamed);
  controller.emitChange("edit");
  return true;
}

/**
 * Writes the translations typed in the Languages workspace, an import or an agent as **one**
 * undo step. Each edit names its language, the text's address and the wording;
 * an empty `text` deletes the entry. The entry's `source` is the fingerprint of the text's
 * current default, so it is current when written, unless the edit carries a `source` of its
 * own (an import row whose file was made against other wording): then the entry is written
 * with exactly that fingerprint (`writeTranslationEntry`) and so comes in flagged stale
 * when it is not the current default's. An edit is passed over when the
 * address names no text of the form (the tree's, the journeys' or the layouts'), when the
 * language is not one the form declares, or when it is the default language (the default is
 * the string itself, edited as a property). Returns how many entries were written or deleted.
 *
 * `addLocales` declares languages first, in the same history entry (an import that brings new
 * languages is one Undo, not one per language and one for the entries): the edits are checked
 * against the languages as they stand after the additions. A code the form already has, or a
 * malformed one, is passed over like in {@link localizationActions}`.addLocale`. The entry is
 * made when a language was added even if no entry was written.
 */
export function setTranslations(
  controller: ControllerInternals,
  edits: ReadonlyArray<{ locale: string; address: TextAddress; text: string; source?: string }>,
  options: { addLocales?: ReadonlyArray<{ code: string; label?: string; sourceLocale?: string }> } = {}
): number {
  const added = options.addLocales ?? [];
  if (edits.length === 0 && added.length === 0) {
    return 0;
  }
  const localizationBefore = controller.localizationValue;
  let localization = localizationBefore;
  for (const locale of added) {
    const grown = localizationWithAdded(localization, locale.code, locale.label ?? "", locale.sourceLocale);
    if (grown !== undefined) {
      localization = grown;
    }
  }
  localization = normalizeLocalizationConfiguration(localization);
  const defaults = defaultsByAddress(controller);
  const declared = new Set(supportedLocaleCodes(localization));
  const defaultLocale = effectiveDefaultLocale(localization);
  const before = controller.translationsValue ?? {};
  const accepted: TranslationEdit[] = [];
  for (const edit of edits) {
    const known = defaults.get(addressKey(edit.address));
    // An engine word's source is its English, not the default language's string, so the
    // default language takes a translation of it like any other.
    if (
      known === undefined ||
      (edit.locale === defaultLocale && !isEngineTextAddress(edit.address)) ||
      !declared.has(edit.locale)
    ) {
      continue;
    }
    accepted.push({
      locale: edit.locale,
      address: edit.address,
      text: edit.text,
      defaultText: known,
      ...(edit.source !== undefined ? { source: edit.source } : {})
    });
  }
  // One pass over the map: an import brings thousands of edits, and a copy of the locale per
  // edit would go quadratic.
  const { translations: next, changed } = writeTranslations(before, accepted);
  const languagesChanged = localization !== localizationBefore && !sameData(localization, localizationBefore);
  if (!languagesChanged) {
    return changed === 0 || !controller.rewriteTranslations(() => next) ? 0 : changed;
  }
  // The languages lead, so a host hearing a mode's change mid-step reads a definition that
  // already declares them; the entries follow in the same entry.
  const commands: BuilderCommand[] = [localizationCommand(controller, localizationBefore, localization)];
  const map = translationsCommand(controller, before, next);
  if (map) {
    commands.push(map);
  }
  controller.editor.execute(commands.length === 1 ? commands[0]! : new CompositeCommand("SET_TRANSLATIONS", commands));
  controller.emitChange("edit");
  return changed;
}

/**
 * Confirms stale translations against the text's current default without changing what they
 * say ("this still reads right"), as **one** undo step. Returns how many entries
 * were confirmed; an address with no entry, or an entry already current, is passed over.
 */
export function reconcileTranslations(
  controller: ControllerInternals,
  items: ReadonlyArray<{ locale: string; address: TextAddress }>
): number {
  if (items.length === 0) {
    return 0;
  }
  const defaults = defaultsByAddress(controller);
  let next = controller.translationsValue ?? {};
  let confirmed = 0;
  for (const item of items) {
    const known = defaults.get(addressKey(item.address));
    const entry = known === undefined ? undefined : readTranslation(next, item.locale, item.address);
    if (known === undefined || !entry || !isStale(entry, known)) {
      continue;
    }
    next = reconcileTranslation(next, item.locale, item.address, known);
    confirmed += 1;
  }
  if (confirmed === 0 || !controller.rewriteTranslations(() => next)) {
    return 0;
  }
  return confirmed;
}

/**
 * Adds a language (one undo step). A form that declares none is given `sourceLocale` first
 * when it names one other than `code`: the language its strings are written in, which stays
 * the default.
 */
export function addLocale(
  controller: ControllerInternals,
  code: string,
  label: string,
  sourceLocale?: string
): boolean {
  const next = localizationWithAdded(controller.localizationValue, code, label, sourceLocale);
  if (next === undefined) {
    return false;
  }
  controller.setLocalization(next);
  return true;
}

/**
 * `current` with the language added (and `sourceLocale` first, for a form that declares none),
 * or `undefined` when the code is malformed or taken. Shared by {@link addLocale} and the
 * additions {@link setTranslations} makes in its one step.
 */
export function localizationWithAdded(
  current: LocalizationConfiguration | undefined,
  code: string,
  label: string,
  sourceLocale?: string
): LocalizationConfiguration | undefined {
  if (languageCodeProblem(code, current) !== undefined) {
    return undefined;
  }
  let base = current;
  const source = sourceLocale?.trim();
  if (supportedLocaleEntries(current).length === 0 && source && source.toLowerCase() !== code.trim().toLowerCase()) {
    if (languageCodeProblem(source, undefined) !== undefined) {
      return undefined;
    }
    base = withLanguageAdded(undefined, source, "");
  }
  return withLanguageAdded(base, code, label);
}

/** Names a language (one undo step); `false` for a code the form does not have or a label it already has. */
export function relabelLocale(controller: ControllerInternals, code: string, label: string): boolean {
  const current = controller.localizationValue;
  const next = normalizeLocalizationConfiguration(withLanguageLabel(current, code, label));
  if (!supportedLocaleEntries(current).some((entry) => entry.code === code) || sameData(next, current)) {
    return false;
  }
  controller.setLocalization(next);
  return true;
}

/**
 * Removes a language and its translations (one undo step). The default language can go when
 * another is left: that one is made the default first, so its wording becomes the strings
 * (Make default), and the old default's wording goes with the language.
 */
export function removeLocale(controller: ControllerInternals, code: string): boolean {
  const current = controller.localizationValue;
  const entries = supportedLocaleEntries(current);
  if (!entries.some((entry) => entry.code === code)) {
    return false;
  }
  const successor = defaultAfterRemoval(current, code);
  if (successor !== undefined && controller.hasPendingChanges(controller.rootId())) {
    return false;
  }
  const swap = successor !== undefined ? defaultSwapPlan(controller, code, successor) : undefined;
  const after = normalizeLocalizationConfiguration(
    withLanguageRemoved(successor !== undefined ? withDefaultLanguage(current, successor) : current, code)
  );
  const translations = removeLocaleTranslations(swap?.translations ?? controller.translationsValue, code);
  return runLanguageStep(controller, "REMOVE_LOCALE", current, after, translations, swap);
}

/**
 * Makes `code` the language the strings are written in (one undo step): every text that has a
 * wording in `code` takes it as its string and keeps the old string as the translation in the
 * old default (`makeDefaultLocale` in `translations.ts`); a text with no wording in `code`
 * keeps its string. The configuration, the journeys' and layouts' strings and the map change
 * together.
 */
export function makeDefaultLocale(controller: ControllerInternals, requested: string): boolean {
  const current = controller.localizationValue;
  const from = effectiveDefaultLocale(current);
  // Codes are read as the form reads them (case-insensitive, `_` as `-`); the language is
  // written as the list declares it.
  const declared = supportedLocaleEntries(current).find(
    (entry) => normalizeLocaleTag(entry.code) === normalizeLocaleTag(requested)
  );
  if (
    declared === undefined ||
    normalizeLocaleTag(declared.code) === normalizeLocaleTag(from) ||
    controller.hasPendingChanges(controller.rootId())
  ) {
    return false;
  }
  const code = declared.code;
  // The strings are in `from` whether or not the list declares it (an unwritten default is "en"):
  // they move to the new default's wording and stay as `from`'s translations, as for a declared one.
  const swap = defaultSwapPlan(controller, from, code);
  return runLanguageStep(
    controller,
    "MAKE_DEFAULT_LOCALE",
    current,
    normalizeLocalizationConfiguration(withDefaultLanguage(current, code)),
    swap.translations,
    swap
  );
}

/**
 * What making `to` the default does to the form's texts: the map after
 * `makeDefaultLocale` over every text, and the commands that write the new default strings
 * into the tree's configurations and the outside documents. `drafts` are the configuration
 * edits an open draft of the same component needs so its later Save does not write the old
 * string straight back.
 */
export function defaultSwapPlan(controller: ControllerInternals, from: string, to: string): DefaultSwapPlan {
  const texts = allTexts(controller);
  const swapped = swapDefaultTranslations(
    controller.translationsValue,
    texts.map((text) => ({ address: text.address, default: text.default })),
    from,
    to
  );
  const byComponent = new Map<string, Array<{ propertyPath: string; value: string }>>();
  const outside: OutsideDefaultEdit[] = [];
  texts.forEach((text, index) => {
    const next = swapped.defaults[index]!.default;
    if (next === text.default) {
      return;
    }
    if (text.tree) {
      const list = byComponent.get(text.tree.componentId) ?? [];
      list.push({ propertyPath: text.tree.propertyPath, value: next });
      byComponent.set(text.tree.componentId, list);
    } else {
      outside.push({ address: text.address, default: next });
    }
  });
  const tree = controller.editor.componentTree();
  const commands: BuilderCommand[] = [];
  for (const [componentId, edits] of byComponent) {
    const node = tree.find(componentId);
    if (!node) {
      continue;
    }
    const configuration = structuredClone(isRecord(node.configuration) ? node.configuration : {});
    for (const edit of edits) {
      writeTextInConfiguration(configuration, edit.propertyPath, edit.value);
    }
    commands.push(new EditComponentCommand(tree, componentId, configuration, node.rules));
  }
  if (outside.length > 0) {
    const command = outsideCommand(controller, (document, value) => document.setDefaults(value, outside));
    if (command) {
      commands.push(command);
    }
  }
  return {
    translations: swapped.translations,
    commands,
    drafts: [...byComponent].map(([componentId, edits]) => ({ componentId, edits }))
  };
}

/**
 * Runs one language-list change as a single history entry: the languages lead (so a host
 * hearing a mode's change mid-step reads a definition that already declares them), then the
 * map, then whatever rewrites the strings. A change that moves nothing but the list is the
 * list's own entry.
 */
export function runLanguageStep(
  controller: ControllerInternals,
  id: string,
  before: LocalizationConfiguration | undefined,
  after: LocalizationConfiguration | undefined,
  translations: FormTranslations | undefined,
  swap?: DefaultSwapPlan,
  renamed?: { from: string; to: string },
  extra: readonly BuilderCommand[] = []
): boolean {
  const commands: BuilderCommand[] = [localizationCommand(controller, before, after, renamed)];
  const map = translationsCommand(controller, controller.translationsValue, translations);
  if (map) {
    commands.push(map);
  }
  commands.push(...(swap?.commands ?? []), ...extra);
  controller.editor.execute(commands.length === 1 ? commands[0]! : new CompositeCommand(id, commands));
  for (const { componentId, edits } of swap?.drafts ?? []) {
    const draft = controller.drafts.get(componentId);
    if (draft && isRecord(draft.configuration)) {
      for (const edit of edits) {
        writeTextInConfiguration(draft.configuration, edit.propertyPath, edit.value);
      }
    }
  }
  controller.emitChange("edit");
  return true;
}

/**
 * Renames the language `from` to `to` as **one** undoable step: its translations
 * move to the new code in the map — the journeys' and layouts' with the form's — the language
 * keeps its label and, if it was, its place as the default; the canvas's language follows. A
 * layout's own document language (`accessibility.lang`) is the code as plain text outside
 * any translation, so it follows too. A host keeping a catalog of its own reads the move at
 * its Save ({@link localeChangesSinceSave}).
 * Refused (`false`, nothing changed) for a code the form does not have, a new code already
 * taken (any case), blank or not a language code (`languageRenameProblem`), or while the form's own settings have changes not applied.
 */
export function renameLocale(controller: ControllerInternals, from: string, to: string): boolean {
  const target = to.trim();
  const current = controller.localizationValue;
  const entries = supportedLocaleEntries(current);
  // The one rule the Languages workspace and the agent check first: a code of the right shape,
  // not taken by another language in any case. A host calling the controller directly gets the
  // same refusal, so a malformed code (`__proto__`, one with a space) never reaches the list.
  if (
    target === from ||
    !entries.some((entry) => entry.code === from) ||
    languageRenameProblem(from, target, current) !== undefined ||
    controller.hasPendingChanges(controller.rootId())
  ) {
    return false;
  }
  const after = normalizeLocalizationConfiguration(withLanguageRenamed(current, from, target));
  const layoutLanguage = outsideCommand(controller, (document, value) =>
    document.id === "pdf" ? renameLayoutLanguage(value, from, target) : value
  );
  return runLanguageStep(
    controller,
    "RENAME_LOCALE",
    current,
    after,
    renameLocaleTranslations(controller.translationsValue, from, target),
    undefined,
    { from, to: target },
    layoutLanguage ? [layoutLanguage] : []
  );
}

/**
 * The canvas and inspector locale, when the form supported it (`before`) and no longer does:
 * the form's default locale, else the first left. A form left with no languages keeps it.
 */
export function leaveLocaleIfGone(controller: ControllerInternals, before: readonly string[]): void {
  const left = supportedLocaleCodes(controller.localizationValue);
  if (left.length === 0 || !before.includes(controller.locale) || left.includes(controller.locale)) {
    return;
  }
  const preferred = controller.localizationValue?.defaultLocale;
  controller.locale = preferred !== undefined && left.includes(preferred) ? preferred : left[0]!;
}

/**
 * Writes the localization configuration straight to the committed value — the direct path
 * for a host driving the builder programmatically, and with the Languages workspace's
 * {@link localizationActions} one of the two writers of the languages. `silent` skips
 * the change event, for a caller whose tree did not change and who repaints itself (a mode
 * declaring the form's locales on its own controller).
 */
export function setLocalization(
  controller: ControllerInternals,
  value: LocalizationConfiguration | undefined,
  meta: { silent?: boolean } = {}
): void {
  const next = normalizeLocalizationConfiguration(value);
  if (!meta.silent && !sameData(next, controller.localizationValue)) {
    // A host changing the languages is an edit of the form like any other: its own history
    // entry, so an Undo takes it back (and Redo puts it again), and the languages' baseline stays
    // where the last Save left it, so `localeChangesSinceSave` still reports the net change.
    // Only the silent call below is the mirror a mode's own controller keeps of the form's
    // languages, which is a state to follow and no step to undo.
    controller.editor.execute(localizationCommand(controller, controller.localizationValue, next));
    controller.emitChange("edit");
    return;
  }
  controller.localizationValue = next ? structuredClone(next) : undefined;
  controller.markLocalesSaved();
  if (!meta.silent) {
    controller.emitChange("edit");
  }
}

/**
 * The PDF layouts' block with every layout's own document language (`accessibility.lang`) that was
 * `from` now `to` (the reference index's `pdf-layout-lang`, {@link renamePdfLayoutLanguage}): it is
 * a code the form declares written as plain text, outside any translation, so a language renamed
 * in the form must reach it. The block itself when no layout names `from`, or when it is no plain
 * object.
 */
export function renameLayoutLanguage(block: unknown, from: string, to: string): unknown {
  return isRecord(block) ? renamePdfLayoutLanguage(block, from, to) : block;
}
