import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// The server examples are copied into real servers with the reader's own form in place of the
// sample. A program given the form's root without its `kinds` map reads a design system's or a
// plugin's field as nothing it knows, and accepts any answer to it. The sample has no such field,
// so running the examples never shows the map missing.

const examples = fileURLToPath(new URL("../docs/snippets/server", import.meta.url));

/** How each language sends the form's root to a program, and its `kinds` map with it. */
const LANGUAGES = {
  "main.py": { root: /"form": FORM\["root"\]/g, request: /"form": FORM\["root"\],[^\n]*\n\s*\*\*KINDS,/g },
  "main.mjs": { root: /form: FORM\.root/g, request: /form: FORM\.root,[^\n]*\n\s*kinds: FORM\.kinds,/g },
  "Application.java": {
    root: /\.set\("form", FORM\.path\("root"\)\)/g,
    request: /withKinds\(JSON\.createObjectNode\(\)\)(?:\s*\.put\([^\n]*\))+\s*\.set\("form", FORM\.path\("root"\)\)/g
  },
  "Program.cs": {
    root: /\bform\["root"\]/g,
    request:
      /WithKinds\(new Dictionary<string, object\?>\s*\{(?:\s*\["\w+"\] = [^\n]*,)*?\s*\["form"\] = form\["root"\]/g
  }
} as const;

/** Where the languages with a helper or a constant read the map from the form. */
const READS = {
  "main.py": 'KINDS = {"kinds": FORM["kinds"]} if "kinds" in FORM else {}',
  "main.mjs": "kinds: FORM.kinds",
  "Application.java": 'request.set("kinds", FORM.get("kinds"))',
  "Program.cs": 'form["kinds"] is JsonNode kinds'
} as const;

/** How each language registers the rules: as text the engine evaluates, never pasted into the call. */
const REGISTERS = {
  "main.py": '"__datum_register(eval(" + json.dumps(RULES) + "));',
  "main.mjs": '"__datum_register(eval(" + JSON.stringify(RULES) + "));',
  "Application.java": '"__datum_register(eval(" + JSON.writeValueAsString(RULES) + "));',
  "Program.cs": '"__datum_register(eval(" + JsonSerializer.Serialize(rules) + "));'
} as const;

/** The requests an example makes with the form in them: the validation, and the PDF where there is one. */
const REQUESTS = { validate: 1, fill: 2, pdf: 2, sign: 2 } as const;

describe("the server examples", () => {
  it("are the ones listed here", () => {
    const found = readdirSync(examples, { recursive: true, encoding: "utf8" })
      .filter((file) => Object.keys(LANGUAGES).some((name) => file.endsWith(name)))
      .sort();
    const listed = Object.keys(REQUESTS).flatMap((example) =>
      Object.keys(LANGUAGES).map((name) => join(example, name))
    );
    expect(found).toEqual(listed.sort());
  });

  for (const [example, count] of Object.entries(REQUESTS)) {
    for (const [file, { root, request }] of Object.entries(LANGUAGES)) {
      it(`${example}/${file} sends the form's kinds map wherever it sends the form's root`, () => {
        const source = readFileSync(join(examples, example, file), "utf8");
        expect(source.match(root) ?? []).toHaveLength(count);
        expect(source.match(request) ?? []).toHaveLength(count);
        expect(source).toContain(READS[file as keyof typeof READS]);
      });
    }
  }

  for (const [file, registers] of Object.entries(REGISTERS)) {
    it(`validate/${file} registers the rules file as text the engine evaluates`, () => {
      expect(readFileSync(join(examples, "validate", file), "utf8")).toContain(registers);
    });
  }

  it("validate/main.mjs builds a script that registers the rules file as it is on disk", () => {
    const rules = readFileSync(join(examples, "validate", "intake-rules.js"), "utf8");
    const source = readFileSync(join(examples, "validate", "main.mjs"), "utf8");
    const line = source.split("\n").find((text) => text.includes("__datum_register("));
    const script = runInNewContext(line ?? "", { RULES: rules }) as string;
    const registered: { validators: unknown[] }[] = [];
    runInNewContext(script, {
      __datum_register: (module: { validators: unknown[] }) => registered.push(module),
      __datum_run: (text: string) => text,
      print: () => undefined,
      std: { in: { readAsString: () => "{}" } }
    });
    expect(registered.map((module) => module.validators.length)).toEqual([1]);
  });

  // A run is a thread of its own that calls back into the class, so one made while the class is still being
  // initialized only ends at its time limit: the server starts late, and nothing is warmed up.
  for (const example of Object.keys(REQUESTS)) {
    it(`${example}/Application.java makes its first runs from main, not while its class is initialized`, () => {
      const source = readFileSync(join(examples, example, "Application.java"), "utf8");
      expect(source).not.toMatch(/^ {4}static \{/m);
      expect(source).toMatch(/void main\(String\[\] args\) \{\n\s*warmUp\(\);/);
    });
  }
});
