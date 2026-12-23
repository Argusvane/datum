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
    form?: FormDefinition;
  }
) {
  const form = options.form ?? FORM;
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
  await service.register(form, {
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

  it("prints the value of an item with no label or a blank one, reads a number as its text, and leaves out what is no item or no list", async () => {
    const { input, text, record } = await deliver(
      { country: "ca", origin: "7", town: "ott" },
      {
        optionSnapshot: () =>
          ({
            countries: [{ value: "ca", label: "" }, { value: 7, label: "Seven" }, null, "x", {}, { value: "de" }],
            towns: "down"
          }) as never
      }
    );
    const countries = [
      { value: "ca", label: "ca" },
      { value: "7", label: "Seven" },
      { value: "de", label: "de" }
    ];
    expect(input?.optionSnapshot).toEqual({ country: countries, origin: countries });
    expect(text).toContain("COUNTRY ca");
    expect(text).toContain("Seven");
    expect(record.pdf?.warnings.join()).not.toContain("options.unavailable");
  });

  it("hands a renderer no snapshot when the host gave none", async () => {
    const { input } = await deliver({ town: "ott" }, {});
    expect(input).toBeDefined();
    expect(input && "optionSnapshot" in input).toBe(false);
  });

  it("sends of a long list only what the choice's own answers name, in the list's order, past the engine's cap too", async () => {
    const form: FormDefinition = {
      ...FORM,
      root: {
        ...FORM.root,
        children: {
          content: [
            sourced("town", "towns"),
            sourced("home", "towns", { dataKey: "from" }),
            sourced("seen", "towns", {}, "checkboxes"),
            {
              id: "stops",
              type: "dataGrid",
              configuration: { label: "Stops" },
              collection: { collectionPath: "stops", itemFields: ["stop"] },
              children: { content: [sourced("stop", "towns")] }
            },
            sourced("unanswered", "towns")
          ]
        }
      }
    };
    const towns = Array.from({ length: 6000 }, (_, i) => ({ value: `t${i}`, label: `Town ${i}` }));
    const item = (i: number) => ({ value: `t${i}`, label: `Town ${i}` });
    const { input, text, record } = await deliver(
      {
        town: "t5500",
        from: "t7",
        seen: { t5999: true, t12: true },
        "stops[0].stop": "t5501",
        "stops[1].stop": "t3"
      },
      { form, optionSnapshot: () => ({ towns }) }
    );
    expect(input?.optionSnapshot).toEqual({
      town: [item(5500)],
      home: [item(7)],
      seen: [item(12), item(5999)],
      stop: [item(3), item(5501)],
      unanswered: []
    });
    for (const label of ["Town 5500", "Town 7", "Town 12", "Town 5999", "Town 3", "Town 5501"]) {
      expect(text).toContain(label);
    }
    expect(record.pdf?.warnings).toEqual([]);
  });

  it("keeps all the options of one print within a size, the chosen ones first, and says when it left some out", async () => {
    const ids = Array.from({ length: 80 }, (_, i) => `c${i}`);
    const form: FormDefinition = {
      ...FORM,
      root: { ...FORM.root, children: { content: ids.map((id) => sourced(id, "towns")) } }
    };
    const towns = Array.from({ length: 500 }, (_, i) => ({ value: `t${i}`, label: `Town ${i}` }));
    const { input, text, record } = await deliver(Object.fromEntries(ids.map((id) => [id, "t499"])), {
      form,
      optionSnapshot: () => ({ towns })
    });
    const sizes = ids.map((id) => input?.optionSnapshot?.[id]?.length);
    expect(JSON.stringify(input?.optionSnapshot).length).toBeLessThan(1024 * 1024);
    expect(sizes[0]).toBe(500);
    expect(sizes.at(-1)).toBe(1);
    expect(text.match(/Town 499/g)).toHaveLength(ids.length);
    expect(record.pdf?.warnings.join()).toContain(
      `pdf.options: the form's option lists are too long together for one PDF; ${sizes.filter((size) => size === 1).length} of its choices`
    );
  });
});
