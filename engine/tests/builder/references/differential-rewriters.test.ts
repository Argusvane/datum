import { describe, expect, it } from "vitest";

import {
  renameEntry,
  renameJourneyReferences,
  renameReferencesInConfiguration
} from "../../../form-engine/builder/journey-designer/journey-config-rename.js";
import { pluckKeyMovesOf, rowKeyMoveOf, type ValuePathMove } from "../../../form-engine/builder/formula/rename.js";
import { renamePdfLayoutConditions } from "../../../form-engine/builder/pdf-designer/layout-conditions.js";
import { moveRowKeysInRules, renameRules, ruleHolders } from "../../../form-engine/builder/references/rewrite-rules.js";
import { moveReviewLabelReferences } from "../../../form-engine/builder/references/rewrite-translations.js";
import {
  moveValuePathsInTests,
  renameInTests,
  renameLocaleInTests,
  testsNamingLocale
} from "../../../form-engine/builder/form-tests/tests-rename.js";
import { buildRowCollections } from "../../../form-engine/core/tree/data-scope.js";
import type { Journey } from "../../../form-engine/core/schema/journey.js";
import type { FormDefinition } from "../../../form-engine/core/schema/types.js";
import { generatedDefinitions, withoutRendererPlaceholders, idsOf, repositoryDefinitions, rng } from "./fixtures.js";
import { FRESH_SEED, reportSeedOnFailure, seeded, seedFor } from "../../fuzz-seed.js";
import {
  renameEntry as legacyRenameEntry,
  renameJourneyReferences as legacyRenameJourneyReferences,
  renameReferencesInConfiguration as legacyRenameReferencesInConfiguration
} from "./legacy/journey-rename-legacy.js";
import { renamePdfLayoutConditions as legacyRenamePdfLayoutConditions } from "./legacy/pdf-rename-legacy.js";
import {
  moveRowKeysInRules as legacyMoveRowKeysInRules,
  renameRules as legacyRenameRules
} from "./legacy/rules-rename-legacy.js";
import { moveReviewLabelTexts as legacyMoveReviewLabelTexts } from "./legacy/review-labels-legacy.js";
import {
  moveValuePathsInTests as legacyMoveValuePathsInTests,
  renameInTests as legacyRenameInTests,
  renameLocaleInTests as legacyRenameLocaleInTests,
  testsNamingLocale as legacyTestsNamingLocale
} from "./legacy/tests-rename-legacy.js";
import { withoutRefusedJourneys, withoutScopedJourneyConditions } from "./fixed-kinds.js";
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
  return [...repositoryDefinitions(), ...generatedDefinitions(GENERATED)];
}

reportSeedOnFailure(import.meta.url);

/**
 * The fewest copies or moves a suite must make, so a fixture set that quietly shrank fails. The
 * fixed seeds make over 3000; a fresh seed's generated forms vary in size (DATUM_FUZZ_SEED=4242
 * makes 2612 with one run), so it is held to fewer.
 */
const OPERATIONS_FLOOR = FRESH_SEED ? 2000 : 3000;

describe(seeded("the rewriters on the reference index rewrite as before"), () => {
  const all = definitions();

  it(`renamePdfLayoutConditions: ${STEPS} renames and moves of data per definition`, () => {
    let operations = 0;
    all.forEach(({ name, definition }, at) => {
      if (!definition.pdf) {
        return;
      }
      const r = rng(seedFor(at + 1));
      const root = structuredClone(definition.root);
      let current = definition.pdf;
      let legacy = definition.pdf;
      for (let step = 0; step < STEPS; step += 1) {
        const op = nextOp(root, r);
        if (!op) {
          break;
        }
        const [from, to, dataPath] =
          op.kind === "rename" ? [op.from, op.to, op.dataPath ? [op.dataPath] : undefined] : ["", "", op.moves];
        const next = renamePdfLayoutConditions(current, from, to, dataPath);
        const before = legacyRenamePdfLayoutConditions(legacy, from, to, dataPath);
        expect(JSON.stringify(next), `${name} step ${step}`).toBe(JSON.stringify(before));
        expect(next.configuration === current, `${name} step ${step}`).toBe(before.configuration === legacy);
        // A rename can make a placeholder spell a renderer's name (a field renamed `row` or `page`),
        // which the two read differently by design (#92): out of both before the next edit.
        current = withoutRendererPlaceholders(next.configuration);
        legacy = withoutRendererPlaceholders(before.configuration);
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
      const r = rng(seedFor(at + 7));
      const root = structuredClone(definition.root);
      // A condition's scoped read is no longer followed in a formula, and a journey the reader refuses is now
      // followed (fixed-kinds.ts): both out of the comparison.
      const journeys = withoutRefusedJourneys(withoutScopedJourneyConditions(definition.journey));
      let current = journeys;
      let legacy = journeys;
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
        for (const journey of ((current as { journeys?: unknown[] } | undefined)?.journeys ?? []) as Array<
          Journey | null | undefined
        >) {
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

  it(`renameRules and the rules' row-key and pluck moves: ${STEPS} renames and moves of data per definition`, () => {
    let operations = 0;
    all.forEach(({ name, definition }, at) => {
      const r = rng(seedFor(at + 13));
      const root = structuredClone(definition.root);
      for (let step = 0; step < STEPS; step += 1) {
        const op = nextOp(root, r);
        if (!op) {
          break;
        }
        let moves: ValuePathMove[] = [];
        if (op.kind === "move") {
          moves = op.moves;
        } else if (op.dataPath) {
          moves = [op.dataPath];
        }
        const keysByCollection = new Map<string, Array<{ from: string; to: string }>>();
        for (const move of moves) {
          const row = rowKeyMoveOf(move);
          if (row) {
            keysByCollection.set(row.collection, [
              ...(keysByCollection.get(row.collection) ?? []),
              { from: row.from, to: row.to }
            ]);
          }
        }
        const rows = buildRowCollections(root);
        const plucked = pluckKeyMovesOf(root, moves);
        // Each holder's rules move, then (for a rename) follow the id, as the controller makes them.
        for (const { node, rules } of ruleHolders(root)) {
          const collection = rows.get(node.id);
          const keys = collection === undefined ? undefined : keysByCollection.get(collection);
          const moved = !keys && plucked.length === 0 ? rules : moveRowKeysInRules(rules, keys, plucked);
          const legacyMoved = legacyMoveRowKeysInRules(rules, keys, plucked);
          expect(JSON.stringify(moved), `${name} step ${step}`).toBe(JSON.stringify(legacyMoved));
          let next = moved;
          if (op.kind === "rename") {
            const renamed = renameRules(moved, op.from, op.to);
            const before = legacyRenameRules(moved, op.from, op.to);
            expect(JSON.stringify(renamed), `${name} step ${step}`).toBe(JSON.stringify(before));
            expect(renamed.rules === moved).toBe(before.rules === moved);
            next = renamed.rules;
          }
          node.rules = next;
          operations += 1;
        }
      }
    });
    expect(operations).toBeGreaterThan(5000);
  });

  it("moveReviewLabelTexts: every component of every fixture with translations, renamed", () => {
    let operations = 0;
    all.forEach(({ name, definition }, at) => {
      if (!definition.translations) {
        return;
      }
      const r = rng(seedFor(at + 19));
      let current = definition.translations;
      let legacy = definition.translations;
      for (const id of idsOf(definition.root)) {
        const to = r.chance(0.2) ? r.pick(idsOf(definition.root)) : `${id}_${r.int(9)}`;
        const renamed: unknown[] = [];
        const was: unknown[] = [];
        const next = moveReviewLabelReferences(current, id, to, renamed as never);
        const before = legacyMoveReviewLabelTexts(legacy, id, to, was as never);
        expect(JSON.stringify([next, renamed]), `${name}: ${id}`).toBe(JSON.stringify([before, was]));
        current = next;
        legacy = before;
        operations += 1;
      }
    });
    expect(operations).toBeGreaterThan(OPERATIONS_FLOOR);
  });

  it(`renameInTests, moveValuePathsInTests and the locale's: ${STEPS} edits per definition with scenarios`, () => {
    let operations = 0;
    all.forEach(({ name, definition }, at) => {
      if (!definition.tests) {
        return;
      }
      const r = rng(seedFor(at + 23));
      const root = structuredClone(definition.root);
      const pages = (
        (definition.journey as { journeys?: Array<{ id: string; pages: Array<{ id: string }> }> } | undefined)
          ?.journeys ?? []
      ).flatMap((journey) => journey.pages.map((page) => [journey.id, page.id] as const));
      let current = definition.tests;
      let legacy = definition.tests;
      const same = (next: unknown, before: unknown, label: string): void => {
        expect(JSON.stringify(next ?? null), `${name} ${label}`).toBe(JSON.stringify(before ?? null));
        operations += 1;
      };
      for (let step = 0; step < STEPS; step += 1) {
        const op = nextOp(root, r);
        if (!op) {
          break;
        }
        let next;
        let before;
        if (op.kind === "rename") {
          const pluckKeys = op.dataPath ? pluckKeyMovesOf(root, [op.dataPath]) : [];
          const keyed = pluckKeys.length > 0 ? { pluckKeys } : {};
          const options = r.chance(0.3) ? { formulaReadsOnly: true } : keyed;
          next = renameInTests(current, op.from, op.to, [], options);
          before = legacyRenameInTests(legacy, op.from, op.to, [], options);
        } else {
          const pluckKeys = pluckKeyMovesOf(root, op.moves);
          next = moveValuePathsInTests(current, op.moves, [], pluckKeys);
          before = legacyMoveValuePathsInTests(legacy, op.moves, [], pluckKeys);
        }
        same(next, before, `step ${step}`);
        current = next ?? current;
        legacy = before ?? legacy;
        // A page's or a journey's rename, and a language's.
        if (pages.length > 0) {
          const [journeyId, pageId] = r.pick(pages);
          const to = r.chance(0.2) ? "not an id!" : `${pageId}_${r.int(9)}`;
          const options = {
            kind: "page" as const,
            ...(r.chance(0.6) ? { journeyId } : {}),
            ...(r.chance(0.5) ? { defaultJourneyId: r.pick(pages)[0] } : {})
          };
          next = renameInTests(current, pageId, to, [], options);
          before = legacyRenameInTests(legacy, pageId, to, [], options);
          same(next, before, `page step ${step}`);
          next = renameInTests(current, journeyId, `${journeyId}2`, [], { kind: "journey" });
          before = legacyRenameInTests(legacy, journeyId, `${journeyId}2`, [], { kind: "journey" });
          same(next, before, `journey step ${step}`);
        }
        const locale = r.pick(["fr", "en", "fr-CA", "es"]);
        same(testsNamingLocale(current, locale), legacyTestsNamingLocale(legacy, locale), `locale count step ${step}`);
        const code = r.pick(["de", "fr", "pt-BR", 'x"y']);
        same(
          renameLocaleInTests(current, locale, code, []),
          legacyRenameLocaleInTests(legacy, locale, code, []),
          `locale step ${step}`
        );
      }
    });
    expect(operations).toBeGreaterThan(OPERATIONS_FLOOR);
  });
});
