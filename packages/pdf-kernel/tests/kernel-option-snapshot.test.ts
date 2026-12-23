import { describe, expect, it } from "vitest";
import { MAX_DATA_SOURCE_ITEMS } from "@argusvane/datum-engine";
import type { ComponentNode } from "@argusvane/datum-engine/core";
import { PDF_ABI_VERSION, type PdfDocumentRequest } from "@argusvane/datum-engine/render";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { buildFromInputs } from "../src/model/build-document.js";
import { installPdfProgramPolyfills } from "../src/program/polyfills.js";

/** The `optionSnapshot` of the PDF inputs: a sourced choice's options, by component id. */

const select = (id: string, configuration: Record<string, unknown>): ComponentNode =>
  ({ id, type: "select", configuration: { label: id, ...configuration } }) as never;

const request = (
  content: ComponentNode[],
  values: Record<string, unknown>,
  optionSnapshot: PdfDocumentRequest["optionSnapshot"]
) =>
  ({
    abi: PDF_ABI_VERSION,
    op: "build",
    form: { id: "f", type: "form", configuration: {}, children: { content } },
    values,
    locale: "en",
    optionSnapshot
  }) as never;

describe("the option snapshot in the PDF inputs", () => {
  it("is read by its own keys: a choice named toString keeps its inline options", async () => {
    const model = await buildFromInputs(
      request(
        [
          select("country", { data: { sourceId: "countries" } }),
          select("toString", { options: [{ value: "q", label: "Queue" }] })
        ],
        { country: "ca", toString: "q" },
        { country: [{ value: "ca", label: "Canada" }] }
      )
    );
    expect(model.components.find((component) => component.id === "toString")?.optionState.items).toEqual([
      { value: "q", label: "Queue" }
    ]);
    expect(model.warnings.map((warning) => warning.code)).not.toContain("options.unavailable");
  });

  it("is cut, not refused, when a list is too long and the sandbox's console only logs", async () => {
    // A sandbox's own console, as QuickJS's command line gives it: `log` and nothing else.
    const context = vm.createContext({ console: { log: () => undefined } });
    vm.runInContext(readFileSync(join(process.cwd(), "dist", "datum-pdf.program.js"), "utf8"), context);
    const call = vm.runInContext("globalThis.__datum_pdf", context) as (json: string) => Promise<string>;
    const items = Array.from({ length: MAX_DATA_SOURCE_ITEMS + 1 }, (_, i) => ({
      value: `v${i}`,
      label: `Label ${i}`
    }));
    const reply = await call(
      JSON.stringify(request([select("a", { data: { sourceId: "s" } })], { a: "v7" }, { a: items }))
    );
    expect(JSON.parse(reply)).toMatchObject({ ok: true });
    expect(reply).toContain("Label 7");
    expect(reply).not.toContain("options.unavailable");
  });
});

describe("the console of the program", () => {
  it("keeps the methods a scope has and gives it silent ones for the rest", () => {
    const log = (): void => undefined;
    const scope: Record<string, unknown> = { console: { log } };
    installPdfProgramPolyfills(scope);
    const console = scope.console as Record<string, () => unknown>;
    expect(console.log).toBe(log);
    expect(["info", "warn", "error", "debug", "trace"].map((method) => console[method]!())).toEqual(
      Array.from({ length: 5 }, () => undefined)
    );
  });
});
