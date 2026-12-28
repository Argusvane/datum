import { describe, expect, it } from "vitest";

import { BuilderController } from "../../../form-engine/builder/controller/builder-controller.js";
import { renameNodeCommand } from "../../../form-engine/builder/controller/controller-commands.js";
import type { ControllerInternals } from "../../../form-engine/builder/controller/controller-internals.js";
import { copyOf } from "../../../form-engine/builder/controller/controller-inserts.js";
import { renameLayoutLanguage } from "../../../form-engine/builder/controller/controller-languages.js";
import { repointRules as repointRulePaths } from "../../../form-engine/builder/references/rewrite-rules.js";
import { followCopy } from "../../../form-engine/builder/journey-designer/journey-designer.js";
import { treeFromJourney } from "../../../form-engine/builder/journey-designer/journey-tree.js";
import { validateJourneyShape, type Journey } from "../../../form-engine/core/schema/journey.js";
import type { ComponentNode, FormDefinition } from "../../../form-engine/core/schema/types.js";
import { ComponentTree } from "../../../form-engine/core/tree/component-tree.js";
import { withRowKeyReadsMasked } from "./fixed-kinds.js";
import { generatedDefinitions, idsOf, repositoryDefinitions, rng } from "./fixtures.js";
import { FRESH_SEED, reportSeedOnFailure, seeded, seedFor } from "../../fuzz-seed.js";
import {
  copyOf as legacyCopyOf,
  followCopy as legacyFollowCopy,
  renameLayoutLanguage as legacyRenameLayoutLanguage,
  renameNodeCommand as legacyRenameNodeCommand,
  repointRulePaths as legacyRepointRulePaths
} from "./legacy/controller-follows-legacy.js";

/**
 * The copies, a component's re-seating and a language's rename on the reference index against the
 * code they replaced, over every fixture definition: a duplicate of every component (a section
 * with its rows and rules, a field read by others' rules), every node of every journey's designer
 * tree copied as its designer copies it, a seeded sequence of renames re-seated in a tree with
 * Undo and Redo between them, and the PDF layouts' document language renamed from and to every
 * code. Each is the same as before, byte for byte, and the same object where it was.
 */

const GENERATED = 300;

function definitions(): Array<{ name: string; definition: FormDefinition }> {
  return [...repositoryDefinitions(), ...generatedDefinitions(GENERATED)];
}

function internalsOf(controller: BuilderController): ControllerInternals {
  return (controller as unknown as { internals: ControllerInternals }).internals;
}

function find(root: ComponentNode, id: string): ComponentNode | undefined {
  if (root.id === id) {
    return root;
  }
  for (const group of Object.values(root.children ?? {})) {
    for (const child of Array.isArray(group) ? group : []) {
      const found = find(child, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

reportSeedOnFailure(import.meta.url);

/**
 * The fewest copies or moves a suite must make, so a fixture set that quietly shrank fails. The
 * fixed seeds make over 3000; a fresh seed's generated forms vary in size (DATUM_FUZZ_SEED=4242
 * makes 2612 with one run), so it is held to fewer.
 */
const OPERATIONS_FLOOR = FRESH_SEED ? 2000 : 3000;

describe(seeded("the copies and re-seats on the reference index copy as before"), () => {
  const all = definitions();

  it("copyOf and repointRulePaths: a duplicate of every component of every fixture", () => {
    let operations = 0;
    let repointed = 0;
    for (const { name, definition } of all) {
      let controller: BuilderController;
      try {
        controller = new BuilderController({ initialRoot: definition.root });
      } catch {
        continue;
      }
      const internals = internalsOf(controller);
      const root = controller.snapshot();
      for (const id of idsOf(root).slice(1)) {
        const original = find(root, id)!;
        const copied = copyOf(internals, original);
        const before = legacyCopyOf(internals, original);
        // The copy's reads of its rows' keys follow the copy's keys now (#59; fixed-kinds.ts): masked on both sides.
        const copies = new Set(copied?.renames.values());
        expect(
          JSON.stringify(copied && { node: withRowKeyReadsMasked(copied.node, copies), renames: [...copied.renames] }),
          `${name}: ${id}`
        ).toBe(
          JSON.stringify(before && { node: withRowKeyReadsMasked(before.node, copies), renames: [...before.renames] })
        );
        if (copied && original.rules) {
          const rules = repointRulePaths(original.rules, copied.renames);
          expect(JSON.stringify(rules), `${name}: ${id}`).toBe(
            JSON.stringify(legacyRepointRulePaths(original.rules, copied.renames))
          );
          repointed += JSON.stringify(rules) === JSON.stringify(original.rules) ? 0 : 1;
        }
        operations += 1;
      }
    }
    expect(operations).toBeGreaterThan(OPERATIONS_FLOOR);
    expect(repointed).toBeGreaterThan(200);
  });

  it("followCopy: every node of every journey's designer tree, copied as its designer copies it", () => {
    let operations = 0;
    let repointed = 0;
    for (const { name, definition } of all) {
      const journeys = (definition.journey as { journeys?: unknown } | undefined)?.journeys;
      for (const journey of Array.isArray(journeys) ? (journeys as Journey[]) : []) {
        if (validateJourneyShape(journey).length > 0) {
          continue;
        }
        const tree = treeFromJourney(journey, { formIds: idsOf(definition.root) });
        // A worked-out value reads the page's own fields: now and then one of the tree's own nodes, by its id.
        const r = rng(seedFor(operations + 61));
        const own = idsOf(tree).filter((id) => /^own_/.test(id));
        for (const id of own) {
          const node = find(tree, id)!;
          if (node.type === "journey-value" && r.chance(0.7)) {
            const read = r.pick(own);
            (node.configuration as Record<string, unknown>).value = r.pick([
              `${read} + 1`,
              { kind: "path", path: `${read}.x` },
              { formula: `${read} > 2` },
              read
            ]);
          }
        }
        let controller: BuilderController;
        try {
          controller = new BuilderController({ initialRoot: tree });
        } catch {
          continue;
        }
        const internals = internalsOf(controller);
        const taken = new Set([...idsOf(tree), ...idsOf(definition.root), "p0_0-2"]);
        for (const id of idsOf(tree).slice(1)) {
          const copied = copyOf(internals, find(tree, id)!);
          if (!copied) {
            continue;
          }
          const node = structuredClone(copied.node);
          const legacy = structuredClone(copied.node);
          const takenNow = new Set(taken);
          const takenBefore = new Set(taken);
          followCopy(node, copied.renames, takenNow);
          legacyFollowCopy(legacy, copied.renames, takenBefore);
          expect(JSON.stringify([node, [...takenNow]]), `${name}: ${journey.id} ${id}`).toBe(
            JSON.stringify([legacy, [...takenBefore]])
          );
          repointed += JSON.stringify(node) === JSON.stringify(copied.node) ? 0 : 1;
          operations += 1;
        }
      }
    }
    expect(operations).toBeGreaterThan(OPERATIONS_FLOOR);
    expect(repointed).toBeGreaterThan(300);
  });

  it("renameNodeCommand: a seeded sequence of re-seats in every fixture's tree, with Undo and Redo", () => {
    let operations = 0;
    let holders = 0;
    all.forEach(({ name, definition }, at) => {
      let current: ComponentTree;
      let legacy: ComponentTree;
      try {
        // Each its own copy: a tree shares its nodes' parts with what it was made from.
        current = new ComponentTree(structuredClone(definition.root));
        legacy = new ComponentTree(structuredClone(definition.root));
      } catch {
        return;
      }
      const r = rng(seedFor(at + 41));
      const done: Array<[ReturnType<typeof renameNodeCommand>, ReturnType<typeof renameNodeCommand>]> = [];
      const same = (label: string): void => {
        expect(JSON.stringify(current.getRoot()), `${name} ${label}`).toBe(JSON.stringify(legacy.getRoot()));
        operations += 1;
      };
      for (let step = 0; step < 12; step += 1) {
        const ids = idsOf(current.getRoot()).slice(1);
        if (ids.length === 0) {
          break;
        }
        const choice = r.int(4);
        if (choice === 0 && done.length > 0) {
          const [a, b] = done.pop()!;
          a.undo();
          b.undo();
          same(`undo ${step}`);
          // And again, as a Redo runs it.
          a.execute();
          b.execute();
          same(`redo ${step}`);
          done.push([a, b]);
          continue;
        }
        const from = r.pick(ids);
        // Another component's id now and then, as a section's row fields may name it twice.
        const to = r.chance(0.1) ? r.pick(ids) : `${from}_${r.int(9)}`;
        const a = renameNodeCommand(current, from, to);
        const b = legacyRenameNodeCommand(legacy, from, to);
        let thrown: unknown;
        let was: unknown;
        try {
          a.execute();
        } catch (error) {
          thrown = (error as Error).message;
        }
        try {
          b.execute();
        } catch (error) {
          was = (error as Error).message;
        }
        expect(thrown, `${name} step ${step}`).toBe(was);
        holders += JSON.stringify(current.getRoot()).split(`"${to}"`).length > 2 ? 1 : 0;
        same(`step ${step}`);
        if (thrown === undefined) {
          done.push([a, b]);
        }
      }
      // Every re-seat taken back, newest first.
      while (done.length > 0) {
        const [a, b] = done.pop()!;
        a.undo();
        b.undo();
        same("unwound");
      }
    });
    expect(operations).toBeGreaterThan(4000);
    expect(holders).toBeGreaterThan(50);
  });

  it("renameLayoutLanguage: the layouts' document language renamed from and to every code", () => {
    let operations = 0;
    let renamed = 0;
    all.forEach(({ name, definition }, at) => {
      const r = rng(seedFor(at + 53));
      const pdf = structuredClone(definition.pdf) as { layouts?: Array<Record<string, unknown>> } | undefined;
      // Each layout's language now and then another code, or none, or not a code at all.
      for (const layout of pdf?.layouts ?? []) {
        if (r.chance(0.6)) {
          layout.accessibility = r.chance(0.8)
            ? { ...(layout.accessibility as object), lang: r.pick(["en", "fr", "fr-CA", "de"]) }
            : r.pick([{ lang: 3 }, "fr", null]);
        }
      }
      for (const block of [
        pdf,
        definition.pdf,
        undefined,
        { layouts: "none" },
        { layouts: [null, "x", { accessibility: { lang: "fr" } }] }
      ]) {
        for (const from of ["en", "fr", "fr-CA", "de", ""]) {
          const to = r.pick(["en", "fr", "pt-BR", from]);
          const next = renameLayoutLanguage(block, from, to);
          const before = legacyRenameLayoutLanguage(block, from, to);
          expect(JSON.stringify(next), `${name} ${from} → ${to}`).toBe(JSON.stringify(before));
          if (before === block) {
            expect(next, `${name} ${from} → ${to}`).toBe(block);
          }
          renamed += before === block ? 0 : 1;
          operations += 1;
        }
      }
    });
    expect(operations).toBeGreaterThan(8000);
    expect(renamed).toBeGreaterThan(300);
  });
});
