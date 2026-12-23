import { describe, expect, it } from "vitest";
import type { CanonicalSubmission, ComponentNode, FormDefinition } from "@argusvane/datum-engine";
import {
  DEFAULT_FONT_PACK,
  createInProcessPdfProvider,
  handlePdfRequest,
  loadFontPack
} from "@argusvane/datum-pdf-kernel";

import { extractText } from "../../pdf-kernel/tests/helpers.js";
import {
  InMemorySubmissionStore,
  createKernelValidator,
  createProviderPdfRenderer,
  createSubmissionService,
  type SubmissionPdfRenderInput,
  type SubmissionServiceDeps,
  type SubmissionSettings
} from "../src/index.js";

/**
 * The record's PDF prints the label of a choice whose options come from a data source ("Canada"),
 * not the code it stores ("ca"), from the options the answers were judged with: the snapshot a
 * host already gives the service, re-keyed by component id as the PDF program reads it.
 */

const sourced = (id: string, sourceId: string, extra: Record<string, unknown> = {}, type = "select"): ComponentNode => {
  const { data, ...configuration } = extra;
  return { id, type, configuration: { label: id, ...configuration, data: { sourceId, ...(data as object) } } };
};

const FORM: FormDefinition = {
  id: "trip",
  version: "1",
  schemaVersion: "1",
  kinds: { "gcds-select": "select" },
  root: {
    id: "form",
    type: "form",
    configuration: { title: "Trip" },
    children: {
      content: [
        {
          id: "where",
          type: "fieldset",
          configuration: { legend: "Where" },
          children: { content: [sourced("country", "countries")] }
        },
        sourced("origin", "countries", {}, "gcds-select"),
        {
          id: "bags",
          type: "dataGrid",
          configuration: { label: "Bags" },
          collection: { collectionPath: "bags", itemFields: ["size"] },
          children: { content: [sourced("size", "sizes")] }
        },
        {
          id: "legs",
          type: "repeatingSection",
          configuration: { label: "Legs" },
          collection: { collectionPath: "legs", itemFields: ["class"] },
          children: { content: [sourced("class", "classes")] }
        },
        // Suggestions only, so an answer is taken whether or not the source is there.
        sourced("town", "towns", { data: { answersFree: true } })
      ]
    }
  }
};

const COUNTRIES = [
  { value: "ca", label: { default: "Canada", locales: { de: "Kanada" } } },
  { value: "fr", label: { default: "France", locales: { de: "Frankreich" } } }
];
const SIZES = [
  { value: "s1", label: "Cabin bag" },
  { value: "s2", label: "Trunk" }
];
const CLASSES = [{ value: "c1", label: "Economy" }];
const LISTS = { countries: COUNTRIES as never, sizes: SIZES, classes: CLASSES };
const VALUES = { country: "ca", origin: "fr", "bags[0].size": "s1", "bags[1].size": "s2", "legs[0].class": "c1" };

const envelope = (values: Record<string, unknown>, locale = "en"): CanonicalSubmission => ({
  versionContext: {
    form: { id: FORM.id, version: FORM.version },
    client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
  },
  submission: { locale, values }
});

async function deliver(
  values: Record<string, unknown>,
  options: {
    locale?: string;
    optionSnapshot?: SubmissionServiceDeps["optionSnapshot"];
    validation?: SubmissionSettings["validation"];
  }
) {
  const store = new InMemorySubmissionStore();
  const inner = createProviderPdfRenderer({
    provider: createInProcessPdfProvider(),
    fonts: await loadFontPack({ entries: DEFAULT_FONT_PACK.filter((entry) => entry.id.startsWith("dejavu-sans")) }),
    build: handlePdfRequest
  });
  const inputs: SubmissionPdfRenderInput[] = [];
  const service = createSubmissionService({
    store,
    validator: createKernelValidator(),
    pdf: { ...inner, render: (input) => (inputs.push(input), inner.render(input)) },
    ...(options.optionSnapshot ? { optionSnapshot: options.optionSnapshot } : {})
  });
  await service.register(FORM, {
    pdf: { enabled: true, sign: false, attachSubmission: false },
    ...(options.validation ? { validation: options.validation } : {})
  });
  const { record } = await service.receive({ document: envelope(values, options.locale) });
  expect(record.errors).toEqual([]);
  const pdf = record.pdf ? await service.getPdf(record.id) : undefined;
  return { record, input: inputs[0], text: pdf ? (await extractText(pdf.bytes)).join(" ") : "" };
}

describe("a sourced choice in the record's PDF", () => {
  it("prints its label, in a section, in each row of a grid and for a type mapped by kinds, asking the provider once", async () => {
    let asked = 0;
    const { text, record } = await deliver(VALUES, {
      optionSnapshot: () => {
        asked += 1;
        return LISTS;
      }
    });
    for (const label of ["Canada", "France", "Cabin bag", "Trunk", "Economy"]) {
      expect(text).toContain(label);
    }
    expect(text).not.toMatch(/\b(ca|fr|s1|s2|c1)\b/);
    expect(record.pdf?.warnings.join()).not.toContain("options.unavailable");
    expect(asked).toBe(1);
  });

  it("prints the labels of options registered beside the form, in the submission's locale", async () => {
    const validation = {
      unknownFields: "strip" as const,
      optionSnapshot: LISTS
    };
    const german = await deliver(VALUES, { locale: "de", validation });
    expect(german.text).toContain("Kanada");
    expect(german.text).toContain("Frankreich");
    expect(german.text).not.toContain("Canada");
    expect((await deliver(VALUES, { validation })).text).toContain("Canada");
  });

  it("still prints when a source is down: that answer as stored, the others by their labels", async () => {
    const { text, record } = await deliver({ ...VALUES, town: "ott" }, { optionSnapshot: () => LISTS });
    expect(record.pdf).toBeDefined();
    expect(text).toContain("ott");
    expect(text).toContain("Canada");
  });

  it("prints the value of an item with no label, reads a number as its text, and leaves out what is no item or no list", async () => {
    const { input, text, record } = await deliver(
      { country: "ca", origin: "7", town: "ott" },
      {
        optionSnapshot: () =>
          ({ countries: [{ value: "ca" }, { value: 7, label: "Seven" }, null, "x", {}], towns: "down" }) as never
      }
    );
    const countries = [
      { value: "ca", label: "ca" },
      { value: "7", label: "Seven" }
    ];
    expect(input?.optionSnapshot).toEqual({ country: countries, origin: countries });
    expect(text).toContain("Seven");
    expect(record.pdf?.warnings.join()).not.toContain("options.unavailable");
  });

  it("hands a renderer no snapshot when the host gave none", async () => {
    const { input } = await deliver({ town: "ott" }, {});
    expect(input).toBeDefined();
    expect(input && "optionSnapshot" in input).toBe(false);
  });
});
