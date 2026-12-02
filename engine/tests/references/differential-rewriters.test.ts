import { describe, expect, it } from "vitest";

import { renameEntry, renameJourneyReferences, renameReferencesInConfiguration } from "../../form-engine/builder/journey-designer/journey-config-rename.js";
import { renamePdfLayoutConditions } from "../../form-engine/builder/pdf-designer/layout-conditions.js";
import type { Journey } from "../../form-engine/core/schema/journey.js";
import type { FormDefinition } from "../../form-engine/core/schema/types.js";
import { generatedDefinition, repositoryDefinitions, rng } from "./fixtures.js";
import { renameEntry as legacyRenameEntry, renameJourneyReferences as legacyRenameJourneyReferences, renameReferencesInConfiguration as legacyRenameReferencesInConfiguration } from "./legacy/journey-rename-legacy.js";
import { renamePdfLayoutConditions as legacyRenamePdfLayoutConditions } from "./legacy/pdf-rename-legacy.js";
import { nextOp } from "./rewrite-ops.js";

/**
 * Each document's rewriter on the reference index against the code it replaced, over seeded
 * sequences of renames and moves of data on every fixture definition: after every edit the
 * rewritten document, and what the rewriter reports, are the same, byte for byte, and each
 * sequence carries on from what the last edit left.
 */

const GENERATED = 300;
const STEPS = 12;

function definitions(): Array<{ name: string; definition: FormDefinition }> {
  return [...repositoryDefinitions(), ...Array.from({ length: GENERATED }, (_, seed) => ({ name: `generated #${seed}`, definition: generatedDefinition(seed + 1) }))];
}

describe("the rewriters on the reference index rewrite as before", () => {
  const all = definitions();

  it(`renamePdfLayoutConditions: ${STEPS} renames and moves of data per definition`, () => {
    let operations = 0;
    all.forEach(({ name, definition }, at) => {
      if (!definition.pdf) {
        return;
      }
      const r = rng(at + 1);
      const root = structuredClone(definition.root);
      let current = definition.pdf;
      let legacy = definition.pdf;
      for (let step = 0; step < STEPS; step += 1) {
        const op = nextOp(root, r);
        if (!op) {
          break;
        }
        const [from, to, dataPath] = op.kind === "rename" ? [op.from, op.to, op.dataPath ? [op.dataPath] : undefined] : ["", "", op.moves];
        const next = renamePdfLayoutConditions(current, from, to, dataPath);
        const before = legacyRenamePdfLayoutConditions(legacy, from, to, dataPath);
        expect(JSON.stringify(next), `${name} step ${step}`).toBe(JSON.stringify(before));
        expect(next.configuration === current, `${name} step ${step}`).toBe(before.configuration === legacy);
        current = next.configuration;
        legacy = before.configuration;
        operations += 1;
      }
    });
    expect(operations).toBeGreaterThan(2000);
  });

  it(`renameReferencesInConfiguration, renameJourneyReferences and renameEntry: ${STEPS} renames per definition`, () => {
    let operations = 0;
    all.forEach(({ name, definition }, at) => {
      if (!definition.journey) {
        return;
      }
      const r = rng(at + 7);
      const root = structuredClone(definition.root);
      let current = definition.journey;
      let legacy = definition.journey;
      for (let step = 0; step < STEPS; step += 1) {
        const op = nextOp(root, r);
        if (!op) {
          break;
        }
        // A rename to the same id is no rename: every caller passes it by before it reaches an entry.
        if (op.kind !== "rename" || op.from === op.to) {
          continue;
        }
        const next = renameReferencesInConfiguration(current, op.from, op.to);
        const before = legacyRenameReferencesInConfiguration(legacy, op.from, op.to);
        expect(JSON.stringify(next), `${name} step ${step}`).toBe(JSON.stringify(before));
        expect(next === current, `${name} step ${step}`).toBe(before === legacy);
        // Every journey and every entry on its own, whether or not the reader would accept it.
        for (const journey of ((current as { journeys?: unknown[] } | undefined)?.journeys ?? []) as Journey[]) {
          if (!Array.isArray(journey?.pages)) {
            continue;
          }
          const one = renameJourneyReferences(journey, op.from, op.to);
          const was = legacyRenameJourneyReferences(journey, op.from, op.to);
          expect(JSON.stringify(one), `${name} step ${step}`).toBe(JSON.stringify(was));
          expect(one === journey).toBe(was === journey);
          for (const page of journey.pages) {
            for (const entry of page.components ?? []) {
              const renamed = renameEntry(entry, op.from, op.to);
              const old = legacyRenameEntry(entry, op.from, op.to);
              expect(JSON.stringify(renamed), `${name} step ${step}`).toBe(JSON.stringify(old));
              expect(renamed === entry).toBe(old === entry);
              operations += 1;
            }
          }
        }
        current = next!;
        legacy = before!;
        operations += 1;
      }
    });
    expect(operations).toBeGreaterThan(2000);
  });
});
