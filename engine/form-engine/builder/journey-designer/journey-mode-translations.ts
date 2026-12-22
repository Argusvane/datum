/**
 * The journeys' texts in the Languages workspace and their translations as the journeys change:
 * every journey's texts listed for the definition's map (`translatableTexts`), and the map kept
 * with the journeys, a page or a page-only node — pruned from every language when one goes (and
 * held against an Undo), restored when it comes back, moved when it takes another id — as one
 * step of the form's history with the journeys' block.
 *
 * The mode (`journey-builder-mode.ts`) calls {@link JourneyModeTranslations.follow} after each
 * change to its catalog or a journey's tree; the translations read it through
 * {@link JourneyTranslationsHost}.
 */
import {
  addressKey,
  addressOf,
  listTranslations,
  moveTranslations,
  pruneTranslations,
  isStale,
  readTranslation,
  writeTranslation,
  type FormTranslations,
  type TextAddress,
  type TextSources,
  type TranslationPrefix
} from "../../core/localization/translations.js";
import {
  PRESENTATION_REFERENCE_TYPE,
  PRESENTATION_VALUE_TYPE,
  type Journey,
  type JourneyConfiguration
} from "../../core/schema/journey.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { RenamedTextId } from "../controller/translation-rules.js";
import type { TranslatableText } from "../controller/builder-controller.js";
import type { BuilderTextOptions } from "../logic/builder-texts.js";
import { builderText } from "./journey-mode-texts-en.js";
import { formTranslationsOf, ownNodeIdsOf, rewriteFormTranslations } from "./journey-texts.js";
import { journeyLabel, journeyLabelText, type JourneyTextRow, journeyTranslatableTexts } from "./journey-catalog.js";
import { asRecord, isRecord } from "../../core/util/values.js";
import { componentName } from "../component-name.js";
import { PRUNED_KEPT, PrunedTranslations, underPrefix } from "../pruned-translations.js";

import type { BuilderController } from "../controller/builder-controller.js";
import type { BuilderCommand } from "../history/command-history.js";
import type { BuilderTextCatalog } from "../logic/builder-texts.js";
import type { JourneyModeModel } from "./journey-mode-model.js";
import { collectNodes } from "../../core/tree/walk.js";

/** The ids of every node of a form's tree. */
function formIdsOf(root: ComponentNode): Set<string> {
  return new Set(collectNodes(root).map((node) => node.id));
}

/** What the journeys' translations read of the mode. */
export interface JourneyTranslationsHost {
  /** The shell's form controller: the definition's translations map is its. */
  readonly form: BuilderController;
  readonly model: JourneyModeModel;
  /** The form's tree as committed. */
  formRoot(): ComponentNode;
  /** The builder's locale. */
  locale(): string;
  /** What resolves a text in the builder's locale. */
  sources(): TextSources;
  /** The builder's own words, as the shell handed them over. */
  textCatalog(): BuilderTextCatalog | undefined;
  /** The journeys' block as a step of the form's history, from `before` to `after`. */
  blockCommand(before: JourneyConfiguration | undefined, after: JourneyConfiguration | undefined): BuilderCommand;
}

/**
 * A journey made from the form is titled from texts of the form (a section's label, the
 * form's title): the title is a plain string, so what the form says of it in other languages
 * is copied to the page's own address, as a rewrite of the map made in the step
 * that adds the journey. An entry that was source-changed is not carried: the copy would claim
 * a currency it does not have.
 */
export function titleCarry(
  journey: Journey,
  origins: ReadonlyArray<{ pageId: string; from: TextAddress }>
): ((map: FormTranslations) => FormTranslations) | undefined {
  if (origins.length === 0) {
    return undefined;
  }
  return (map) => {
    let next = map;
    for (const origin of origins) {
      const title = journey.pages.find((entry) => entry.id === origin.pageId)?.title;
      if (typeof title !== "string" || title === "") {
        continue;
      }
      for (const item of listTranslations(map).filter((held) => addressKey(held.address) === addressKey(origin.from))) {
        if (!isStale(item.entry, title)) {
          next = writeTranslation(
            next,
            item.locale,
            addressOf.journeyPage(journey.id, origin.pageId, "title"),
            item.entry.text,
            title
          );
        }
      }
    }
    return next;
  };
}

export class JourneyModeTranslations {
  private readonly host: JourneyTranslationsHost;
  /**
   * Translations pruned with a journey, page or page-only node, by the prefix they lived under
   * (`translationsKey`), kept until the edit is taken back: an Undo in the designer brings the
   * page back, and its entries with it. Another definition empties it, and a journey made afresh
   * under a held journey's id lets go of that journey's ({@link forget}).
   */
  private readonly pruned = new PrunedTranslations(PRUNED_KEPT);

  constructor(host: JourneyTranslationsHost) {
    this.host = host;
  }

  /** Another definition: nothing held is of its journeys. */
  public clear(): void {
    this.pruned.clear();
  }

  /**
   * Lets go of what {@link pruned} holds under journey `id`. A journey made afresh (New journey, a
   * copy) can take the id of one removed earlier, as ids are only unique among the journeys listed;
   * it is not that journey back, so none of its wording may come back with it, rewritten as current.
   */
  public forget(id: string): void {
    const whole: TranslationPrefix = { kind: "journeys", owner: id };
    this.pruned.forget((item) => underPrefix(item.address, whole));
  }

  /**
   * Every journey's texts as committed, whether or not its designer was ever opened: listing
   * needs no designer, so a host's catalog has them before the Journeys tab is.
   */
  public translatableTexts(words?: BuilderTextOptions): TranslatableText[] {
    const locale = this.host.locale();
    const sources = this.host.sources();
    // The builder's words for the rows' labels: the caller's, else the catalog the shell handed over.
    const text: BuilderTextOptions = words ?? { locale, catalog: this.host.textCatalog() };
    // A page's own nodes after the page's texts, each a group of its own keyed
    // `journey.<journeyId>.<ownId>`: the texts their type declares, as the form's would be
    // listed — read through the form's controller, whose registry knows the form's types. Their
    // translations live under the node's own id (`components › <id>`), as the renderer resolves them.
    return journeyTranslatableTexts(
      this.host.model.journeys,
      locale,
      sources,
      (journey, page, index) => {
        const out: JourneyTextRow[] = [];
        const stack: unknown[] = [...(page.components ?? [])].reverse();
        while (stack.length > 0) {
          const node = stack.pop();
          if (
            !isRecord(node) ||
            node.type === PRESENTATION_REFERENCE_TYPE ||
            typeof node.id !== "string" ||
            typeof node.type !== "string"
          ) {
            continue;
          }
          const group = `journey.${journey.id}.${node.id}`;
          const said = componentName(
            { id: node.id, configuration: node.configuration },
            { keys: ["label"], locale, sources }
          );
          const groupLabel = builderText(
            "journey.designer.grid.page",
            {
              name: journeyLabel(journey, locale, sources),
              number: index + 1,
              title: said ?? node.id
            },
            text
          );
          const own: ComponentNode = {
            id: node.id,
            type: node.type,
            configuration: asRecord(node.configuration)
          };
          // A worked-out value is no type of the form's: its one text is its label.
          out.push(
            ...(node.type === PRESENTATION_VALUE_TYPE
              ? journeyLabelText(own, group, groupLabel, text)
              : this.host.form.translatableTextsOf(own, { group, groupLabel }))
          );
          for (const held of isRecord(node.children) ? Object.values(node.children).reverse() : []) {
            if (Array.isArray(held)) {
              stack.push(...[...held].reverse());
            }
          }
        }
        return out;
      },
      text,
      (componentId) => this.fieldLabelOf(componentId, locale, sources)
    );
  }

  /** A form field's label in `locale` (its id when it has none or the form no longer has it): what a row of a Check answers step is worded as by default. */
  private fieldLabelOf(componentId: string, locale: string, sources: TextSources): string {
    const node = this.host.form.snapshotNode(componentId);
    if (node === undefined) {
      return componentId;
    }
    return componentName(node, { keys: ["label"], locale, sources }) ?? componentId;
  }

  /**
   * Keeps the definition's translations with the journeys, as one step of the form's
   * history: a journey, page or page-only node that is gone has its entries pruned from every
   * language (and held in {@link pruned} against an Undo), one that is back has them restored,
   * and one given another id has them moved (`renames`). Called after the catalog holds the
   * journey as `after` (`before` is how it stood; `undefined` for none). A page-only node is
   * worded under its own id, shared by every journey that holds it, so its entries are pruned
   * only when no journey holds it any more — and never when the form has a component of that id.
   *
   * With `block` (the journeys' block as it stood before the change, which the caller has
   * already applied) the rewrite is one step of the form's history that also holds the block
   * (the host's `blockCommand`): one Undo brings the journey, page or copy and its entries back
   * together. A page's own Undo in the designer still restores the page, and writes the entries
   * again from {@link pruned} only where the map lacks them, so the two never double-restore.
   * `block.also` rewrites the map further in the same step. A catalog action calls this inside
   * its `formSteps.stepped` run, whose step holds the block whether or not a translation moved,
   * so Undo brings a removed journey back on a form without translations as on one with them.
   */
  public follow(
    before: Journey | undefined,
    after: Journey | undefined,
    renames: {
      pages?: ReadonlyArray<{ from: string; to: string }>;
      own?: ReadonlyArray<{ from: string; to: string }>;
    } = {},
    block?: {
      before: JourneyConfiguration | undefined;
      also?: ((map: FormTranslations) => FormTranslations) | undefined;
    }
  ): void {
    const form = this.host.form;
    const current = formTranslationsOf(form);
    const id = after?.id ?? before?.id;
    if ((current || this.pruned.size > 0) && id !== undefined) {
      let next: FormTranslations = current ?? {};
      const prune: TranslationPrefix[] = [];
      const restore: TranslationPrefix[] = [];
      const whole = (owner: string): TranslationPrefix => ({ kind: "journeys", owner });
      const page = (owner: string, pageId: string): TranslationPrefix => ({
        kind: "journeys",
        owner,
        path: ["pages", pageId]
      });
      const node = (nodeId: string): TranslationPrefix => ({ kind: "components", owner: nodeId });
      // The ids this re-keys, for the change event a host keeping a catalog under the same addresses reads.
      const announced: RenamedTextId[] = [];
      if (before && after && before.id !== after.id) {
        next = moveTranslations(next, whole(before.id), whole(after.id));
        announced.push({ kind: "journeys", from: before.id, to: after.id });
      }
      if (!before && after) {
        restore.push(whole(after.id));
      } else if (before && !after) {
        prune.push(whole(before.id));
      } else if (before && after) {
        const was = new Set(before.pages.map((entry) => entry.id));
        const now = new Set(after.pages.map((entry) => entry.id));
        const movedFrom = new Set((renames.pages ?? []).map((entry) => entry.from));
        const movedTo = new Set((renames.pages ?? []).map((entry) => entry.to));
        for (const rename of renames.pages ?? []) {
          next = moveTranslations(next, page(id, rename.from), page(id, rename.to));
          announced.push({ kind: "journeys", owner: id, within: "pages", from: rename.from, to: rename.to });
        }
        for (const pageId of was) {
          if (!now.has(pageId) && !movedFrom.has(pageId)) {
            prune.push(page(id, pageId));
          }
        }
        for (const pageId of now) {
          if (!was.has(pageId) && !movedTo.has(pageId)) {
            restore.push(page(id, pageId));
          }
        }
      }
      const ownBefore = ownNodeIdsOf(before);
      const ownAfter = ownNodeIdsOf(after);
      if (ownBefore.size > 0 || ownAfter.size > 0) {
        const formIds = formIdsOf(this.host.formRoot());
        const elsewhere = new Set<string>();
        for (const other of this.host.model.journeys) {
          if (other.id !== id) {
            ownNodeIdsOf(other).forEach((nodeId) => elsewhere.add(nodeId));
          }
        }
        const moves = (renames.own ?? []).filter(
          (entry) =>
            ownBefore.has(entry.from) && ownAfter.has(entry.to) && !formIds.has(entry.from) && !formIds.has(entry.to)
        );
        const movedFrom = new Set(moves.map((entry) => entry.from));
        const movedTo = new Set(moves.map((entry) => entry.to));
        for (const move of moves) {
          next = moveTranslations(next, node(move.from), node(move.to));
          announced.push({ kind: "components", from: move.from, to: move.to });
        }
        for (const nodeId of ownBefore) {
          if (!ownAfter.has(nodeId) && !movedFrom.has(nodeId) && !elsewhere.has(nodeId) && !formIds.has(nodeId)) {
            prune.push(node(nodeId));
          }
        }
        for (const nodeId of ownAfter) {
          if (!ownBefore.has(nodeId) && !movedTo.has(nodeId) && !formIds.has(nodeId)) {
            restore.push(node(nodeId));
          }
        }
      }
      for (const prefix of prune) {
        const held = listTranslations(next).filter((item) => underPrefix(item.address, prefix));
        if (held.length > 0) {
          this.pruned.hold(prefix, held);
        }
        next = pruneTranslations(next, prefix);
      }
      const back = restore.flatMap((prefix) => this.pruned.take(prefix));
      if (back.length > 0) {
        // Fingerprinted against the default the text has now: an entry that was source-changed when it went comes back current.
        const defaults = new Map(
          this.translatableTexts().map((row) => [addressKey(row.address), row.default] as const)
        );
        for (const item of back) {
          const text = defaults.get(addressKey(item.address));
          if (text !== undefined && text !== "" && readTranslation(next, item.locale, item.address) === undefined) {
            next = writeTranslation(next, item.locale, item.address, item.entry.text, text);
          }
        }
      }
      if (block?.also) {
        next = block.also(next);
      }
      if (next !== current) {
        rewriteFormTranslations(
          form,
          () => next,
          block ? this.host.blockCommand(block.before, this.host.model.configuration) : undefined,
          announced
        );
      }
    }
  }
}
