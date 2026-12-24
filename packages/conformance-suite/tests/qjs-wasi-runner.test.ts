import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FREEZE_INTRINSICS_SNIPPET } from "@argusvane/datum-quickjs-wasm-host";
import { describe, expect, it, onTestFinished } from "vitest";

import { runCli } from "../src/cli.js";
import { BASE_FORM_ID } from "../src/fixtures/base-form.js";
import { buildRoot } from "../src/fixtures/builders.js";
import { CONTROL_VALUES } from "../src/fixtures/controls.js";
import { runSuite } from "./helpers/time-scale.js";
import {
  framed,
  hasStrayOutput,
  loadQjsWasiModule,
  marker,
  QjsWasiLoadError,
  REMOVED_GLOBALS,
  runScript,
  type QjsWasiModule
} from "../src/runners/program/qjs-wasi.js";
import { linearMemoryBytes } from "../src/runners/program/qjs-wasi-host.js";
import { ProgramSession, StartupError } from "../src/runners/program/session.js";
import { guardStack, STACK_SIZE } from "../src/runners/program/stack-guard.js";
import { nestedFormula, nestedPattern } from "../src/fixtures/definitions.js";
import { REPO_ROOT } from "./helpers/paths.js";
import { builtProgram, builtProgramText } from "./helpers/programs.js";

// The module the FastAPI host packages, fetched and checked against runtime.json by `npm run fastapi:assets` (or
// `node integrations/fastapi/scripts/fetch-runtime.mjs`); CI's conformance-suite job fetches it first.
const PIN = JSON.parse(
  readFileSync(
    join(REPO_ROOT, "integrations/fastapi/packages/argusvane-datum-qjs-wasm/src/datum_qjs_wasm/runtime.json"),
    "utf8"
  )
) as { sha256: string; size: number };
const WASM = join(REPO_ROOT, "integrations/fastapi/packages/argusvane-datum-qjs-wasm/src/datum_qjs_wasm/qjs-wasi.wasm");
const haveWasm = existsSync(WASM);
// Without the module the engine tests cannot run; on CI that is a failure, never a skip.
const withWasm = haveWasm || process.env["CI"] ? describe : describe.skip;

const NONCE = "0123456789abcdef0123456789abcdef";
const frame = (answer: string, before = "", after = ""): Buffer =>
  Buffer.from(
    `${before}${marker(NONCE, "started")}\n${marker(NONCE, "begin")}\n${answer}\n${marker(NONCE, "end")}\n${after}`
  );

describe("the run script and the answer frame of the server hosts", () => {
  it("removes the globals the FastAPI and JVM run scripts remove, in their order", () => {
    const python = readFileSync(
      join(
        REPO_ROOT,
        "integrations/fastapi/packages/argusvane-datum-sandbox/src/datum_sandbox/protocol/_run_script.py"
      ),
      "utf8"
    );
    const java = readFileSync(
      join(
        REPO_ROOT,
        "integrations/jvm/libs/datum-sandbox/src/main/java/com/argusvane/datum/sandbox/protocol/RunScript.java"
      ),
      "utf8"
    );
    // The quoted names of each host's list, however it is wrapped over lines.
    const names = (text: string, opening: RegExp): string[] => {
      const start = opening.exec(text);
      expect(start, String(opening)).not.toBeNull();
      const body = text.slice(start!.index + start![0].length, text.indexOf(")", start!.index + start![0].length));
      return [...body.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
    };
    expect(names(python, /REMOVED_GLOBALS: Final = \(/)).toEqual([...REMOVED_GLOBALS]);
    expect(names(java, /REMOVED_GLOBALS = List\.of\(/)).toEqual([...REMOVED_GLOBALS]);
  });

  it("loads rule modules with the very lines the FastAPI and JVM run scripts do", () => {
    const read = (path: string): string => readFileSync(join(REPO_ROOT, "integrations", path), "utf8");
    const python = read("fastapi/packages/argusvane-datum-sandbox/src/datum_sandbox/protocol/_run_script.py");
    const java = read(
      "jvm/libs/datum-sandbox/src/main/java/com/argusvane/datum/sandbox/protocol/RunScript.java"
    ).replaceAll(/^ {12}/gm, "");
    const script = runScript(FREEZE_INTRINSICS_SNIPPET, [{ id: "r", version: "1", source: "({})" }], "run");
    for (const [from, to] of [
      ["  var bytecode = globalThis.bjson;", "SyntaxError);"],
      [`  load("import-check",`, "}, function () {});"]
    ] as const) {
      const start = script.indexOf(from);
      const lines = script.slice(start, script.indexOf(to, start) + to.length);
      expect(start).toBeGreaterThan(0);
      expect(python).toContain(lines);
      expect(java).toContain(lines);
    }
    expect(runScript(FREEZE_INTRINSICS_SNIPPET, [], "run")).not.toContain("globalThis.bjson");
  });

  it("captures the entry point, removes the globals, freezes, marks the start, then registers each module as an ASCII literal and answers in the frame", () => {
    const script = runScript(
      FREEZE_INTRINSICS_SNIPPET,
      [
        {
          id: "rules",
          version: "1.0.0",
          source: `({ validators: [] }) // ${String.fromCharCode(0xe9)} ${String.fromCharCode(0x2028)}`
        }
      ],
      "run"
    );
    const order = [
      "var entry = globalThis.__datum_run;",
      "var bytecode = globalThis.bjson;",
      "delete globalThis[name];",
      FREEZE_INTRINSICS_SNIPPET.split("\n")[0]!,
      'print(mark("started"));',
      `load("import-check", "import('qjs:std')")`,
      "  // rules@1.0.0",
      "register(load(",
      "var answer = entry(input);",
      'print(mark("begin"));',
      'print(mark("end"));'
    ];
    const at = order.map((line) => script.indexOf(line));
    expect(
      at.every((index) => index >= 0),
      order.filter((_, index) => at[index]! < 0).join(" | ")
    ).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The source's e-acute and line separator reach the script as escapes, so the registration stays one ASCII line.
    const registration = script.split("\n").find((line) => line.includes("register(load(")) ?? "";
    expect(registration).toBe(
      String.raw`  register(load("rules@1.0.0", "(\n({ validators: [] }) // \u00e9 \u2028\n)"));`
    );
    expect(runScript(FREEZE_INTRINSICS_SNIPPET, [], "inspect")).toContain("var entry = globalThis.__datum_inspect;");
    expect(runScript(FREEZE_INTRINSICS_SNIPPET, [], "run")).toContain("var getNames = Object.getOwnPropertyNames;");
    expect(runScript(undefined, [], "run")).not.toContain("var getNames = Object.getOwnPropertyNames;");
    expect(runScript(FREEZE_INTRINSICS_SNIPPET, [], "startup")).toContain(
      'var entry = function () { return "null"; };'
    );
  });

  it("reads exactly one frame of the run's nonce and refuses anything else", () => {
    expect(framed(frame('{"errors":[]}'), NONCE)?.toString()).toBe('{"errors":[]}');
    expect(framed(frame("{}", " \n", "\r\n\t"), NONCE)?.toString()).toBe("{}");
    // A line before the frame, after it, or a marker inside the answer: no answer.
    expect(framed(frame("{}", "stray\n"), NONCE)).toBeUndefined();
    expect(framed(frame("{}", "", "stray"), NONCE)).toBeUndefined();
    expect(framed(frame(`${marker(NONCE, "end")}{}`), NONCE)).toBeUndefined();
    expect(framed(frame("{}"), "f".repeat(32))).toBeUndefined();
    expect(framed(Buffer.from(`${marker(NONCE, "started")}\n`), NONCE)).toBeUndefined();
    expect(hasStrayOutput(frame("{}", "", "stray"), NONCE)).toBe(true);
    expect(hasStrayOutput(Buffer.from(marker(NONCE, "started")), NONCE)).toBe(false);
  });

  it("holds the module to its pin before anything compiles it", () => {
    const dir = mkdtempSync(join(tmpdir(), "datum-qjs-wasi-pin-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "qjs-wasi.wasm");
    writeFileSync(file, "not the module");
    const sha256 = createHash("sha256").update("not the module").digest("hex");
    expect(loadQjsWasiModule(file, { sha256 }).size).toBe(14);
    expect(() => loadQjsWasiModule(file, { sha256: "0".repeat(64) })).toThrow(QjsWasiLoadError);
    expect(() => loadQjsWasiModule(file, { sha256, size: 15 })).toThrow(/14 bytes; the pinned qjs-wasi.wasm is 15/);
    expect(() => loadQjsWasiModule(file, { sha256: "short" })).toThrow(/64 hex characters/);
    expect(() => loadQjsWasiModule(join(dir, "absent.wasm"), { sha256 })).toThrow(/cannot read/);
  });

  it("caps the linear memory at the vector's heap and 32 MiB more", () => {
    expect(linearMemoryBytes()).toBe(64 * 1024 * 1024);
    expect(linearMemoryBytes(4 * 1024 * 1024)).toBe(36 * 1024 * 1024);
  });
});

withWasm("the program on qjs-wasi.wasm", () => {
  const engine = (): QjsWasiModule => loadQjsWasiModule(WASM, PIN);
  const open = (options: Partial<Parameters<typeof ProgramSession.open>[0]> = {}) =>
    ProgramSession.open({ program: builtProgramText(), engine: engine(), ...options });

  it("answers an inspect and a run as the servers do, each call on a fresh instance", async () => {
    const session = await open();
    try {
      const answer = await session.inspect(
        JSON.stringify({ abi: "1.0.0", op: "public", definition: { root: { id: "form", type: "form" } } })
      );
      expect(answer.observation.kind).toBe("answer");
      expect((answer.observation as { json: { ok?: unknown } }).json.ok).toBe(true);
      const run = await session.run("{");
      expect(run.observation).toMatchObject({ kind: "refusal", code: "runtime_error" });
      expect((run.observation as { detail: string }).detail).toMatch(/SyntaxError/);
    } finally {
      session.dispose();
    }
  });

  it("stops a run at its budget, counted from the started marker, and a module that is not one before any call", async () => {
    const looping = await open({
      plugins: [{ id: "spin", version: "1.0.0", source: "({ validators: [function () { for (;;) {} }] })" }],
      maxEvalMs: 300
    });
    try {
      const context = looping.serialize({
        formId: BASE_FORM_ID,
        values: CONTROL_VALUES["CTL-01"](),
        locale: "en",
        form: buildRoot({ definition: "base" })
      });
      const run = await looping.run(context);
      expect(run.observation).toMatchObject({ kind: "refusal", refusal: "budget", code: "interrupted" });
      expect(run.elapsedMs).toBeGreaterThanOrEqual(250);
      expect(run.elapsedMs).toBeLessThan(5_000);
    } finally {
      looping.dispose();
    }
    await expect(open({ plugins: [{ id: "p", version: "1.0.0", source: "(42)" }] })).rejects.toMatchObject({
      code: "not_a_module"
    });
    await expect(
      open({ plugins: [{ id: "p", version: "1.0.0", source: "({ validators: [ " }] })
    ).rejects.toBeInstanceOf(StartupError);
  });

  it("never runs a module that no longer has the pinned hash: the guest hashes it again before it compiles", async () => {
    const forged: QjsWasiModule = { ...engine(), sha256: "0".repeat(64) };
    await expect(ProgramSession.open({ program: builtProgramText(), engine: forged })).rejects.toThrow(
      /did not start: qjs-wasi.wasm is not the pinned module/
    );
  });

  it("runs the vectors of the release gate and names the engine in the report", async () => {
    const report = await runSuite({
      program: builtProgram(),
      engine: engine(),
      only: ["CTL-01", "ISO-02", "ISO-05", "ISO-09", "RES-04"]
    });
    expect(report.environment.quickjs.package).toBe(`qjs-wasi.wasm (quickjs-ng) sha256:${PIN.sha256}`);
    const status = Object.fromEntries(report.results.map((result) => [result.id, result.status]));
    expect(status).toEqual({
      "CTL-01": "PASS",
      "ISO-02": "PASS",
      "ISO-05": "PASS",
      "ISO-09": "PASS",
      "RES-04": "SKIP"
    });
    expect(report.results.find((result) => result.id === "RES-04")?.notes).toMatch(
      /heap recycler belongs to the quickjs-emscripten host/
    );
  }, 180_000);

  it("holds every run to the stack the servers guard: the module's 64 KiB, and a run that reaches the floor is never an answer", async () => {
    const guarded = guardStack(engine().bytes);
    expect(guarded.top - guarded.floor).toBe(STACK_SIZE);
    expect(guarded.checks).toBeGreaterThan(1000);
    const form = {
      id: "form",
      type: "form",
      configuration: {},
      children: { content: [{ id: "a", type: "number", configuration: {} }] }
    };
    const plain = await open();
    try {
      const run = await plain.run(JSON.stringify({ formId: "f", form, values: { a: 1 } }));
      expect(run.observation.kind).toBe("verdict");
      expect(plain.lastStackBytes).toBeGreaterThan(4096);
      expect(plain.lastStackBytes).toBeLessThan(STACK_SIZE);
    } finally {
      plain.dispose();
    }
    const recursing = await open({
      plugins: [
        {
          id: "deep",
          version: "1.0.0",
          source:
            "({ validators: [function () { var f = function (n) { return n === 0 ? 0 : 1 + f(n - 1); }; f(400); return []; }] })"
        }
      ]
    });
    try {
      const run = await recursing.run(JSON.stringify({ formId: "f", form, values: { a: 1 } }));
      expect(run.observation).toMatchObject({ kind: "refusal", code: "runtime_error" });
      expect((run.observation as { detail: string }).detail).toMatch(/C stack reached its floor/);
    } finally {
      recursing.dispose();
    }
  }, 120_000);

  it("gives a verdict on the deepest definition the check accepts, inside 48 KB of the stack, and refuses one level past each cap at the check", async () => {
    const report = await runSuite({ program: builtProgram(), engine: engine(), only: ["DEF-17"] });
    expect(report.results.map((result) => [result.id, result.status])).toEqual([["DEF-17", "PASS"]]);
    // Every cap at once, where they could add up: 32 levels of components of every kind, the deepest formula in two rules
    // at the leaf and on a journey page's own node, a pattern nested to its cap, and the answer a document 62 deep.
    const session = await open();
    try {
      const deepest = deepestDefinition();
      const checked = await session.inspect(
        JSON.stringify({ abi: "1.0.0", op: "check", definition: deepest.definition })
      );
      expect((checked.observation as { json: { verdict?: string } }).json.verdict).toBe("ok");
      expect(session.lastStackBytes).toBeLessThan(48 * 1024);
      const run = await session.run(
        JSON.stringify({
          formId: deepest.definition.id,
          form: deepest.definition.root,
          values: deepest.values,
          journey: deepest.journey
        })
      );
      expect(run.observation.kind).toBe("verdict");
      expect(session.lastStackBytes).toBeLessThan(48 * 1024);
      const one = await session.inspect(
        JSON.stringify({ abi: "1.0.0", op: "check", definition: deepestDefinition(1).definition })
      );
      const codes =
        (one.observation as { json: { structure?: Array<{ code: string }> } }).json.structure?.map(
          (problem) => problem.code
        ) ?? [];
      expect([...codes].sort()).toEqual([
        "component.pattern.tooDeep",
        "formula.tooDeep",
        "formula.tooDeep",
        "formula.tooDeep",
        "formula.tooDeep"
      ]);
    } finally {
      session.dispose();
    }
  }, 180_000);

  it("takes the module from the command line only with its sha256, and refuses one that is not it", async () => {
    const io = () => {
      const err: string[] = [];
      return { io: { stdout: () => undefined, stderr: (text: string) => void err.push(text) }, err };
    };
    const dir = mkdtempSync(join(tmpdir(), "datum-qjs-wasi-cli-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const program = join(dir, "program.js");
    writeFileSync(program, builtProgramText());
    const alone = io();
    expect(await runCli(["--program", program, "--qjs-wasm", WASM], alone.io)).toBe(2);
    expect(alone.err.join("")).toMatch(/--qjs-wasm and --qjs-sha256 go together/);
    const wrong = io();
    expect(await runCli(["--program", program, "--qjs-wasm", WASM, "--qjs-sha256", "0".repeat(64)], wrong.io)).toBe(2);
    expect(wrong.err.join("")).toMatch(/the pinned qjs-wasi.wasm is 0{64}/);
    const right = io();
    expect(
      await runCli(
        ["--program", program, "--qjs-wasm", WASM, "--qjs-sha256", PIN.sha256, "--only", "CTL-01", "--quiet"],
        right.io
      )
    ).toBe(0);
  }, 120_000);
});

/**
 * The deepest definition the check accepts, every cap reached at once (`past` levels beyond each cap when given): a
 * chain of components of every container kind down to level 32, whose leaf has the deepest formula in two rules and a
 * pattern nested to its cap; a journey whose page holds an own node as deep, with the deepest formula, and a route
 * with it too; and answers whose leaf holds a document 62 levels deep, the deepest the server hosts take.
 */
function deepestDefinition(past = 0): {
  definition: {
    id: string;
    version: string;
    schemaVersion: string;
    root: Record<string, unknown>;
    journey: Record<string, unknown>;
  };
  journey: Record<string, unknown>;
  values: Record<string, unknown>;
} {
  const kinds = ["fieldset", "panel", "tabs", "container", "grid", "button-group", "steps"];
  let node: Record<string, unknown> = {
    id: "leaf",
    type: "text",
    configuration: { label: "Leaf", pattern: nestedPattern(16 + past) },
    rules: { visibleWhen: nestedFormula(10 + past), requiredWhen: nestedFormula(10 + past) }
  };
  const path = ["leaf"];
  // The leaf is level 32; each wrapper takes one level (a steps container two, with its step), the root level 1.
  let level = 32;
  for (let at = 0; level > 2; at += 1) {
    const type = kinds[at % kinds.length] as string;
    const id = `c${at}`;
    if (type === "steps" && level > 3) {
      node = {
        id,
        type: "steps",
        configuration: {},
        children: {
          content: [{ id: `${id}s`, type: "step", configuration: { label: "S" }, children: { content: [node] } }]
        }
      };
      level -= 2;
    } else if (type === "container") {
      node = { id, type: "container", configuration: {}, children: { default: [node] } };
      path.unshift(id);
      level -= 1;
    } else {
      node = {
        id,
        type: type === "steps" ? "fieldset" : type,
        configuration: { label: id },
        children: { content: [node] }
      };
      level -= 1;
    }
  }
  const root = {
    id: "form",
    type: "form",
    configuration: { label: "Deepest" },
    children: { content: [{ id: "name", type: "text", configuration: {} }, node] }
  };
  let own: Record<string, unknown> = {
    id: "ownLeaf",
    type: "text",
    configuration: {},
    rules: { visibleWhen: nestedFormula(10 + past) }
  };
  for (let depth = 31; depth >= 2; depth -= 1) {
    own = { id: `own${depth}`, type: "fieldset", configuration: { label: "O" }, children: { content: [own] } };
  }
  const journey = {
    id: "main",
    pages: [
      { id: "p1", components: ["name", own], routes: [{ when: nestedFormula(10 + past), to: "p2" }, { to: "p2" }] },
      { id: "p2", components: [String(node["id"])] }
    ]
  };
  let document: unknown = "a";
  for (let depth = 0; depth < 62; depth += 1) {
    document = { d: document };
  }
  return {
    definition: { id: "deepest", version: "1", schemaVersion: "1", root, journey: { journeys: [journey] } },
    journey,
    values: { name: "x", [path.join(".")]: document }
  };
}
