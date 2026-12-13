import { afterEach, describe, expect, it, vi } from "vitest";
import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { DataModelImporter } from "../../form-engine/builder/data/data-model-import.js";
import { MAX_DATA_MODEL_INPUT } from "../../form-engine/builder/data-model/read-input.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";

const form: ComponentDefinition = {
  type: "form",
  version: "1.0.0",
  createDefault: () => ({ id: "form", type: "form", configuration: {} }),
  capabilities: [],
  children: { slots: [{ id: "content", multiple: true }] }
};

/** A file input as the importer reads one: its `data-model-file` mark and a chosen file. */
const fileInput = (size: number, name = "big.json"): HTMLInputElement =>
  ({
    hasAttribute: (attribute: string) => attribute === "data-model-file",
    files: [{ name, size }],
    value: "x"
  }) as unknown as HTMLInputElement;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the data model file import checks the size before reading", () => {
  it("says the file is too big and never opens a reader for it", () => {
    const reads: unknown[] = [];
    vi.stubGlobal(
      "FileReader",
      class {
        public readAsText(file: unknown): void {
          reads.push(file);
        }
      }
    );
    const said: string[] = [];
    const controller = new BuilderController({
      initialRoot: { id: "root", type: "form", configuration: {}, children: { content: [] } },
      componentDefinitions: [form]
    });
    const importer = new DataModelImporter({
      controller: () => controller,
      canBuild: () => true,
      selectsRows: () => false,
      scope: () => undefined,
      paint: () => undefined,
      announce: (text) => said.push(text),
      built: () => undefined
    });
    // The cap counts characters; a UTF-8 character is at most 4 bytes, so only a file past that
    // many bytes cannot fit, and a file between the two is read and judged by its characters.
    const big = fileInput(MAX_DATA_MODEL_INPUT * 4 + 1);
    expect(importer.change(big)).toBe(true);
    expect(reads).toEqual([]);
    expect(said.at(-1)).toMatch(/up to 2 MB is read/);
    expect(big.value).toBe("");
    // A file within the cap is read, and so is one whose bytes pass the character cap (accents, CJK).
    expect(importer.change(fileInput(MAX_DATA_MODEL_INPUT))).toBe(true);
    expect(importer.change(fileInput(MAX_DATA_MODEL_INPUT + 1))).toBe(true);
    expect(reads).toHaveLength(2);
  });
});

describe("two files chosen one after the other", () => {
  it("reads the newer one into the box, and drops the older one that is read more slowly", () => {
    // Each reader finishes when the test says, with the text of the file it was given.
    const readers: Array<{ file: { name: string; text: string }; finish(): void }> = [];
    vi.stubGlobal(
      "FileReader",
      class {
        public result: unknown;
        public onload: (() => void) | null = null;
        public onerror: (() => void) | null = null;
        public readAsText(file: { name: string; text: string }): void {
          readers.push({
            file,
            finish: () => {
              this.result = file.text;
              this.onload?.();
            }
          });
        }
      }
    );
    const controller = new BuilderController({
      initialRoot: { id: "root", type: "form", configuration: {}, children: { content: [] } },
      componentDefinitions: [form]
    });
    // The importer's box, as the surface draws it: what a read file puts in it is what it reads.
    const box = { value: "" };
    const scope = {
      querySelector: (selector: string) => (selector === "[data-model-input]" ? box : null)
    } as unknown as ParentNode;
    const importer = new DataModelImporter({
      controller: () => controller,
      canBuild: () => true,
      selectsRows: () => false,
      scope: () => scope,
      paint: () => undefined,
      announce: () => undefined,
      built: () => undefined
    });
    const chosen = (name: string, text: string): HTMLInputElement =>
      ({
        hasAttribute: (attribute: string) => attribute === "data-model-file",
        files: [{ name, size: text.length, text }],
        value: "x"
      }) as unknown as HTMLInputElement;
    importer.change(chosen("older.json", '{"older": 1}'));
    importer.change(chosen("newer.json", '{"newer": 2}'));
    readers[1]!.finish();
    readers[0]!.finish();
    expect(box.value).toBe('{"newer": 2}');
  });
});
