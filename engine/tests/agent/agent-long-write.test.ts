import { describe, expect, it } from "vitest";

import { RESULT_BYTE_LIMIT, jsonByteLength } from "../../form-engine/agent/result-caps.js";
import { agentBuilder, okOf, refusalOf } from "../fixtures/agent-builder.js";
import { agentSetup, bigForm } from "../fixtures/agent-form.js";
import { tryPage } from "../fixtures/agent-builder-try-fakes.js";

/**
 * A write whose own result is over the output cap: `ok: false` says nothing happened, so a call that
 * changed something answers `ok: true` in short, and only a read is refused `too-large`.
 */

type Row = Record<string, unknown>;

describe("a write whose result is too long to return", () => {
  it("add_components: the components are in, undone in one step, and the first twenty are named", async () => {
    const builder = agentBuilder();
    const before = builder.controller.snapshot();
    const components = Array.from({ length: 400 }, (_, at) => ({
      type: "text",
      id: `added_${at}`,
      label: `Added field number ${at} with a label long enough to count in the result`
    }));
    const result = okOf<Row>((await builder.execute("add_components", { components })) as never);
    expect(result).toMatchObject({
      tool: "add_components",
      builder: builder.registration.handle,
      revision: builder.registration.revision(),
      truncated: true,
      undo: { steps: 1 },
      note: [
        "The change was made; its result was too long to return. Do not send it again; read it with get_form, or with this tool's own read action where it has one."
      ]
    });
    const named = result.componentIds as string[];
    expect(named).toHaveLength(20);
    expect(named.every((id) => builder.controller.getProperty(id, "label") !== undefined)).toBe(true);
    expect(jsonByteLength(result)).toBeLessThan(RESULT_BYTE_LIMIT);
    okOf(await builder.execute("history", { action: "undo" }));
    expect(builder.controller.snapshot()).toEqual(before);
  });

  it("set_answers and undo_agent_changes: the answers are stored, then put back", async () => {
    const setup = agentSetup(bigForm(200));
    const answers = Object.fromEntries(Array.from({ length: 200 }, (_, at) => [`field_${at}`, "x".repeat(300)]));
    const written = await setup.ok("set_answers", { answers });
    expect(written).toMatchObject({
      truncated: true,
      undoable: true,
      note: ["The change was made; its result was too long to return. Do not send it again; read it with get_answers."]
    });
    expect(written.paths).toHaveLength(20);
    expect((written.paths as string[]).every((path) => path in answers)).toBe(true);
    expect(Object.keys(setup.runtime.formValues())).toHaveLength(200);
    // The put-back values are the long ones here.
    await setup.ok("set_answers", { answers: Object.fromEntries(Object.keys(answers).map((path) => [path, "y"])) });
    expect(await setup.ok("undo_agent_changes", { scope: "last" })).toMatchObject({ truncated: true });
    expect(setup.runtime.formValues()).toEqual(answers);
  });

  it("carries the warnings and what the person changed, as any result does", async () => {
    const setup = agentSetup(bigForm(200));
    await setup.ok("get_answers");
    setup.runtime.setValue("field_199", "person");
    const answers = Object.fromEntries(Array.from({ length: 40 }, (_, at) => [`field_${at}`, "x".repeat(2_000)]));
    const written = await setup.ok("set_answers", { answers, unheard: 1 });
    expect(written).toMatchObject({ truncated: true, alsoChanged: ["field_199"] });
    expect(written.warnings).toHaveLength(1);
  });

  it("try_it: the tried answers are typed, though the builder's own revision stands", async () => {
    const page = tryPage({
      root: bigForm(200).root,
      tryIt: { trying: true }
    });
    const answers = Object.fromEntries(Array.from({ length: 200 }, (_, at) => [`field_${at}`, "x".repeat(400)]));
    const result = okOf<Row>((await page.builder.execute("try_it", { action: "fill", answers })) as never);
    expect(result).toMatchObject({ truncated: true, componentIds: [] });
    expect(page.tryIt.runtime.state().values.field_199).toBe("x".repeat(400));
  });

  it("a read, and a write that changed nothing, are refused as before", async () => {
    const setup = agentSetup(bigForm(500));
    expect(await setup.refused("describe_form", { limit: 500 })).toMatchObject({
      code: "too-large",
      hint: "Use offset/limit, a narrower scope, or paths."
    });
    const builder = agentBuilder({ registrarOptions: { resultByteLimit: 40 } });
    const nothing = refusalOf(await builder.execute("history", { action: "undo" }));
    expect(nothing.code).toBe("too-large");
  });
});
