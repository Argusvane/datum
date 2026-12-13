import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Imported first, and before any kernel module: portable-kernel.ts is the one way into the
// kernel's modules (see "the kernel's own modules" below).
import { PORTABLE_KERNEL_FUNCTIONS } from "../../form-engine/validation/wasm/portable-kernel.js";
import { PORTABLE_OPTIONS_FUNCTIONS } from "../../form-engine/validation/wasm/portable-options.js";

/**
 * The sandbox program is `PORTABLE_KERNEL_FUNCTIONS` spliced as source into one scope, and the
 * kernel is written across several modules (`validation/wasm/kernel/`, beside
 * `portable-kernel.ts` and `portable-options.ts`), each listing its functions. These checks hold
 * every one of them to the rules in the kernel's opening comment, so a function moved, added or
 * split cannot leave the program a name it does not declare, declare one twice, or read a value
 * no splice carries.
 */

const wasmDir = new URL("../../form-engine/validation/wasm/", import.meta.url);
const kernelDir = new URL("kernel/", wasmDir);
const kernelModules = readdirSync(fileURLToPath(kernelDir))
  .filter((name) => name.endsWith(".ts"))
  .sort();

function sourceOf(url: URL): string {
  return readFileSync(fileURLToPath(url), "utf8");
}

/** A function's source with its comments taken out, as the quickjs parity suite reads one: only code counts. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|(?<![:"'`\\])\/\/.*$/gm, "");
}

/** The names a function's source binds itself: its parameters and those of its inner functions, its variables, its catch bindings. */
function localNames(code: string): Set<string> {
  const names = new Set<string>();
  const addAll = (text: string | undefined): void => {
    for (const name of (text ?? "").match(/[A-Za-z_$][\w$]*/g) ?? []) {
      names.add(name);
    }
  };
  for (const match of code.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(match[1] as string);
  }
  for (const match of code.matchAll(/\b(?:const|let|var)\s*[{[]([^}\]]*)[}\]]/g)) {
    addAll(match[1]);
  }
  for (const match of code.matchAll(/\bfunction\b[^(]*\(([^)]*)\)/g)) {
    addAll(match[1]);
  }
  for (const match of code.matchAll(/\(([^()]*)\)\s*=>/g)) {
    addAll(match[1]);
  }
  for (const match of code.matchAll(/([A-Za-z_$][\w$]*)\s*=>/g)) {
    names.add(match[1] as string);
  }
  for (const match of code.matchAll(/\bcatch\s*\(([A-Za-z_$][\w$]*)\)/g)) {
    names.add(match[1] as string);
  }
  return names;
}

/**
 * The kernel names a function's source reads and does not bind itself: a prefixed name not read
 * as a property, and every name read on an import namespace (Vite's SSR transform, which vitest
 * runs the sources through, spells a call into another module `(0, __vite_ssr_import_3__.kernelOwn)(…)`).
 */
function kernelNamesRead(source: string): string[] {
  const code = withoutComments(source).replace(/\b__vite_ssr_import_\d+__\./g, "");
  const local = localNames(code);
  const names =
    code.match(/(?<![\w$.])(?:kernel[A-Z]\w*|journey[A-Z]\w*|runKernel|computeEffectiveNodeState)\b/g) ?? [];
  return [...new Set(names)].filter((name) => !local.has(name));
}

/** The top-level declarations of a module's source, by kind (the sources are formatted: a top-level statement starts its line). */
function topLevel(source: string): { functions: string[]; values: string[] } {
  const functions = [...source.matchAll(/^(?:export\s+)?(?:async\s+)?function\*?\s+(\w+)/gm)].map(
    (match) => match[1] as string
  );
  const values = [...source.matchAll(/^(?:export\s+)?(?:const|let|var|class|enum)\s+(\w+)/gm)].map(
    (match) => match[1] as string
  );
  return { functions, values };
}

/** The names a module value-imports from a specifier ending in `suffix` (type-only imports and specifiers left out). */
function valueImportsFrom(source: string, suffix: string): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(/^import\s+(type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)";/gm)) {
    if (match[1] === undefined && (match[3] as string).endsWith(suffix)) {
      for (const part of (match[2] as string).split(",")) {
        const name = part.trim();
        if (name.length > 0 && !name.startsWith("type ")) {
          names.push(name);
        }
      }
    }
  }
  return names;
}

describe("portable kernel modules: the spliced program", () => {
  const names = PORTABLE_KERNEL_FUNCTIONS.map((fn) => fn.name);
  const listed = new Set(names);

  it("declares every name once", () => {
    const seen = new Set<string>();
    const twice = names.filter((name) => (seen.has(name) ? true : (seen.add(name), false)));
    expect(twice).toEqual([]);
    expect(new Set(PORTABLE_KERNEL_FUNCTIONS).size).toBe(PORTABLE_KERNEL_FUNCTIONS.length);
  });

  it("lists every kernel function any listed function reads", () => {
    const missing: string[] = [];
    for (const fn of PORTABLE_KERNEL_FUNCTIONS) {
      for (const name of kernelNamesRead(fn.toString())) {
        if (!listed.has(name)) {
          missing.push(`${fn.name} reads ${name}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("portable kernel modules: the kernel's own modules", () => {
  const spliced = new Set<unknown>(PORTABLE_KERNEL_FUNCTIONS);
  const files: Array<[string, URL]> = [
    ["portable-kernel.ts", new URL("portable-kernel.ts", wasmDir)],
    ["portable-options.ts", new URL("portable-options.ts", wasmDir)],
    ...kernelModules.map((name): [string, URL] => [`kernel/${name}`, new URL(name, kernelDir)])
  ];

  it("has its modules where this suite looks", () => {
    expect(kernelModules.length).toBeGreaterThan(0);
  });

  it.each(files)("%s declares functions and its list, and no module constant", (_name, url) => {
    const { values } = topLevel(sourceOf(url));
    for (const value of values) {
      // The lists themselves, and the kernel's alias of its inspect entry, are read by the hosts: no function reads them.
      expect(/^[A-Z][A-Z0-9_]*_FUNCTIONS$/.test(value) || value === "runInspect", `${value} is a module constant`).toBe(
        true
      );
    }
  });

  it.each(kernelModules)("kernel/%s lists exactly the functions it declares, and each is spliced", async (name) => {
    const source = sourceOf(new URL(name, kernelDir));
    const { functions, values } = topLevel(source);
    const lists = values.filter((value) => value.endsWith("_FUNCTIONS"));
    expect(lists, "one *_FUNCTIONS list").toHaveLength(1);
    const module = (await import(fileURLToPath(new URL(name, kernelDir)))) as Record<string, unknown>;
    const list = module[lists[0] as string] as ReadonlyArray<(...args: never[]) => unknown>;
    expect(list.map((fn) => fn.name).sort()).toEqual([...functions].sort());
    for (const fn of list) {
      expect(module[fn.name], `${fn.name} is exported`).toBe(fn);
      expect(spliced.has(fn), `${fn.name} is in PORTABLE_KERNEL_FUNCTIONS`).toBe(true);
      expect(fn.toString().trimStart().startsWith("function "), fn.name).toBe(true);
    }
  });

  it("splices portable-options.ts's list whole", () => {
    expect(topLevel(sourceOf(new URL("portable-options.ts", wasmDir))).functions.sort()).toEqual(
      PORTABLE_OPTIONS_FUNCTIONS.map((fn) => fn.name).sort()
    );
    for (const fn of PORTABLE_OPTIONS_FUNCTIONS) {
      expect(spliced.has(fn), fn.name).toBe(true);
    }
  });

  it("value-imports from portable-kernel.ts only in a module nothing else imports", () => {
    // A module reading a value of portable-kernel.ts closes an import cycle, safe only while
    // portable-kernel.ts is always loaded first: its list then reads the module's list after the
    // module has run. So such a module reads only runKernel, and no file but portable-kernel.ts imports it.
    const readers = kernelModules.filter(
      (name) => valueImportsFrom(sourceOf(new URL(name, kernelDir)), "/portable-kernel.js").length > 0
    );
    const engineDir = new URL("../../form-engine/", import.meta.url);
    const engineFiles = (readdirSync(fileURLToPath(engineDir), { recursive: true }) as string[])
      .filter((name) => name.endsWith(".ts"))
      .map((name) => new URL(name, engineDir));
    for (const reader of readers) {
      const readerUrl = new URL(reader, kernelDir).href;
      expect(valueImportsFrom(sourceOf(new URL(reader, kernelDir)), "/portable-kernel.js"), reader).toEqual([
        "runKernel"
      ]);
      const importers = engineFiles.filter((file) =>
        [...sourceOf(file).matchAll(/\bfrom\s+"(\.[^"]+)"|\bimport\(\s*"(\.[^"]+)"/g)].some(
          (match) => new URL((match[1] ?? match[2] ?? "").replace(/\.js$/, ".ts"), file).href === readerUrl
        )
      );
      expect(
        importers.map((file) => file.href.slice(engineDir.href.length)),
        reader
      ).toEqual(["validation/wasm/portable-kernel.ts"]);
    }
  });
});
