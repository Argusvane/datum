import { describe, expect, it } from "vitest";

import { BuilderController } from "../../../form-engine/builder/controller/builder-controller.js";
import {
  journeyRenameEdits,
  journeyTreeRenames
} from "../../../form-engine/builder/journey-designer/journey-references.js";
import { treeFromJourney } from "../../../form-engine/builder/journey-designer/journey-tree.js";
import { followRenameInLayoutTree } from "../../../form-engine/builder/pdf-designer/layout-conditions.js";
import { followRenameInTemplateTree } from "../../../form-engine/builder/pdf-designer/pdf-template-designer.js";
import { validateJourneyShape, type Journey } from "../../../form-engine/core/schema/journey.js";
import type { ComponentNode, FormDefinition } from "../../../form-engine/core/schema/types.js";
import { generatedDefinitions, idsOf, repositoryDefinitions, rng, type Rng } from "./fixtures.js";
import { reportSeedOnFailure, seeded, seedFor } from "../../fuzz-seed.js";
import {
  followRenameInLayoutTree as legacyFollowRenameInLayoutTree,
  followRenameInTemplateTree as legacyFollowRenameInTemplateTree,
  journeyRenameEdits as legacyJourneyRenameEdits,
  journeyTreeRenames as legacyJourneyTreeRenames
} from "./legacy/designer-trees-legacy.js";
import { isComponentIdThatIsNoId, spellsScopeWordPlaceholder, withoutScopedJourneyConditions } from "./fixed-kinds.js";
import { nextOp } from "./rewrite-ops.js";

/**
 * The open designers' followers on the reference index against the code they replaced. Every PDF
 * layout of every fixture definition is opened twice, as its designer opens it (a generated
 * layout's tree with its condition on the root, a template's widgets and areas), with the same
 * random drafts laid over both: committed values, drafted values of every kind a node may hold
 * (another id, another source kind, a clearing, a copy of the committed value), and drafts of
 * other properties. Then a seeded sequence of renames and moves of data is followed into each,
 * and after every step what the follower returns, the tree, the drafts and the history are the
 * same, byte for byte, through an Undo and a Redo of every step. A layout's sequence ends once a
 * rename has made a bare placeholder led by a scope word in it (`{{host.x}}`), which the two read
 * differently by design (fixed-kinds.ts). Every journey is opened as its designer's tree, and the
 * edits a rename makes in it are the same.
 */

const GENERATED = 300;
const STEPS = 10;

function definitions(): Array<{ name: string; definition: FormDefinition }> {
  return [...repositoryDefinitions(), ...generatedDefinitions(GENERATED)];
}

type Opened = { tree: ComponentNode; kind: "generated" | "template" };

/**
 * A layout as its designer opens it: one id per node, and the layout's condition on the root.
 * A field's or a source's component id that reads a part of the component (`amount.first`) is no
 * longer made: an open tree follows it as the renderer resolves it now (fixed-kinds.ts).
 */
function opened(layout: Record<string, unknown>, r: Rng): Opened | undefined {
  let n = 0;
  const part = (configuration: unknown): void => {
    const holder = configuration as { componentId?: unknown; source?: { componentId?: unknown } } | undefined;
    const at = holder?.source ?? holder;
    // A component id that is no id (`amount.first`) is followed as the renderer resolves it now (fixed-kinds.ts):
    // the id is left whole, and the draw that made one is kept, so the rest of the sequence is as before.
    if (typeof at?.componentId === "string") {
      r.chance(0.3);
    }
  };
  const reId = (node: ComponentNode): ComponentNode => {
    part(node.configuration);
    return {
      ...node,
      id: `n${n++}`,
      ...(node.children
        ? {
            children: Object.fromEntries(
              Object.entries(node.children).map(([slot, group]) => [
                slot,
                Array.isArray(group) ? group.map(reId) : group
              ])
            )
          }
        : {})
    };
  };
  const when = layout.when === undefined ? {} : { when: structuredClone(layout.when) };
  if (layout.kind === "generated" && layout.root && typeof layout.root === "object") {
    const root = reId(structuredClone(layout.root) as ComponentNode);
    return {
      kind: "generated",
      tree: { ...root, id: "document", configuration: { ...(root.configuration as Record<string, unknown>), ...when } }
    };
  }
  if (layout.kind !== "template") {
    return undefined;
  }
  const node = (type: string, id: string, configuration: unknown): ComponentNode => {
    const copy = structuredClone(configuration) as Record<string, unknown>;
    part(copy);
    return { id, type, configuration: copy };
  };
  const widgets = (Array.isArray(layout.fields) ? layout.fields : []).map((field: unknown, at: number) =>
    node("pdf-widget", `widget_${at}`, field)
  );
  const areas = (Array.isArray(layout.areas) ? layout.areas : []).map((area: unknown, at: number) =>
    node("pdf-area", `area_${at}`, area)
  );
  return {
    kind: "template",
    tree: {
      id: "template",
      type: "pdf-template",
      configuration: { ...when },
      children: { widgets, areas }
    } as ComponentNode
  };
}

/** A value a draft may hold at `key`, naming the form's components (`ids`) one way or another. */
function draftValue(r: Rng, key: string, ids: readonly string[], committed: unknown): unknown {
  const id = r.pick(ids);
  switch (r.int(8)) {
    case 0:
      return structuredClone(committed);
    case 1:
      return undefined;
    case 2:
      return 7;
    case 3:
      return { kind: "path", path: `${id}.x` };
    case 4:
      return key === "source"
        ? {
            kind: r.pick(["component", "path", "template", "expression", "literal"]),
            componentId: id,
            path: id,
            text: `{{${id}}}`,
            expression: `${id} + 1`
          }
        : `{{${id}}} and ${id}`;
    case 5:
      return { default: `{{${id}}}`, fr: `{{${r.pick(ids)}}}` };
    case 6:
      return { formula: `${id} > 1`, run: "both" };
    default:
      return r.pick([id, `${id} = 1`, `${id}.first`, `${id}[0].x`]);
  }
}

/** The same random drafts over every node of `controller`'s tree. */
function draft(controller: BuilderController, r: Rng, ids: readonly string[]): void {
  const visit = (node: ComponentNode): void => {
    if (r.chance(0.5)) {
      const config = (node.configuration ?? {}) as Record<string, unknown>;
      const keys = [
        "when",
        "componentId",
        "collectionPath",
        "text",
        "label",
        "expression",
        "name",
        "source",
        "source.componentId",
        "source.path",
        "source.text",
        "source.expression"
      ];
      for (let count = 1 + r.int(3); count > 0; count -= 1) {
        const key = r.pick(keys);
        const committed = key.includes(".")
          ? (config.source as Record<string, unknown> | undefined)?.[key.slice("source.".length)]
          : config[key];
        const value = draftValue(r, key, ids, committed);
        // A drafted component id that is no id is out of the comparison too (fixed-kinds.ts).
        if (!isComponentIdThatIsNoId(key, value)) {
          controller.setDraftProperty(node.id, key, value);
        }
      }
    }
    for (const group of Object.values(node.children ?? {})) {
      group.forEach(visit);
    }
  };
  visit(controller.snapshot());
}

/** What a controller holds: the tree, its drafts and whether it can step back or forward. */
function state(controller: BuilderController): string {
  const drafts = (controller as unknown as { drafts: Map<string, unknown> }).drafts;
  return JSON.stringify({
    tree: controller.snapshot(),
    drafts: [...drafts],
    undo: controller.canUndo(),
    redo: controller.canRedo()
  });
}

reportSeedOnFailure(import.meta.url);

describe(seeded("the open designers' followers on the reference index follow as before"), () => {
  const all = definitions();

  it(`followRenameInLayoutTree and followRenameInTemplateTree: every layout opened with drafts, ${STEPS} renames and moves of data`, () => {
    let operations = 0;
    let changed = 0;
    all.forEach(({ name, definition }, at) => {
      const layouts = (definition.pdf as { layouts?: unknown } | undefined)?.layouts;
      if (!Array.isArray(layouts)) {
        return;
      }
      layouts.forEach((layout: Record<string, unknown>, index) => {
        const r = rng(seedFor(at * 31 + index + 1));
        const open = opened(layout, r);
        if (!open) {
          return;
        }
        const root = structuredClone(definition.root);
        // Each its own copy: a tree shares its nodes' parts with what it was made from.
        const current = new BuilderController({ initialRoot: structuredClone(open.tree) });
        const legacy = new BuilderController({ initialRoot: structuredClone(open.tree) });
        const seed = r.int(1_000_000);
        draft(current, rng(seed), idsOf(root));
        draft(legacy, rng(seed), idsOf(root));
        expect(state(current)).toBe(state(legacy));
        for (let step = 0; step < STEPS; step += 1) {
          // A rename can make a placeholder lead with a scope word (a field renamed `host` or `row`), which
          // the two follow differently by design (fixed-kinds.ts): the sequence ends there, both still alike.
          if (spellsScopeWordPlaceholder(state(current))) {
            break;
          }
          const op = nextOp(root, r);
          if (!op) {
            break;
          }
          const [from, to, dataPath] =
            op.kind === "rename" ? [op.from, op.to, op.dataPath ? [op.dataPath] : undefined] : ["", "", op.moves];
          const options = r.chance(0.5) ? { unrecorded: true } : {};
          const label = `${name} layout ${index} step ${step}`;
          const followed = followRenameInLayoutTree(current, from, to, dataPath, options);
          const was = legacyFollowRenameInLayoutTree(legacy, from, to, dataPath, options);
          expect(followed, label).toBe(was);
          expect(state(current), label).toBe(state(legacy));
          if (open.kind === "template") {
            const template = followRenameInTemplateTree(current, from, to, dataPath, options);
            const before = legacyFollowRenameInTemplateTree(legacy, from, to, dataPath, options);
            expect(JSON.stringify(template), label).toBe(JSON.stringify(before));
            expect(state(current), label).toBe(state(legacy));
            changed += template.changed ? 1 : 0;
          }
          changed += followed ? 1 : 0;
          operations += 1;
        }
        // Every step back, and forward again.
        while (current.canUndo() || legacy.canUndo()) {
          current.undo();
          legacy.undo();
          expect(state(current), `${name} layout ${index} undo`).toBe(state(legacy));
        }
        while (current.canRedo() || legacy.canRedo()) {
          current.redo();
          legacy.redo();
          expect(state(current), `${name} layout ${index} redo`).toBe(state(legacy));
        }
      });
    });
    expect(operations).toBeGreaterThan(3000);
    expect(changed).toBeGreaterThan(500);
  });

  it("a bare placeholder led by a scope word is a field's: followed now, left by the oracle, and out of the comparison", () => {
    // The smallest case of a nightly failure: a caption reading the field `items` under `sub`, the
    // field renamed `host`, then its data moved.
    const tree: ComponentNode = {
      id: "document",
      type: "pdf-document",
      configuration: {},
      children: { body: [{ id: "n1", type: "pdf-signature", configuration: { label: "Dear {{ items.sub }}" } }] }
    };
    const current = new BuilderController({ initialRoot: structuredClone(tree) });
    const legacy = new BuilderController({ initialRoot: structuredClone(tree) });
    const caption = (controller: BuilderController): unknown =>
      (controller.snapshot().children!.body![0]!.configuration as { label: string }).label;
    // The rename: both follow it, and the sequence ends on what it made.
    expect(spellsScopeWordPlaceholder(state(current))).toBe(false);
    const rename = [{ from: "items", to: "host" }];
    expect(followRenameInLayoutTree(current, "items", "host", rename)).toBe(true);
    expect(legacyFollowRenameInLayoutTree(legacy, "items", "host", rename)).toBe(true);
    expect(caption(current)).toBe("Dear {{ host.sub }}");
    expect(state(current)).toBe(state(legacy));
    expect(spellsScopeWordPlaceholder(state(current))).toBe(true);
    // The move the comparison no longer makes: the field's placeholder follows its data, and the oracle leaves it.
    const move = [{ from: "host", to: "total" }];
    expect(followRenameInLayoutTree(current, "", "", move)).toBe(true);
    expect(legacyFollowRenameInLayoutTree(legacy, "", "", move)).toBe(false);
    expect(caption(current)).toBe("Dear {{ total.sub }}");
    expect(caption(legacy)).toBe("Dear {{ host.sub }}");
  });

  it(`journeyTreeRenames and journeyRenameEdits: every journey's designer tree, ${STEPS} renames`, () => {
    let operations = 0;
    let edits = 0;
    all.forEach(({ name, definition }, at) => {
      const journeys = (definition.journey as { journeys?: unknown } | undefined)?.journeys;
      if (!Array.isArray(journeys)) {
        return;
      }
      journeys.forEach((journey: Journey, index) => {
        if (validateJourneyShape(journey).length > 0) {
          return;
        }
        const r = rng(seedFor(at * 37 + index + 3));
        const root = structuredClone(definition.root);
        // A condition's scoped read is no longer followed in a formula (fixed-kinds.ts): out of the comparison.
        const tree = treeFromJourney(withoutScopedJourneyConditions(journey), { formIds: idsOf(root) });
        // Now and then two nodes of the journey's own under one id: the edits then rebuild the root's slots.
        if (r.chance(0.2)) {
          const own = idsOf(tree).filter((id) => /^own_/.test(id));
          if (own.length > 0) {
            duplicateNode(tree, r.pick(own));
          }
        }
        for (let step = 0; step < STEPS; step += 1) {
          const op = nextOp(root, r);
          if (!op) {
            break;
          }
          const [from, to] = op.kind === "rename" ? [op.from, op.to] : ["", ""];
          const label = `${name} journey ${index} step ${step}`;
          expect(JSON.stringify(journeyTreeRenames(tree, from, to)), label).toBe(
            JSON.stringify(legacyJourneyTreeRenames(tree, from, to))
          );
          const made = journeyRenameEdits(tree, "form", from, to);
          expect(JSON.stringify(made), label).toBe(JSON.stringify(legacyJourneyRenameEdits(tree, "form", from, to)));
          applyEdits(tree, made);
          edits += made.length;
          operations += 1;
        }
      });
    });
    expect(operations).toBeGreaterThan(2000);
    expect(edits).toBeGreaterThan(300);
  });
});

/** A copy of the node `id` beside it, under the same id. */
function duplicateNode(root: ComponentNode, id: string): void {
  for (const group of Object.values(root.children ?? {})) {
    const at = group.findIndex((child) => child.id === id);
    if (at >= 0) {
      group.splice(at + 1, 0, structuredClone(group[at]!));
      return;
    }
    group.forEach((child) => duplicateNode(child, id));
  }
}

/** `edits` made on `root` as the journey's controller makes them (`setProperties`). */
function applyEdits(
  root: ComponentNode,
  edits: ReadonlyArray<{ componentId: string; propertyPath: string; value: unknown; target?: "rules" | "children" }>
): void {
  const find = (node: ComponentNode, id: string): ComponentNode | undefined => {
    if (node.id === id) {
      return node;
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        const found = find(child, id);
        if (found) {
          return found;
        }
      }
    }
    return undefined;
  };
  for (const edit of edits) {
    const node = find(root, edit.componentId);
    if (!node) {
      continue;
    }
    if (edit.target === "children") {
      node.children = structuredClone(edit.value) as Record<string, ComponentNode[]>;
      continue;
    }
    let target = (edit.target === "rules" ? (node.rules ??= {}) : (node.configuration ??= {})) as Record<
      string,
      unknown
    >;
    const parts = edit.propertyPath.split(".");
    const last = parts.pop()!;
    for (const part of parts) {
      target = target[part] =
        typeof target[part] === "object" && target[part] !== null ? (target[part] as Record<string, unknown>) : {};
    }
    target[last] = structuredClone(edit.value);
  }
}
