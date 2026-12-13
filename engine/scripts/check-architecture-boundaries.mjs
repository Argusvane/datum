import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";

const projectRoot = process.cwd();
const engineRoot = join(projectRoot, "form-engine");

/** The barrels (`index.ts`) under `form-engine/` that `package.json` exports, relative to `form-engine/`. */
function entryPoints() {
  const { exports } = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8"));
  return Object.values(exports)
    .map((target) => (typeof target === "string" ? target : target.import))
    .filter((target) => target.startsWith("./form-engine/") && target.endsWith("/index.ts"))
    .map((target) => target.slice("./form-engine/".length));
}

/**
 * The engine's layers, lowest first. A file may import its own layer and the layers listed before
 * it, never one listed after it. A file belongs to the layer whose path is the longest prefix of
 * its own (paths are relative to `form-engine/`), so `render/web-component/` sits above the rest of
 * `render/`. Every file must belong to a layer: a new folder is placed here when it is made.
 */
const layers = [
  // The definition, its state, the expression language and its evaluator: framework-neutral, portable.
  { name: "core", paths: ["core/"] },
  { name: "registry", paths: ["registry/"] },
  { name: "data", paths: ["data/"] },
  { name: "persistence", paths: ["persistence/"] },
  // The validation pipeline, the sandbox host and the portable kernel.
  { name: "validation", paths: ["validation/"] },
  // Render models, the bindings' drawing, print and PDF; the custom element is further up.
  { name: "render", paths: ["render/"] },
  { name: "plugins", paths: ["plugins/"] },
  { name: "runtime", paths: ["runtime/"] },
  // The parity harness runs the same vectors through every environment, the runtime included.
  { name: "parity", paths: ["validation/parity/"] },
  // The release gates and telemetry, fed by the parity harness.
  { name: "verification", paths: ["verification/"] },
  // `<datum-form-renderer>`: the runtime drawn through a binding.
  { name: "form-element", paths: ["render/web-component/"] },
  { name: "builder", paths: ["builder/"] },
  { name: "agent", paths: ["agent/"] },
  { name: "testing", paths: ["testing/"] },
  // The barrels `package.json` exports: the package's entry points, which re-export from any layer.
  // Nothing inside the engine imports one, save another entry point.
  { name: "entry", paths: entryPoints() }
];

/**
 * Icon libraries the engine must not import: its chrome draws every glyph through
 * the icon-set contract in `render/icons/`, and the libraries live in `plugins/icons-*`,
 * registered by the hosts that want them.
 */
const forbiddenIconLibraries = ["@fortawesome/"];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walk(full));
    } else if (full.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

/**
 * The specifiers a file imports or re-exports: `import … from`, `export … from`, a bare
 * `import "…"` and `import("…")` (a lazy chunk or a type query). Comment lines are skipped, so a
 * doc comment that shows an import is not read as one.
 */
function collectImports(filePath) {
  const code = readFileSync(filePath, "utf8")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join("\n");
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm;
  return [...code.matchAll(pattern)].map((match) => match[1]);
}

/** A path relative to `form-engine/`, with forward slashes. */
function enginePath(file) {
  return relative(engineRoot, file).split(sep).join("/");
}

function layerIndexOf(path) {
  let best = -1;
  let bestLength = -1;
  layers.forEach((layer, index) => {
    for (const prefix of layer.paths) {
      if (path.startsWith(prefix) && prefix.length > bestLength) {
        best = index;
        bestLength = prefix.length;
      }
    }
  });
  return best;
}

const files = walk(engineRoot);
const unplaced = [];
const upward = [];
const icons = [];

for (const file of files) {
  const from = enginePath(file);
  const fromLayer = layerIndexOf(from);
  if (fromLayer < 0) {
    unplaced.push(from);
    continue;
  }
  for (const specifier of collectImports(file)) {
    if (forbiddenIconLibraries.some((prefix) => specifier.startsWith(prefix))) {
      icons.push(`${from} imports ${specifier}`);
    }
    if (!specifier.startsWith(".")) {
      continue;
    }
    const to = posix.normalize(posix.join(posix.dirname(from), specifier)).replace(/\.js$/, ".ts");
    if (to.startsWith("../")) {
      continue;
    }
    const toLayer = layerIndexOf(to);
    if (toLayer <= fromLayer) {
      continue;
    }
    upward.push(`${from} -> ${to} (${layers[fromLayer].name} imports ${layers[toLayer].name})`);
  }
}

const failures = [
  ["Files in no layer (place their folder in `layers` in scripts/check-architecture-boundaries.mjs):", unplaced],
  ["Imports up the layer order (a file imports only its own layer and those below it):", upward],
  ["Icon library imports (the engine draws icons through IconSet; icon libraries live in plugins/icons-*):", icons]
].filter(([, list]) => list.length > 0);

if (failures.length > 0) {
  for (const [title, list] of failures) {
    console.error(title);
    for (const line of list) {
      console.error(`- ${line}`);
    }
  }
  process.exit(1);
}

const order = layers.map((layer) => layer.name).join(" < ");
console.log(`Architecture boundaries check passed (${files.length} files; ${order}).`);
