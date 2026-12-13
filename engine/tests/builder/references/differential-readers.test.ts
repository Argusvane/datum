import { describe, expect, it } from "vitest";

import { dependentsOf, withoutDependents } from "../../../form-engine/builder/controller/dependents.js";
import { missingLayoutBindings } from "../../../form-engine/builder/pdf-designer/layout-bindings.js";
import type { ComponentNode, FormDefinition } from "../../../form-engine/core/schema/types.js";
import {
  withoutJourneyConditionsDeleteReadsNow,
  withoutPdfExpressions,
  withoutPdfFieldBindings,
  withoutPdfFieldBindingsIdAndPath,
  withoutPrintSlots
} from "./fixed-kinds.js";
import { generatedDefinitions, idsOf, repositoryDefinitions } from "./fixtures.js";
import { reportSeedOnFailure, seeded } from "../../fuzz-seed.js";
import {
  dependentsOf as legacyDependentsOf,
  withoutDependents as legacyWithoutDependents
} from "./legacy/dependents-legacy.js";
import { missingLayoutBindings as legacyMissingLayoutBindings } from "./legacy/layout-bindings-legacy.js";

/**
 * The readers moved onto the reference index against the code they replaced: for every fixture
 * definition and every component in it, what a delete lists, what "Also remove references"
 * leaves, and the layouts' bindings the form lacks once the component is gone, are the same as
 * before, to the byte and to the identity of what was left untouched.
 */

const GENERATED = 400;

function definitions(): Array<{ name: string; definition: FormDefinition }> {
  return [...repositoryDefinitions(), ...generatedDefinitions(GENERATED)];
}

/** `root` without the component `id`. */
function without(root: ComponentNode, id: string): ComponentNode {
  const copy = structuredClone(root);
  const visit = (node: ComponentNode): void => {
    for (const [slot, group] of Object.entries(node.children ?? {})) {
      if (Array.isArray(group)) {
        node.children![slot] = group.filter((child) => child.id !== id);
        node.children![slot]!.forEach(visit);
      }
    }
  };
  visit(copy);
  return copy;
}

reportSeedOnFailure(import.meta.url);

describe(seeded("the readers on the reference index read as before"), () => {
  const all = definitions();

  it("finds the repository's fixtures", () => {
    expect(repositoryDefinitions().length).toBeGreaterThan(20);
  });

  it("holds more than a thousand components across the fixtures", () => {
    expect(all.reduce((count, { definition }) => count + idsOf(definition.root).length, 0)).toBeGreaterThan(1000);
  });

  // One test per fixture: each compares every component of one definition, so no single test carries the whole
  // corpus (some five thousand deletes, each read twice) against the test timeout on a busy machine.
  it.each(all)("dependentsOf and withoutDependents, for every component of $name", ({ name, definition }) => {
    // The journey conditions a delete now reads as the journeys do, and the text blocks' expressions, the Check
    // answers labels and the print header and footer it now lists and clears, are out of the comparison (fixed-kinds.ts),
    // and so is a field binding that is one component's id and another's value path, which a delete now reads as the id alone.
    const pdf = withoutPdfFieldBindingsIdAndPath(withoutPdfExpressions(definition.pdf), definition.root);
    const source = {
      root: withoutPrintSlots(definition.root),
      journey: withoutJourneyConditionsDeleteReadsNow(definition.journey),
      pdf
    };
    for (const id of idsOf(definition.root)) {
      expect(dependentsOf(source, id), `${name}: ${id}`).toEqual(legacyDependentsOf(source, id));
      const next = withoutDependents(source, id);
      const before = legacyWithoutDependents(source, id);
      expect(JSON.stringify(next), `${name}: ${id}`).toBe(JSON.stringify(before));
      expect(Object.keys(next), `${name}: ${id}`).toEqual(Object.keys(before));
    }
  });

  it("missingLayoutBindings, for every fixture as it is and with each component gone", () => {
    let checks = 0;
    for (const { name, definition: whole } of all) {
      // A field's binding now resolves by value path too, as the renderer resolves it (fixed-kinds.ts): out of the comparison.
      const definition = { ...whole, pdf: withoutPdfFieldBindings(whole.pdf) };
      expect(missingLayoutBindings(definition.root, definition.pdf), name).toEqual(
        legacyMissingLayoutBindings(definition.root, definition.pdf)
      );
      checks += 1;
      if (!definition.pdf) {
        continue;
      }
      for (const id of idsOf(definition.root).slice(1)) {
        const root = without(definition.root, id);
        expect(missingLayoutBindings(root, definition.pdf), `${name}: ${id}`).toEqual(
          legacyMissingLayoutBindings(root, definition.pdf)
        );
        checks += 1;
      }
    }
    expect(checks).toBeGreaterThan(1000);
  });
});
