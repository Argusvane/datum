import { describe, expect, it } from "vitest";
import type { CanonicalSubmission, FormDefinition } from "@argusvane/datum-engine";

import {
  HostContextError,
  InMemorySubmissionStore,
  createKernelValidator,
  createSubmissionService,
  errorResponse,
  type SubmissionValidator
} from "../src/index.js";

/**
 * The day `today()` and `age()` read is the host's (`today`), and it must be a real calendar date
 * as `YYYY-MM-DD`: the kernel treats any other day as absent and skips every clock-reading rule,
 * so the service refuses it as the host's mistake (a `HostContextError`) before anything is
 * judged or kept. It is never compared with the server's clock, and with no `today` the day is
 * the clock's local calendar date as before.
 */

const FORM: FormDefinition = {
  id: "day-form",
  version: "1",
  schemaVersion: "1",
  root: {
    id: "form",
    type: "form",
    configuration: {},
    children: {
      content: [
        {
          id: "reason",
          type: "text",
          configuration: {},
          rules: { requiredWhen: { formula: 'today() >= "2026-01-01"', run: "server" } }
        }
      ]
    }
  }
} as unknown as FormDefinition;

function envelope(): CanonicalSubmission {
  return {
    versionContext: {
      form: { id: FORM.id, version: FORM.version },
      client: { runtimeVersion: "1.0.0", rendererVersion: "1.0.0", schemaVersion: "1" }
    },
    submission: { locale: "en", values: {} }
  };
}

async function make(options: { today?: () => string; clock?: () => Date } = {}) {
  const days: unknown[] = [];
  const kernel = createKernelValidator();
  const validator: SubmissionValidator = {
    ...kernel,
    async validate(context) {
      days.push((context as unknown as { today?: unknown }).today);
      return kernel.validate(context);
    }
  };
  const store = new InMemorySubmissionStore();
  const service = createSubmissionService({ store, validator, ...options });
  await service.register(FORM);
  return { service, store, days };
}

const answering = (value: unknown) => (() => value) as () => string;

describe("SubmissionService: the host's today is a real calendar date", () => {
  it.each([
    ["a day February does not have", "2026-02-30"],
    ["29 February in a year that is not a leap year", "2026-02-29"],
    ["29 February 1900, a century that is not a leap year", "1900-02-29"],
    ["a 31st in a month of thirty days", "2026-04-31"],
    ["month 13", "2026-13-01"],
    ["month 00", "2026-00-10"],
    ["day 00", "2026-05-00"],
    ["day 32", "2026-01-32"],
    ["a month of one digit", "2026-1-05"],
    ["a day of one digit", "2026-01-5"],
    ["a year of two digits", "26-01-05"],
    ["slashes", "2026/01/05"],
    ["no hyphens", "20260105"],
    ["a date and a time", "2026-01-05T00:00:00Z"],
    ["a space before it", " 2026-01-05"],
    ["a space after it", "2026-01-05 "],
    ["a line end after it", "2026-01-05\n"],
    ["digits of another script", "٢٠٢٦-٠١-٠٥"],
    ["a word", "today"],
    ["empty text", ""],
    ["a Date", new Date(2026, 0, 5)],
    ["a number", 20260105],
    ["null", null],
    ["undefined", undefined]
  ])("refuses %s on a check and on a delivery, and keeps nothing", async (_name, day) => {
    const { service, store, days } = await make({ today: answering(day) });

    const checked = await service.validate({ document: envelope() }).catch((error: unknown) => error);
    expect(checked).toBeInstanceOf(HostContextError);
    expect(checked).toBeInstanceOf(TypeError);
    expect((checked as HostContextError).message).toContain("YYYY-MM-DD");
    expect(errorResponse(checked)).toEqual({ status: 503, body: { errors: [{ code: "server.unavailable" }] } });

    const delivered = await service
      .receive({ submissionKey: crypto.randomUUID(), document: envelope() })
      .catch((error: unknown) => error);
    expect(delivered).toBeInstanceOf(HostContextError);

    // Nothing was judged under the bad day, and nothing was kept.
    expect(days).toEqual([]);
    expect(await store.countRecords()).toBe(0);
  });

  it.each([
    ["an ordinary day", "2026-01-05"],
    ["29 February in a leap year", "2024-02-29"],
    ["29 February 2000, a century that is a leap year", "2000-02-29"],
    ["the last day of a year", "2025-12-31"],
    ["a 31st in a month that has one", "2026-07-31"]
  ])("judges under %s", async (_name, day) => {
    const { service, days } = await make({ today: () => day });
    const checked = await service.validate({ document: envelope() });
    expect(days).toEqual([day]);
    expect(checked.accepted).toBe(day < "2026-01-01");
  });

  it("does not compare the host's day with the clock, in either direction", async () => {
    const past = await make({ today: () => "1999-12-31", clock: () => new Date(2030, 0, 1) });
    expect((await past.service.validate({ document: envelope() })).accepted).toBe(true);
    expect(past.days).toEqual(["1999-12-31"]);

    const future = await make({ today: () => "2999-12-31", clock: () => new Date(2020, 0, 1) });
    expect((await future.service.validate({ document: envelope() })).accepted).toBe(false);
    expect(future.days).toEqual(["2999-12-31"]);
  });

  it("with no today, the day is still the clock's local calendar date", async () => {
    const byClock = await make({ clock: () => new Date(2026, 5, 1, 23, 59) });
    expect((await byClock.service.validate({ document: envelope() })).accepted).toBe(false);
    expect(byClock.days).toEqual(["2026-06-01"]);
  });

  it("reads the day again for each judgement, so a host that mends its day is judged", async () => {
    let day = "2026-02-30";
    const { service, days } = await make({ today: () => day });
    await expect(service.validate({ document: envelope() })).rejects.toBeInstanceOf(HostContextError);
    day = "2026-02-28";
    expect((await service.validate({ document: envelope() })).accepted).toBe(false);
    expect(days).toEqual(["2026-02-28"]);
  });
});
