/**
 * A seeded run of random edits through the builder's controller, with the follow-ups the
 * `<datum-form-builder>` shell makes on each change (the PDF layouts' and the journeys' blocks
 * through `renamePdfLayoutConditions` and `renameReferencesInConfiguration`, the scenarios
 * through `renameInTests` and `moveValuePathsInTests`), recorded step by step: the tree, the
 * translations, the blocks, the scenarios and every announcement of the change events. Each
 * step's record is reduced to a digest, so a run on one version of the code can be compared with
 * a run on another, byte for byte, by its digests alone.
 *
 * Uses the public names only, so the same run goes through the code as it was before the
 * reference index and as it is now.
 */
import { createHash } from "node:crypto";

import { BuilderController, type BuilderChangeEvent } from "../../form-engine/builder/controller/builder-controller.js";
import { moveValuePathsInTests, renameInTests } from "../../form-engine/builder/form-tests/tests-rename.js";
import { pluckKeyMovesOf, type ValuePathMove } from "../../form-engine/builder/formula/rename.js";
import { renameReferencesInConfiguration } from "../../form-engine/builder/journey-designer/journey-config-rename.js";
import { renamePdfLayoutConditions } from "../../form-engine/builder/pdf-designer/layout-conditions.js";
import type { OutsideDocument } from "../../form-engine/core/localization/locale-documents.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { standardFieldCapabilities } from "../../form-engine/registry/capabilities/field-capabilities.js";
import { generatedDefinition, idsOf, rng } from "./fixtures.js";

const holder = (type: string): ComponentDefinition => ({
  type,
  version: "1.0.0",
  createDefault: () => ({ id: type, type, configuration: {}, children: { content: [] } }),
  capabilities: [],
  children: { slots: [{ id: "content", multiple: true }] }
});
const field = (type: string): ComponentDefinition => ({ type, version: "1.0.0", createDefault: () => ({ id: type, type, configuration: {} }), capabilities: standardFieldCapabilities() });
const DEFINITIONS: ComponentDefinition[] = [holder("form"), holder("group"), holder("container"), holder("repeatingSection"), holder("dataGrid"), field("text"), field("number"), field("select")];

const NAMES = ["amount", "total", "name", "items", "lines", "sku", "code", "row", "page", "and", "x1", "qty", "address", "city", "note"];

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

/** The digests of one seeded run, one per step, the starting state first. */
export function controllerFuzz(seed: number, steps: number): string[] {
  const definition = generatedDefinition(seed);
  const r = rng(seed * 7919 + 17);
  const held: Record<string, { value: unknown }> = { journeys: { value: definition.journey }, pdf: { value: definition.pdf } };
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
  const heard: unknown[] = [];
  const followPdf = (from: string, to: string, moves: readonly ValuePathMove[] | undefined): void => {
    if (held.pdf!.value === undefined) {
      return;
    }
    const followed = renamePdfLayoutConditions(held.pdf!.value as never, from, to, moves !== undefined && moves.length > 0 ? [...moves] : undefined);
    heard.push({ pdf: followed.renamed, unparsed: followed.unparsed });
    held.pdf!.value = followed.configuration;
  };
  ctrl.on("change", (event: BuilderChangeEvent) => {
    heard.push({ renamed: event.renamed, renameStepped: event.renameStepped, historyStep: event.historyStep, dataMoved: event.dataMoved, renamedIds: event.renamedIds });
    const root = ctrl.snapshot();
    const rename = event.renamed ?? event.renameStepped;
    if (rename && rename.from !== rename.to) {
      const dataPath = event.renamed?.dataPath;
      followPdf(rename.from, rename.to, dataPath ? [dataPath] : undefined);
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
      tests = moveValuePathsInTests(tests, event.dataMoved, [], pluckKeyMovesOf(root, event.dataMoved)) ?? tests;
    }
  });
  const digest = (): string =>
    createHash("sha256")
      .update(
        JSON.stringify({
          root: ctrl.snapshot(),
          drafts: idsOf(ctrl.snapshot()).map((id) => (ctrl.hasPendingChanges(id) ? [id, ctrl.draftRules(id) ?? null] : null)),
          translations: ctrl.translations(),
          journeys: held.journeys!.value,
          pdf: held.pdf!.value,
          tests,
          heard,
          notes: ctrl.renameNotes()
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
      switch (r.int(9)) {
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
        default: {
          // A draft left open over a rename of another component.
          const other = r.pick(ids);
          ctrl.setDraftRules(other, { requiredWhen: `${id} = 1` } as never);
          ctrl.renameId(id, r.pick(NAMES) + `_${r.int(9)}`);
          break;
        }
      }
    } catch (error) {
      heard.push({ error: error instanceof Error ? error.message : String(error) });
    }
    out.push(digest());
  }
  return out;
}
