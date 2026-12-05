import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SubmissionModeRegistry, type ComponentNode, type FormDefinition } from "@argusvane/datum-engine/core";
import { FormRuntime } from "@argusvane/datum-engine/runtime";
import {
  PDF_ABI_VERSION,
  renderFormPdf,
  runsText,
  walkPdfBlocks,
  type PdfBlock,
  type PdfDocument,
  type PdfDocumentInputs,
  type PdfKernelRequest,
  type PdfRenderProvider
} from "@argusvane/datum-engine/render";
import { ValidationPipeline } from "@argusvane/datum-engine";
import { createFontProvider } from "../src/fonts.js";
import { createInProcessPdfProvider } from "../src/in-process-provider.js";
import { handlePdfRequest } from "../src/program/entry.js";
import { createQuickJsPdfProvider, type QuickJsPdfProvider } from "../src/quickjs-provider.js";
import { ENV, extractText, fonts } from "./helpers.js";

/**
 * A cell's rules read per entry print the same rows wherever the PDF is made: the browser's PDF
 * (drawn from the runtime's `rowState` / `rowRequired`) and the server's (the program's `build` and
 * `document`, in-process and inside QuickJS, which work the per-entry states out from the rules as
 * the validation program does, or read the host's `effectiveRowStates`).
 */

const environment = { now: () => ENV.createdAt, newDocumentId: () => ENV.documentId };

function sectionOf(kind: "dataGrid" | "repeatingSection", cells: unknown[]): ComponentNode {
  return (kind === "dataGrid"
    ? {
        id: "items",
        type: "dataGrid",
        configuration: { label: "Lines" },
        collection: { collectionPath: "items" },
        children: { content: cells }
      }
    : {
        id: "items",
        type: "repeatingSection",
        configuration: { label: "Lines" },
        collection: { collectionPath: "items" },
        children: { content: cells }
      }) as unknown as ComponentNode;
}

function definitionOf(section: ComponentNode): FormDefinition {
  return {
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: { title: "Rows" }, children: { content: [section] } }
  } as FormDefinition;
}

function runtimeOf(definition: FormDefinition, values: Record<string, unknown>): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "standard", validate: true, sign: false, serverValidation: false });
  const runtime = new FormRuntime(definition, {
    submissionModes: modes,
    validationPipeline: new ValidationPipeline([])
  });
  // Two entries: a data grid starts with its one row already there.
  const grid = (definition.root.children?.content ?? []).some((node) => node.type === "dataGrid");
  for (let at = grid ? 1 : 0; at < 2; at += 1) {
    (runtime as unknown as { addRow(path: string): number }).addRow("items");
  }
  for (const [key, value] of Object.entries(values)) {
    runtime.setValue(key, value);
  }
  return runtime;
}

/** Each drawn block's component and text, in document order: what the rows print. */
function drawn(document: PdfDocument): string[] {
  const out: string[] = [];
  walkPdfBlocks(document.blocks, (block: PdfBlock) => {
    const id = "componentId" in block && typeof block.componentId === "string" ? block.componentId : "";
    if (block.kind === "labelValue") {
      out.push(`${id}|${block.label}|${runsText(block.value)}`);
    } else if (block.kind === "widget") {
      out.push(
        `${id}|widget|${block.field.name}|${String(block.field.value ?? "")}|${String(block.field.required ?? false)}`
      );
    } else if ("runs" in block && Array.isArray(block.runs)) {
      out.push(`${id}|${runsText(block.runs)}`);
    }
  });
  return out;
}

async function browserPdf(
  definition: FormDefinition,
  values: Record<string, unknown>,
  layout?: unknown
): Promise<{ document: PdfDocument; bytes: Uint8Array; printed: Record<string, unknown> }> {
  const runtime = runtimeOf(definition, values);
  const inProcess = createInProcessPdfProvider();
  let captured: PdfDocument | undefined;
  const provider: PdfRenderProvider = {
    ...inProcess,
    id: "capture",
    abiVersion: inProcess.abiVersion,
    render: async (request) => {
      captured = request.document;
      return inProcess.render(request);
    }
  };
  const result = await renderFormPdf(
    runtime,
    { provider, environment, fonts: createFontProvider(await fonts()) },
    layout !== undefined ? ({ layout } as never) : {}
  );
  // What the server is sent: the answers the browser printed, with the hidden ones it withheld
  // put back, so the program has to leave them out on its own.
  const raw = runtime.formValues();
  const printed: Record<string, unknown> = { ...runtime.printableValues() };
  for (const key of Object.keys(raw)) {
    if (!(key in printed) && raw[key] !== undefined) {
      printed[key] = raw[key];
    }
  }
  return { document: captured!, bytes: result.bytes, printed };
}

function inputsOf(definition: FormDefinition, values: Record<string, unknown>, layout?: unknown): PdfDocumentInputs {
  return {
    form: definition.root,
    values,
    locale: "en",
    ...(layout !== undefined ? { layout: layout as never } : {})
  };
}

async function serverBuild(inputs: PdfDocumentInputs): Promise<PdfDocument> {
  const response = await handlePdfRequest({ abi: PDF_ABI_VERSION, op: "build", ...inputs } as PdfKernelRequest);
  if (response.ok !== true || response.op !== "build" || response.document === undefined) {
    throw new Error(JSON.stringify(response));
  }
  return response.document;
}

const FIELDS_LAYOUT = {
  id: "fields",
  kind: "generated",
  root: {
    id: "d",
    type: "pdf-document",
    configuration: {},
    children: {
      body: [
        {
          id: "r",
          type: "pdf-repeat",
          configuration: { collectionPath: "items" },
          children: {
            row: [{ id: "fb", type: "pdf-field", configuration: { componentId: "b", rendition: "field" } }]
          }
        }
      ]
    }
  }
};

describe("a cell's per-row rules print the same rows in the browser's PDF and the server's", () => {
  let quickJs: QuickJsPdfProvider;

  beforeAll(async () => {
    quickJs = await createQuickJsPdfProvider();
  }, 60_000);

  afterAll(() => {
    quickJs.dispose();
  });

  for (const kind of ["dataGrid", "repeatingSection"] as const) {
    it(`draws a cell only in the rows its visibleWhen holds for (${kind})`, async () => {
      const definition = definitionOf(
        sectionOf(kind, [
          { id: "a", type: "checkbox", configuration: { label: "Has a second ID" } },
          { id: "b", type: "text", configuration: { label: "Second ID" }, rules: { visibleWhen: "row.a" } }
        ])
      );
      const values = {
        "items[0].a": false,
        "items[0].b": "HIDDEN-0",
        "items[1].a": true,
        "items[1].b": "SHOWN-1"
      };
      const browser = await browserPdf(definition, values);
      // The server prints the answers as they were sent, the hidden one among them: the per-row
      // state leaves it out, as the browser's PDF does.
      const inputs = inputsOf(definition, browser.printed);
      const server = await serverBuild(inputs);
      expect(drawn(server)).toEqual(drawn(browser.document));
      expect(drawn(server).join("\n")).toContain("SHOWN-1");
      expect(drawn(server).join("\n")).not.toContain("HIDDEN-0");

      const request = { abi: PDF_ABI_VERSION, op: "document" as const, ...inputs, fonts: await fonts(), env: ENV };
      const inProcessText = await extractText((await createInProcessPdfProvider().document!(request)).bytes);
      const quickJsText = await extractText((await quickJs.document(request)).bytes);
      const browserText = await extractText(browser.bytes);
      expect(quickJsText).toEqual(inProcessText);
      expect(inProcessText).toEqual(browserText);
      expect(browserText.join("\n")).toContain("SHOWN-1");
      expect(browserText.join("\n")).not.toContain("HIDDEN-0");
    }, 60_000);
  }

  it("marks a cell required, and makes it read-only, in the rows its rules hold for (fillable fields)", async () => {
    const definition = definitionOf(
      sectionOf("repeatingSection", [
        { id: "a", type: "checkbox", configuration: { label: "Needs a reason" } },
        {
          id: "b",
          type: "text",
          configuration: { label: "Reason" },
          rules: { requiredWhen: "row.a", visibleWhen: "rowIndex() < 3" }
        }
      ])
    );
    const values = { "items[0].a": false, "items[0].b": "no", "items[1].a": true, "items[1].b": "yes" };
    const browser = await browserPdf(definition, values, FIELDS_LAYOUT);
    const inputs = inputsOf(definition, browser.printed, FIELDS_LAYOUT);
    const server = await serverBuild(inputs);
    const widgets = drawn(server).filter((line) => line.startsWith("b|widget"));
    expect(widgets).toEqual(["b|widget|items[0].b|no|false", "b|widget|items[1].b|yes|true"]);
    expect(drawn(server)).toEqual(drawn(browser.document));
  }, 60_000);

  it("keys a row after a gap by its own entry index, as the per-entry states are keyed", async () => {
    const definition = definitionOf(
      sectionOf("repeatingSection", [
        { id: "a", type: "checkbox", configuration: { label: "Show" } },
        { id: "b", type: "text", configuration: { label: "Note" }, rules: { visibleWhen: "row.a" } }
      ])
    );
    const server = await serverBuild(
      inputsOf(definition, {
        "items[0].a": true,
        "items[0].b": "SHOWN-0",
        "items[2].a": false,
        "items[2].b": "HIDDEN-2"
      })
    );
    expect(drawn(server).join("\n")).toContain("SHOWN-0");
    expect(drawn(server).join("\n")).not.toContain("HIDDEN-2");
  }, 60_000);

  it("marks a field its form-level requiredWhen holds for as required, as the browser's PDF does", async () => {
    const definition = definitionOf(
      sectionOf("repeatingSection", [{ id: "a", type: "checkbox", configuration: { label: "A" } }])
    );
    const content = definition.root.children!.content!;
    content.unshift(
      { id: "needs", type: "checkbox", configuration: { label: "Needs a reason" } },
      { id: "reason", type: "text", configuration: { label: "Reason" }, rules: { requiredWhen: "needs" } },
      { id: "other", type: "text", configuration: { label: "Other" }, rules: { requiredWhen: "not(needs)" } }
    );
    const layout = {
      id: "top",
      kind: "generated",
      root: {
        id: "d",
        type: "pdf-document",
        configuration: {},
        children: {
          body: ["reason", "other"].map((componentId) => ({
            id: `f-${componentId}`,
            type: "pdf-field",
            configuration: { componentId, rendition: "field" }
          }))
        }
      }
    };
    const values = { needs: true, reason: "because", other: "x" };
    const browser = await browserPdf(definition, values, layout);
    const server = await serverBuild(inputsOf(definition, browser.printed, layout));
    expect(drawn(server).filter((line) => line.includes("|widget|"))).toEqual([
      "reason|widget|reason|because|true",
      "other|widget|other|x|false"
    ]);
    expect(drawn(server)).toEqual(drawn(browser.document));
    // A host's own requiredness beside its states wins; without it only the tick marks a field.
    const hosted = await serverBuild({
      ...inputsOf(definition, values, layout),
      effectiveStates: {},
      effectiveRequired: { other: true }
    });
    expect(drawn(hosted).filter((line) => line.includes("|widget|"))).toEqual([
      "reason|widget|reason|because|false",
      "other|widget|other|x|true"
    ]);
  }, 60_000);

  it("reads a host's effectiveRowStates and effectiveRowRequired beside its effectiveStates", async () => {
    const definition = definitionOf(
      sectionOf("repeatingSection", [
        { id: "a", type: "checkbox", configuration: { label: "A" } },
        { id: "b", type: "text", configuration: { label: "B" } }
      ])
    );
    const values = { "items[0].a": true, "items[0].b": "ROW-0", "items[1].a": true, "items[1].b": "ROW-1" };
    const hidden = {
      visible: false,
      disabled: false,
      readonly: false,
      runValidation: false,
      requiredApplies: false,
      submitValue: false,
      clearValue: false
    };
    const server = await serverBuild({
      ...inputsOf(definition, values, FIELDS_LAYOUT),
      effectiveStates: {},
      effectiveRowStates: { "items[1]": { b: hidden } },
      effectiveRowRequired: { "items[0]": { b: true } }
    });
    const widgets = drawn(server).filter((line) => line.startsWith("b|widget"));
    expect(widgets).toEqual(["b|widget|items[0].b|ROW-0|true"]);
    // With effectiveStates and no row states, every entry takes the form-level state.
    const formLevel = await serverBuild({ ...inputsOf(definition, values, FIELDS_LAYOUT), effectiveStates: {} });
    expect(drawn(formLevel).filter((line) => line.startsWith("b|widget"))).toEqual([
      "b|widget|items[0].b|ROW-0|false",
      "b|widget|items[1].b|ROW-1|false"
    ]);
  }, 60_000);
});
