import { describe, expect, it } from "vitest";
import type { CanonicalSubmission, FormDefinition } from "@argusvane/datum-engine";

import {
  HostContextError,
  InMemorySubmissionStore,
  createKernelValidator,
  createSubmissionService,
  type ChoiceOptions,
  type SubmissionValidator
} from "../src/index.js";

/**
 * The options a host's pages drew for a choice whose source they name at a property path of
 * their own (`lookup.source` here), which the definition does not carry at `data.sourceId`: the
 * host hands the same list per call (`receive(input, { choiceOptions })`,
 * `validate(input, { choiceOptions })`), and the answer is held to it. Without it, such a choice
 * takes any answer of its shape.
 */

const FORM: FormDefinition = {
  id: "drawn",
  version: "1",
  schemaVersion: "1",
  root: {
    id: "form",
    type: "form",
    configuration: { title: "Drawn" },
    children: {
      content: [
        { id: "province", type: "select", configuration: { lookup: { source: "provinces" } } },
        { id: "pets", type: "checkboxes", configuration: { lookup: { source: "pets" } } },
        { id: "colour", type: "select", configuration: { options: [{ value: "red", label: "Red" }] } }
      ]
    }
  }
};

function envelope(values: Record<string, unknown>, locale = "en"): CanonicalSubmission {
  return {
    versionContext: {
      form: { id: FORM.id, version: FORM.version },
      client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
    },
    submission: { locale, values }
  };
}

async function serviceWith(validator: SubmissionValidator = createKernelValidator()) {
  let n = 0;
  const service = createSubmissionService({
    store: new InMemorySubmissionStore(),
    validator,
    ids: () => `rec-${++n}`
  });
  await service.register(FORM);
  return service;
}

const codes = (errors: ReadonlyArray<{ code: string; componentId?: string }>) =>
  errors.map((error) => `${error.componentId ?? "-"}:${error.code}`);

const DRAWN: ChoiceOptions = {
  province: [
    { value: "ON", label: "Ontario" },
    { value: "QC", label: "Quebec" }
  ],
  pets: [{ value: "cat" }, { value: "dog" }]
};

describe("the submissions service's choiceOptions", () => {
  it("takes any answer of its shape to a choice with no options in the definition when none are given", async () => {
    const service = await serviceWith();
    expect(
      codes((await service.validate({ document: envelope({ province: "BC", pets: { emu: true } }) })).errors)
    ).toEqual([]);
    // The shape is still held: a number is no select's answer, a text no checkbox group's.
    expect(codes((await service.validate({ document: envelope({ province: 5, pets: "cat" }) })).errors)).toEqual([
      "province:option.notAllowed",
      "pets:option.notAllowed"
    ]);
  });

  it("holds each named choice to the options given, in validate and receive", async () => {
    const service = await serviceWith();
    const fine = envelope({ province: "QC", pets: { cat: true, emu: false } });
    expect(codes((await service.validate({ document: fine }, { choiceOptions: DRAWN })).errors)).toEqual([]);
    const off = envelope({ province: "BC", pets: { emu: true } });
    expect(codes((await service.validate({ document: off }, { choiceOptions: DRAWN })).errors)).toEqual([
      "province:option.notAllowed",
      "pets:option.notAllowed"
    ]);
    const kept = await service.receive({ document: off, submissionKey: "k-1" }, { choiceOptions: DRAWN });
    expect(kept.record.status).toBe("rejected");
    const taken = await service.receive({ document: fine, submissionKey: "k-2" }, { choiceOptions: DRAWN });
    expect(taken.record.status).toBe("accepted");
    // A choice with inline options given a list of the host's is held to that list.
    expect(
      codes(
        (
          await service.validate(
            { document: envelope({ colour: "red" }) },
            { choiceOptions: { colour: [{ value: "blue" }] } }
          )
        ).errors
      )
    ).toEqual(["colour:option.notAllowed"]);
  });

  it("hands the sandbox the list with its labels read in the submission's locale", async () => {
    const seen: unknown[] = [];
    const kernel = createKernelValidator();
    const service = await serviceWith({
      id: kernel.id,
      validate: (context) => {
        seen.push((context as { choiceOptions?: unknown }).choiceOptions);
        return kernel.validate(context);
      }
    });
    const localized = {
      province: [{ value: "QC", label: { default: "Quebec", locales: { fr: "Québec" } } }]
    } as unknown as ChoiceOptions;
    await service.validate({ document: envelope({ province: "QC" }, "fr") }, { choiceOptions: localized });
    expect(seen).toEqual([{ province: [{ value: "QC", label: "Québec" }] }]);
    await service.validate({ document: envelope({ province: "QC" }) });
    expect(seen[1]).toBeUndefined();
  });

  it("refuses choiceOptions that is no plain object of lists as the host's mistake", async () => {
    const service = await serviceWith();
    const document = envelope({ province: "QC" });
    for (const bad of [null, "province", [DRAWN.province], new Map(), { province: "QC" }, { province: { QC: true } }]) {
      await expect(
        service.validate({ document }, { choiceOptions: bad as unknown as ChoiceOptions }),
        JSON.stringify(bad)
      ).rejects.toBeInstanceOf(HostContextError);
      await expect(
        service.receive({ document, submissionKey: "bad" }, { choiceOptions: bad as unknown as ChoiceOptions })
      ).rejects.toBeInstanceOf(HostContextError);
    }
    // A record with no prototype is a plain object.
    const bare = Object.assign(Object.create(null) as ChoiceOptions, { province: [{ value: "QC" }] });
    expect(codes((await service.validate({ document }, { choiceOptions: bare })).errors)).toEqual([]);
  });
});
