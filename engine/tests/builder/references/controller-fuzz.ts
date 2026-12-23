/**
 * A seeded run of random edits through the builder's controller, with the follow-ups the
 * `<datum-form-builder>` shell makes on each change (the PDF layouts' and the journeys' blocks
 * through `renamePdfLayoutConditions` and `renameReferencesInConfiguration`, the scenarios
 * through `renameInTests` and `moveValuePathsInTests`), recorded step by step: the tree, the
 * translations, the blocks, the scenarios and every announcement of the change events. Each
 * step's record is reduced to a digest, so a run on one version of the code can be compared with
 * a run on another, byte for byte, by its digests alone.
 *
 * An extended run (`extended`) also duplicates components, renames the form's languages, and
 * keeps a generated PDF layout, a template layout and a journey open in their designers' trees,
 * with drafts, following each rename and move of data into them as the PDF and Journeys modes do.
 *
 * Uses the public names only, so the same run goes through the code as it was before the
 * reference index and as it is now.
 */
import { createHash } from "node:crypto";

import {
  BuilderController,
  type BuilderChangeEvent
} from "../../../form-engine/builder/controller/builder-controller.js";
import { moveValuePathsInTests, renameInTests } from "../../../form-engine/builder/form-tests/tests-rename.js";
import { pluckKeyMovesOf, type ValuePathMove } from "../../../form-engine/builder/formula/rename.js";
import { renameReferencesInConfiguration } from "../../../form-engine/builder/journey-designer/journey-config-rename.js";
import { journeyRenameEdits } from "../../../form-engine/builder/journey-designer/journey-references.js";
import { treeFromJourney } from "../../../form-engine/builder/journey-designer/journey-tree.js";
import {
  followRenameInLayoutTree,
  renamePdfLayoutConditions
} from "../../../form-engine/builder/pdf-designer/layout-conditions.js";
import { followRenameInTemplateTree } from "../../../form-engine/builder/pdf-designer/pdf-template-designer.js";
import { validateJourneyShape, type Journey } from "../../../form-engine/core/schema/journey.js";
import type { OutsideDocument } from "../../../form-engine/core/localization/locale-documents.js";
import type { ComponentDefinition } from "../../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../../form-engine/core/schema/types.js";
import { standardFieldCapabilities } from "../../../form-engine/registry/capabilities/field-capabilities.js";
import { maskRowKeyReads, withRowKeyReadsMaskedIn } from "./fixed-kinds.js";
import { generatedDefinition, idsOf, rng } from "./fixtures.js";

const holder = (type: string): ComponentDefinition => ({
  type,
  version: "1.0.0",
  createDefault: () => ({ id: type, type, configuration: {}, children: { content: [] } }),
  capabilities: [],
  children: { slots: [{ id: "content", multiple: true }] }
});
const field = (type: string): ComponentDefinition => ({
  type,
  version: "1.0.0",
  createDefault: () => ({ id: type, type, configuration: {} }),
  capabilities: standardFieldCapabilities()
});
const DEFINITIONS: ComponentDefinition[] = [
  holder("form"),
  holder("group"),
  holder("container"),
  holder("repeatingSection"),
  holder("dataGrid"),
  field("text"),
  field("number"),
  field("select")
];

const NAMES = [
  "amount",
  "total",
  "name",
  "items",
  "lines",
  "sku",
  "code",
  "row",
  "page",
  "and",
  "x1",
  "qty",
  "address",
  "city",
  "note"
];

function find(root: ComponentNode, id: string): ComponentNode | undefined {
  if (root.id === id) {
    return root;
  }
  for (const group of Object.values(root.children ?? {})) {
    for (const child of group) {
      const found = find(child, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

/** The designers a run keeps open: a layout's tree (generated or template) and a journey's, each a controller of its own. */
interface OpenDesigners {
  generated?: BuilderController;
  template?: BuilderController;
  journey?: BuilderController;
}

/**
 * An extended run's layouts: each in one of the form's languages or a regional one beside it, and
 * now and then a field's or a template source's component id reading a part of the component
 * (`amount.first`), which the catalog and an open template designer follow differently.
 */
function varyLayouts(definition: ReturnType<typeof generatedDefinition>, r: ReturnType<typeof rng>): void {
  const part = (holder: { componentId?: unknown } | undefined): void => {
    if (typeof holder?.componentId === "string" && r.chance(0.4)) {
      holder.componentId = `${holder.componentId}.first`;
    }
  };
  const visit = (node: ComponentNode): void => {
    part(node.configuration as { componentId?: unknown });
    Object.values(node.children ?? {}).forEach((group) => group.forEach(visit));
  };
  for (const layout of (definition.pdf as { layouts?: Array<Record<string, unknown>> } | undefined)?.layouts ?? []) {
    layout.accessibility = { lang: r.pick(["en", "fr", "fr-CA"]) };
    if (layout.root) {
      visit(layout.root as ComponentNode);
    }
    for (const binding of [
      ...(Array.isArray(layout.fields) ? layout.fields : []),
      ...(Array.isArray(layout.areas) ? layout.areas : [])
    ]) {
      part((binding as { source?: { componentId?: unknown } }).source);
    }
  }
}

/** The first generated layout, the first template layout and the first journey the reader accepts of `definition`, opened as their designers open them. */
function openDesigners(definition: ReturnType<typeof generatedDefinition>, r: ReturnType<typeof rng>): OpenDesigners {
  const open: OpenDesigners = {};
  const layouts = (definition.pdf as { layouts?: Array<Record<string, unknown>> } | undefined)?.layouts ?? [];
  const ids = idsOf(definition.root);
  const generated = layouts.find((layout) => layout.kind === "generated");
  if (generated) {
    let n = 0;
    const reId = (node: ComponentNode): ComponentNode => ({
      ...node,
      id: `n${n++}`,
      ...(node.children
        ? {
            children: Object.fromEntries(Object.entries(node.children).map(([slot, group]) => [slot, group.map(reId)]))
          }
        : {})
    });
    const root = reId(structuredClone(generated.root) as ComponentNode);
    open.generated = new BuilderController({
      initialRoot: {
        ...root,
        id: "document",
        configuration: {
          ...(root.configuration as object),
          ...(generated.when === undefined ? {} : { when: structuredClone(generated.when) })
        }
      }
    });
  }
  const template = layouts.find((layout) => layout.kind === "template");
  if (template) {
    const nodes = (list: unknown, type: string, prefix: string): ComponentNode[] =>
      (Array.isArray(list) ? list : []).map((entry, at) => ({
        id: `${prefix}_${at}`,
        type,
        configuration: structuredClone(entry) as Record<string, unknown>
      }));
    open.template = new BuilderController({
      initialRoot: {
        id: "template",
        type: "pdf-template",
        configuration: template.when === undefined ? {} : { when: structuredClone(template.when) },
        children: {
          widgets: nodes(template.fields, "pdf-widget", "widget"),
          areas: nodes(template.areas, "pdf-area", "area")
        }
      }
    });
  }
  const journeys = (definition.journey as { journeys?: Journey[] } | undefined)?.journeys ?? [];
  const journey = journeys.find((candidate) => validateJourneyShape(candidate).length === 0);
  if (journey) {
    open.journey = new BuilderController({ initialRoot: treeFromJourney(journey, { formIds: ids }) });
  }
  for (const controller of [open.generated, open.template]) {
    for (const id of controller ? idsOf(controller.snapshot()) : []) {
      if (r.chance(0.3)) {
        const read = r.pick(ids);
        const [key, value] = r.pick([
          ["when", `${read} > 1`],
          ["componentId", r.chance(0.5) ? read : `${read}.first`],
          ["collectionPath", read],
          ["text", `{{${read}}}`],
          ["expression", { kind: "path", path: read }],
          ["source.componentId", read],
          ["source.expression", `${read} + 1`]
        ] as const);
        controller!.setDraftProperty(id, key, value);
      }
    }
  }
  return open;
}

/** What the open designers hold: each tree, and its drafts. */
function designersState(open: OpenDesigners): unknown {
  return Object.entries(open).map(([name, controller]) => [
    name,
    controller.snapshot(),
    idsOf(controller.snapshot()).map((id) =>
      controller.hasPendingChanges(id)
        ? [
            id,
            ...["when", "componentId", "collectionPath", "text", "expression", "source"].map(
              (key) => controller.draftProperty(id, key) ?? null
            )
          ]
        : null
    ),
    controller.canUndo()
  ]);
}

/**
 * What a run leaves for a caller that checks more than its digests: the form's controller as the
 * run left it, the tree and translations it started from ({@link treeAndTranslations}), and every
 * error an edit threw (each is in the digests too).
 */
export interface ControllerFuzzProbe {
  controller?: BuilderController;
  start?: string;
  errors: unknown[];
}

/** The controller's tree and translations, as one text to compare. */
function treeAndTranslations(controller: BuilderController): string {
  return JSON.stringify([controller.snapshot(), controller.translations() ?? null]);
}

/** The digests of one seeded run, one per step, the starting state first; `extended` as the module says. */
export function controllerFuzz(seed: number, steps: number, extended = false, probe?: ControllerFuzzProbe): string[] {
  const definition = generatedDefinition(seed);
  const r = rng(seed * 7919 + 17);
  if (extended) {
    varyLayouts(definition, rng(seed * 15485863 + 3));
  }
  const open: OpenDesigners = extended ? openDesigners(definition, rng(seed * 104729 + 7)) : {};
  const held: Record<string, { value: unknown }> = {
    journeys: { value: definition.journey },
    pdf: { value: definition.pdf }
  };
  let tests = definition.tests;
  const ctrl = new BuilderController({
    initialRoot: definition.root,
    componentDefinitions: DEFINITIONS,
    componentTypes: [{ type: "text", label: "Text" }],
    localization: { defaultLocale: "en", supportedLocales: [{ code: "en" }, { code: "fr" }] },
    translations: definition.translations as never
  });
  const documents: OutsideDocument[] = Object.entries(held).map(([id, slot]) => ({
    id,
    read: () => slot.value,
    write: (value) => {
      slot.value = value;
    },
    texts: () => [],
    setDefaults: (value) => value
  }));
  ctrl.setOutsideDocuments(() => documents);
  if (probe) {
    probe.controller = ctrl;
    probe.start = treeAndTranslations(ctrl);
  }
  const heard: unknown[] = [];
  // The components a duplicate made, followed through renames: their rules' reads of a grid row's
  // keys follow the copy's keys now (#59; fixed-kinds.ts), so they are masked in the digest.
  const copies = new Set<string>();
  const followPdf = (from: string, to: string, moves: readonly ValuePathMove[] | undefined): void => {
    if (held.pdf!.value === undefined) {
      return;
    }
    const followed = renamePdfLayoutConditions(
      held.pdf!.value as never,
      from,
      to,
      moves !== undefined && moves.length > 0 ? [...moves] : undefined
    );
    heard.push({ pdf: followed.renamed, unparsed: followed.unparsed });
    held.pdf!.value = followed.configuration;
  };
  // The open designers follow as their modes do: a layout's tree with its condition and, for a template, its sources; a journey's tree by its edits.
  const followDesigners = (from: string, to: string, moves: readonly ValuePathMove[] | undefined): void => {
    if (open.generated) {
      heard.push({
        generated: followRenameInLayoutTree(
          open.generated,
          from,
          to,
          moves !== undefined && moves.length > 0 ? [...moves] : undefined,
          { unrecorded: true }
        )
      });
    }
    if (open.template) {
      heard.push({
        template: followRenameInLayoutTree(
          open.template,
          from,
          to,
          moves !== undefined && moves.length > 0 ? [...moves] : undefined
        ),
        followed: followRenameInTemplateTree(
          open.template,
          from,
          to,
          moves !== undefined && moves.length > 0 ? [...moves] : undefined
        )
      });
    }
    if (open.journey && from !== "") {
      const edits = journeyRenameEdits(open.journey.snapshot(), "form", from, to);
      heard.push({ journey: edits });
      if (edits.length > 0) {
        open.journey.setProperties(edits);
      }
    }
  };
  ctrl.on("change", (event: BuilderChangeEvent) => {
    heard.push({
      renamed: event.renamed,
      renameStepped: event.renameStepped,
      historyStep: event.historyStep,
      dataMoved: event.dataMoved,
      renamedIds: event.renamedIds
    });
    const root = ctrl.snapshot();
    const rename = event.renamed ?? event.renameStepped;
    if (rename && copies.delete(rename.from)) {
      copies.add(rename.to);
    }
    if (rename && rename.from !== rename.to) {
      const dataPath = event.renamed?.dataPath;
      followPdf(rename.from, rename.to, dataPath ? [dataPath] : undefined);
      if (extended) {
        followDesigners(rename.from, rename.to, dataPath ? [dataPath] : undefined);
      }
      held.journeys!.value = renameReferencesInConfiguration(held.journeys!.value as never, rename.from, rename.to);
      const node = find(root, rename.to);
      const dataKey = (node?.configuration as { dataKey?: unknown } | undefined)?.dataKey;
      const pluckKeys = dataPath ? pluckKeyMovesOf(root, [dataPath]) : [];
      const next =
        typeof dataKey === "string" && dataKey !== ""
          ? renameInTests(tests, rename.from, rename.to, [], { formulaReadsOnly: true })
          : renameInTests(tests, rename.from, rename.to, [], pluckKeys.length > 0 ? { pluckKeys } : {});
      tests = next ?? tests;
    }
    if (event.dataMoved && event.dataMoved.length > 0) {
      followPdf("", "", event.dataMoved);
      if (extended) {
        followDesigners("", "", event.dataMoved);
      }
      tests = moveValuePathsInTests(tests, event.dataMoved, [], pluckKeyMovesOf(root, event.dataMoved)) ?? tests;
    }
  });
  const digest = (): string =>
    createHash("sha256")
      .update(
        JSON.stringify({
          root: withRowKeyReadsMaskedIn(ctrl.snapshot(), (id) => copies.has(id)),
          drafts: idsOf(ctrl.snapshot()).map((id) => {
            if (!ctrl.hasPendingChanges(id)) {
              return null;
            }
            const rules = structuredClone(ctrl.draftRules(id) ?? null) as Record<string, unknown> | null;
            if (rules && copies.has(id)) {
              maskRowKeyReads(rules, (copy) => copies.has(copy));
            }
            return [id, rules];
          }),
          translations: ctrl.translations(),
          journeys: held.journeys!.value,
          pdf: held.pdf!.value,
          tests,
          heard,
          notes: ctrl.renameNotes(),
          ...(extended ? { languages: ctrl.localization(), designers: designersState(open) } : {})
        })
      )
      .digest("hex")
      .slice(0, 16);
  const out = [digest()];
  for (let step = 0; step < steps; step += 1) {
    heard.length = 0;
    const ids = idsOf(ctrl.snapshot()).slice(1);
    if (ids.length === 0) {
      break;
    }
    const id = r.pick(ids);
    const node = find(ctrl.snapshot(), id)!;
    try {
      switch (r.int(extended ? 12 : 9)) {
        case 0:
        case 1:
          ctrl.renameId(id, r.chance(0.7) ? r.pick(NAMES) + (r.chance(0.5) ? `_${r.int(5)}` : "") : r.pick(ids));
          break;
        case 2:
          ctrl.setProperty(id, "dataKey", r.chance(0.8) ? r.pick(NAMES) + (r.chance(0.5) ? "" : `_${r.int(3)}`) : "");
          break;
        case 3:
          if (node.type === "container") {
            ctrl.setProperty(id, "scopeData", r.chance(0.5));
          } else {
            ctrl.setProperty(id, "dataKey", r.pick(NAMES));
          }
          break;
        case 4:
          ctrl.remove(id, { removeReferences: r.chance(0.7) });
          break;
        case 5:
          ctrl.undo();
          break;
        case 6:
          ctrl.redo();
          break;
        case 7: {
          // A Save that renames and moves the data key together, with an open draft's rules beside it.
          ctrl.select(id);
          ctrl.setDraftRules(id, { visibleWhen: `${r.pick(ids)} > 1 and row.${r.pick(NAMES)} = 2` } as never);
          ctrl.setDraftId(id, r.pick(NAMES) + `_${r.int(9)}`);
          if (r.chance(0.5)) {
            ctrl.setDraftProperty(id, "dataKey", r.pick(NAMES));
          }
          ctrl.commitDraft(id);
          break;
        }
        case 9: {
          // A duplicate: a section with its rows and rules, a field others read.
          const duplicated = ctrl.duplicate(id);
          const copy = duplicated === undefined ? undefined : find(ctrl.snapshot(), duplicated);
          for (const copied of copy ? idsOf(copy) : []) {
            copies.add(copied);
          }
          heard.push({ duplicated: duplicated ?? null });
          break;
        }
        case 10: {
          // A language renamed, and back now and then: the layouts' document language follows.
          const codes = (ctrl.localization()?.supportedLocales ?? []).map((entry) => entry.code);
          heard.push({
            locale: codes.length > 0 && ctrl.renameLocale(r.pick(codes), r.pick(["fr", "en", "de", "pt-BR", "fr-CA"]))
          });
          break;
        }
        case 11: {
          // An unsaved edit in an open layout's tree, which the next rename follows into.
          const designer = r.pick<BuilderController | undefined>(
            [open.generated, open.template].filter(
              (controller): controller is BuilderController => controller !== undefined
            )
          );
          if (designer) {
            const read = r.pick(ids);
            designer.setDraftProperty(
              r.pick(idsOf(designer.snapshot())),
              r.pick(["when", "componentId", "text", "source.componentId", "source.path", "source.expression"]),
              r.pick([read, `${read}.first`, `${read} + 1`, `{{${read}}}`])
            );
          }
          break;
        }
        default: {
          // A draft left open over a rename of another component.
          const other = r.pick(ids);
          ctrl.setDraftRules(other, { requiredWhen: `${id} = 1` } as never);
          ctrl.renameId(id, r.pick(NAMES) + `_${r.int(9)}`);
          break;
        }
      }
    } catch (error) {
      probe?.errors.push(error);
      heard.push({ error: error instanceof Error ? error.message : String(error) });
    }
    out.push(digest());
  }
  return out;
}

/**
 * What fails to hold on the run of `seed` on any seed, recorded or not: a run is the same twice,
 * an edit refuses only with a plain Error (never a TypeError or the like), every step the history
 * holds undone gives back the tree and translations the run started from, and all of them redone
 * again give back the ones it ended on. None, when all of it holds. For fresh seeds, which no
 * golden was recorded for.
 */
export function controllerFuzzProblems(seed: number, steps: number, extended: boolean): string[] {
  const problems: string[] = [];
  const probe: ControllerFuzzProbe = { errors: [] };
  const digests = controllerFuzz(seed, steps, extended, probe);
  if (JSON.stringify(controllerFuzz(seed, steps, extended)) !== JSON.stringify(digests)) {
    problems.push("a second run of the same seed differs");
  }
  for (const error of probe.errors) {
    if (!(error instanceof Error) || error.constructor !== Error) {
      problems.push(`an edit threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
    }
  }
  const controller = probe.controller!;
  const end = JSON.stringify([treeAndTranslations(controller), controller.canRedo()]);
  let undone = 0;
  try {
    while (controller.canUndo() && undone < 10_000) {
      controller.undo();
      undone += 1;
    }
  } catch (error) {
    return [
      ...problems,
      `undo ${undone + 1} of the history threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`
    ];
  }
  if (treeAndTranslations(controller) !== probe.start) {
    problems.push(`${undone} steps undone do not give back the start of the run`);
  }
  try {
    for (let step = 0; step < undone; step += 1) {
      controller.redo();
    }
  } catch (error) {
    return [
      ...problems,
      `redo of the history threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`
    ];
  }
  if (JSON.stringify([treeAndTranslations(controller), controller.canRedo()]) !== end) {
    problems.push(`${undone} steps undone and redone do not give back the end of the run`);
  }
  return problems;
}
