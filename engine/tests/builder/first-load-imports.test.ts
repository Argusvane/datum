import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * What the builder loads on first paint stays small because of which module imports which: a
 * helper read through `portable-kernel.ts` brings the server kernel's test op and the form-test
 * judge into the first load, and a layout reader taken from `pdf-layout.ts` or from the catalog's
 * editing module brings the PDF theme. These read the source's imports (the bundle
 * guards, `packages/datum/scripts/guards/08` and `14`, hold the built result).
 */

const engineRoot = fileURLToPath(new URL("../../form-engine/", import.meta.url));

function sourceOf(path: string): string {
  return readFileSync(path, "utf8");
}

/** The modules a file imports or re-exports as values (type-only statements and `import()` calls left out). */
function valueImportsOf(path: string): string[] {
  const found: string[] = [];
  for (const match of sourceOf(path).matchAll(/^(?:import|export)\s+(type\s+)?[^;]*?\s*from\s+"(\.[^"]+)";/gm)) {
    if (match[1] !== undefined) {
      continue;
    }
    const target = resolve(dirname(path), (match[2] as string).replace(/\.js$/, ".ts"));
    if (existsSync(target)) {
      found.push(target);
    }
  }
  return found;
}

/** Every module reachable from `roots` through value imports, with the first importer of each. */
function reachableFrom(roots: string[]): Map<string, string> {
  const via = new Map<string, string>();
  const queue = roots.map((root) => [root, root] as const);
  while (queue.length > 0) {
    const [path, from] = queue.shift() as readonly [string, string];
    if (via.has(path)) {
      continue;
    }
    via.set(path, from);
    for (const next of valueImportsOf(path)) {
      queue.push([next, path]);
    }
  }
  return via;
}

const inEngine = (name: string): string => resolve(engineRoot, name);

describe("the builder's first load: the kernel", () => {
  // Every eager module that reads a kernel helper imports it from the kernel/ module that defines it.
  const eager = [
    "runtime/browser/form-runtime.ts",
    "runtime/browser/runtime-orchestrator.ts",
    "runtime/browser/answer-shapes.ts",
    "runtime/browser/collection-rows.ts",
    "validation/wasm/wasm-validation-host.ts",
    "builder/preview/builder-preview-runtime.ts",
    "render/pdf/pdf-layout-selection.ts",
    "render/pdf/pdf-document-settings.ts",
    "render/pdf/pdf-attachment-sniff.ts",
    "render/pdf/pdf-attachments.ts"
  ];

  it.each(eager)("%s takes no value from portable-kernel.ts", (name) => {
    const through = valueImportsOf(inEngine(name)).filter((target) =>
      target.endsWith("/validation/wasm/portable-kernel.ts")
    );
    expect(through).toEqual([]);
  });

  it("the form's runtime reaches neither the kernel's entry nor the form-test judge", () => {
    const reached = reachableFrom([
      inEngine("runtime/browser/runtime-orchestrator.ts"),
      inEngine("runtime/browser/form-runtime.ts")
    ]);
    const named = [...reached.keys()].map((path) => relative(engineRoot, path));
    expect(named).not.toContain("validation/wasm/portable-kernel.ts");
    expect(named).not.toContain("core/form-tests/form-test-run.ts");
  });
});

describe("the builder's first load: the PDF theme", () => {
  const forbidden = [
    "render/pdf/default-layout.ts",
    "render/pdf/pdf-theme.ts",
    "render/pdf/pdf-theme-merge.ts",
    "render/pdf/pdf-theme-scale.ts",
    "render/pdf/pdf-theme-select.ts"
  ];

  // What the Overview, which must not pull the editing side in, and a form rename's follow
  // (`seed-follow.ts` in the builder's package, which runs while the PDF mode is not registered) import.
  const eager = [
    "builder/overview/overview-surface.ts",
    "builder/pdf-designer/layout-catalog-read.ts",
    "builder/pdf-designer/layout-condition-rename.ts"
  ];

  it.each(eager)("%s reaches no PDF theme and no derived default layout", (name) => {
    const reached = [...reachableFrom([inEngine(name)]).keys()].map((path) => relative(engineRoot, path));
    expect(reached.filter((path) => forbidden.includes(path))).toEqual([]);
  });

  // The renderer's element, the tab slots and the inspector's field edits read layouts from
  // pdf-layout-read.ts and pdf-layout-table.ts; pdf-layout.ts (every resolver) loads with the PDF service.
  const readers = [
    "render/web-component/form-renderer-element.ts",
    "render/core/tab-slots.ts",
    "builder/web-component/panels/inspector-field-edits.ts"
  ];

  it.each(readers)("%s takes no value from core/schema/pdf-layout.ts", (name) => {
    const through = valueImportsOf(inEngine(name)).filter((target) => target.endsWith("/core/schema/pdf-layout.ts"));
    expect(through).toEqual([]);
  });

  it("the layout catalog still re-exports its small readers and the follow, so no import elsewhere breaks", async () => {
    const catalog = await import("../../form-engine/builder/pdf-designer/layout-catalog.js");
    const read = await import("../../form-engine/builder/pdf-designer/layout-catalog-read.js");
    const conditions = await import("../../form-engine/builder/pdf-designer/layout-conditions.js");
    const rename = await import("../../form-engine/builder/pdf-designer/layout-condition-rename.js");
    expect(catalog.pdfLayoutsOf).toBe(read.pdfLayoutsOf);
    expect(catalog.pdfLayoutLabel).toBe(read.pdfLayoutLabel);
    expect(catalog.effectivePdfDefaultLayoutId).toBe(read.effectivePdfDefaultLayoutId);
    expect(conditions.renamePdfLayoutConditions).toBe(rename.renamePdfLayoutConditions);
  });
});
