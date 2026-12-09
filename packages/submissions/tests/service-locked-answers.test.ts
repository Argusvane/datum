import { afterAll, describe, expect, it } from "vitest";
import { sandboxProgramHost } from "./fixtures/sandbox-host.js";
import type { CanonicalSubmission, FormDefinition } from "@argusvane/datum-engine";

import {
  InMemorySubmissionStore,
  createKernelValidator,
  createProgramHostValidator,
  createSubmissionService,
  type SubmissionValidator
} from "../src/index.js";

/**
 * An answer on a disabled or read-only component that is not its default was not typed into the
 * form: the service refuses it by default, and under `validation.lockedAnswers: "reset"` puts the
 * default back and judges the rest, whichever way the server judges.
 */

const FORM: FormDefinition = {
  id: "plans",
  version: "1.0.0",
  schemaVersion: "1.0.0",
  root: {
    id: "form",
    type: "form",
    configuration: { title: "Plans" },
    children: {
      content: [
        { id: "plan", type: "text", configuration: { disabled: true }, rules: { defaultValue: '"basic"' } },
        { id: "price", type: "number", configuration: { readOnly: true }, rules: { defaultValue: "100" } },
        { id: "name", type: "text", configuration: { required: true } }
      ]
    }
  }
};

function envelopeOf(values: Record<string, unknown>): CanonicalSubmission {
  return {
    versionContext: {
      form: { id: FORM.id, version: FORM.version },
      client: { runtimeVersion: "1.0.0", rendererVersion: "1.0.0", schemaVersion: "1.0.0" }
    },
    submission: { locale: "en", values }
  };
}

const quickJsPromise = sandboxProgramHost();

afterAll(async () => {
  (await quickJsPromise).dispose();
});

async function validators(): Promise<Array<[string, SubmissionValidator]>> {
  return [
    ["kernel", createKernelValidator()],
    ["quickjs", createProgramHostValidator(await quickJsPromise)]
  ];
}

async function serviceFor(
  validator: SubmissionValidator,
  settings?: Parameters<ReturnType<typeof createSubmissionService>["register"]>[1]
) {
  const store = new InMemorySubmissionStore();
  let n = 0;
  const service = createSubmissionService({ store, validator, ids: () => `rec-${++n}` });
  await service.register(FORM, settings);
  return service;
}

describe("SubmissionService: answers on locked components", () => {
  it("accepts the defaults and refuses anything else, by default", async () => {
    for (const [label, validator] of await validators()) {
      const service = await serviceFor(validator);
      expect(
        await service.validate({ document: envelopeOf({ plan: "basic", price: 100, name: "Ada" }) }),
        label
      ).toEqual({ accepted: true, errors: [] });
      const forged = await service.validate({ document: envelopeOf({ plan: "pro", price: 1, name: "Ada" }) });
      expect(
        forged.errors.map((error) => `${error.componentId}:${error.code}`),
        label
      ).toEqual(["plan:field.locked", "price:field.locked"]);
    }
  });

  it('puts the defaults back under lockedAnswers "reset", and stores them', async () => {
    for (const [label, validator] of await validators()) {
      const service = await serviceFor(validator, {
        validation: { unknownFields: "strip", lockedAnswers: "reset" },
        receipt: { showRecordId: true }
      });
      const received = await service.receive({
        submissionKey: crypto.randomUUID(),
        document: envelopeOf({ plan: "pro", price: 1, name: "Ada" })
      });
      expect(received.record.status, label).toBe("accepted");
      expect(received.record.values, label).toEqual({ plan: "basic", price: 100, name: "Ada" });
    }
  });

  it("refuses a change on a field a rule only the server applies locked as field.lockedByServer", async () => {
    // The browser ignores a `run: "server"` rule and leaves `tier` editable; the server decides
    // the rule on its own values and finds it locked.
    const form: FormDefinition = {
      ...FORM,
      id: "tiers",
      root: {
        id: "form",
        type: "form",
        configuration: { title: "Tiers" },
        children: {
          content: [
            { id: "name", type: "text", configuration: { required: true } },
            {
              id: "tier",
              type: "text",
              configuration: {},
              rules: { defaultValue: '"basic"', readonlyWhen: { formula: 'name = "Ada"', run: "server" } }
            }
          ]
        }
      }
    };
    const document = (values: Record<string, unknown>): CanonicalSubmission => ({
      ...envelopeOf(values),
      versionContext: { ...envelopeOf(values).versionContext, form: { id: form.id, version: form.version } }
    });
    for (const [label, validator] of await validators()) {
      const service = createSubmissionService({ store: new InMemorySubmissionStore(), validator });
      await service.register(form);
      const changed = await service.validate({ document: document({ name: "Ada", tier: "pro" }) });
      expect(
        changed.errors.map((error) => `${error.componentId}:${error.code}`),
        label
      ).toEqual(["tier:field.lockedByServer"]);
      expect(await service.validate({ document: document({ name: "Grace", tier: "pro" }) }), label).toEqual({
        accepted: true,
        errors: []
      });
    }
  });
});
