import { describe, expect, it } from "vitest";

import { renamePdfLayoutConditions } from "../../form-engine/builder/pdf-designer/layout-conditions.js";
import type { FormDefinition } from "../../form-engine/core/schema/types.js";
import { generatedDefinition, repositoryDefinitions, rng } from "./fixtures.js";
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
});
