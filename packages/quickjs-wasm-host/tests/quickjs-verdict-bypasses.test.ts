import { describe, expect, it } from "vitest";
import { WasmValidationHost, type ComponentNode } from "@argusvane/datum-engine";
import { createQuickJsValidationHost } from "../src/index.js";

/**
 * Bodies a sender makes up to have the sandbox accept what the form refuses, each judged through
 * the real program: a row index no double holds, a number sent as text (huge, or dodging `=`),
 * a checkbox answer that is no boolean, and an answer on a locked component that is not the
 * form's.
 */
const formOf = (...children: unknown[]): ComponentNode =>
  ({ id: "form", type: "form", configuration: {}, children: { content: children } }) as unknown as ComponentNode;

describe("the sandbox refuses bodies made to dodge the form's checks", async () => {
  const host = await createQuickJsValidationHost([]);
  const run = (form: ComponentNode, values: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    host.run({
      context: { formId: "f", values, locale: "en", form, ...extra } as never,
      policy: WasmValidationHost.STRICT_POLICY
    });
  const codes = (out: { errors: Array<{ code: string }> }) => out.errors.map((error) => error.code);

  describe("a row index past nine digits is no row of the form", () => {
    const form = formOf(
      {
        id: "lines",
        type: "dataGrid",
        configuration: { maxRows: 3 },
        collection: { collectionPath: "items" },
        children: {
          content: [
            { id: "sku", type: "text", configuration: { maxLength: 4 } },
            { id: "qty", type: "number", configuration: { min: 1, max: 5 } },
            { id: "total", type: "number", configuration: { max: 100 }, rules: { value: "row.qty * 2" } }
          ]
        }
      },
      { id: "grand", type: "number", configuration: {}, rules: { value: 'sum(pluck(lines, "total"))' } }
    );

    it("checks row 0", async () => {
      const out = await run(form, { "items[0].sku": "toolong", "items[0].qty": 99, "items[0].total": 1 });
      expect(codes(out)).toEqual(["maxLength", "number.max", "number.max"]);
    });

    for (const index of ["9007199254740993", "1000000000000000000000000", "1000000000"]) {
      it(`strips row ${index} rather than keep its unchecked cells`, async () => {
        const out = await run(form, {
          [`items[${index}].sku`]: "<script>",
          [`items[${index}].qty`]: "not a number",
          [`items[${index}].total`]: 99999
        });
        expect(out.errors).toEqual([]);
        expect(out.values).toEqual({ grand: 0 });
      });
    }
  });

  describe("a number field's answer is a JSON number", () => {
    const form = formOf(
      { id: "amount", type: "number", configuration: { required: true, min: 0 } },
      { id: "justification", type: "textarea", configuration: {}, rules: { requiredWhen: "amount > 10000" } },
      { id: "approver", type: "text", configuration: { required: true }, rules: { visibleWhen: "amount > 10000" } }
    );

    it("holds a large amount to the rules it turns on", async () => {
      expect(codes(await run(form, { amount: 20000 }))).toEqual(["required", "required"]);
    });

    for (const value of ["1e400", "9".repeat(400), "20000", " 12 "]) {
      it(`refuses ${JSON.stringify(value.slice(0, 12))} sent as text`, async () => {
        const out = await run(form, { amount: value });
        expect(codes(out)).toContain("number");
        expect(out.values).toBeUndefined();
      });
    }

    it('refuses "1" for a number a rule compares with =', async () => {
      const rated = formOf(
        { id: "rating", type: "number", configuration: { required: true, min: 1, max: 5 } },
        { id: "manager", type: "text", configuration: { required: true }, rules: { visibleWhen: "rating = 1" } }
      );
      expect(codes(await run(rated, { rating: 1 }))).toEqual(["required"]);
      expect(codes(await run(rated, { rating: "1" }))).toEqual(["number"]);
    });
  });

  describe("a lone checkbox's answer is true or false", () => {
    const form = formOf({ id: "newsletter", type: "checkbox", configuration: {} });

    for (const value of [true, false]) {
      it(`keeps ${String(value)}`, async () => {
        const out = await run(form, { newsletter: value });
        expect(out.errors).toEqual([]);
        expect(out.values).toEqual({ newsletter: value });
      });
    }

    for (const value of ["yes", "true", 5, { nested: true }, [1, 2]]) {
      it(`refuses ${JSON.stringify(value)} with checkbox`, async () => {
        const out = await run(form, { newsletter: value });
        expect(codes(out)).toEqual(["checkbox"]);
        expect(out.values).toBeUndefined();
      });
    }

    it("refuses a non-boolean on a required checkbox as checkbox, not required", async () => {
      const required = formOf({ id: "agree", type: "checkbox", configuration: { required: true } });
      expect(codes(await run(required, { agree: "yes" }))).toEqual(["checkbox"]);
      expect(codes(await run(required, { agree: false }))).toEqual(["required"]);
    });
  });

  describe("a file attachment goes through the field's storage", () => {
    it("refuses a url reference on a field that takes inline files", async () => {
      const form = formOf({ id: "doc", type: "file", configuration: {} });
      const out = await run(form, {
        doc: { storage: "url", name: "c.pdf", type: "application/pdf", size: 3, ref: "/templates/other.pdf" }
      });
      expect(codes(out)).toEqual(["file.storage"]);
      expect(out.values).toBeUndefined();
    });
  });

  describe("an answer on a locked component is the form's", () => {
    const form = formOf(
      { id: "plan", type: "text", configuration: { disabled: true }, rules: { defaultValue: '"basic"' } },
      { id: "price", type: "number", configuration: { readOnly: true }, rules: { defaultValue: "100" } },
      { id: "role", type: "text", configuration: {}, rules: { readonlyWhen: "true", defaultValue: '"member"' } },
      { id: "tier", type: "text", configuration: { readOnly: true }, rules: { defaultValue: "host.tier" } },
      { id: "nickname", type: "text", configuration: { readOnly: true } },
      { id: "copy", type: "text", configuration: { readOnly: true }, rules: { defaultValue: "plan" } },
      { id: "note", type: "text", configuration: {}, rules: { defaultValue: '"hello"' } }
    );
    const honest = { plan: "basic", price: 100, role: "member", nickname: "prefilled", copy: "anything", note: "x" };

    it("accepts the defaults the browser seeds, and leaves unlocked, undefaulted and derived ones alone", async () => {
      const out = await run(form, honest);
      expect(out.errors).toEqual([]);
      expect(out.values).toEqual(honest);
    });

    it("refuses forged answers by default, one field.locked each", async () => {
      const out = await run(form, { ...honest, plan: "enterprise", price: 1, role: "admin" });
      expect(out.errors.map((error) => [error.code, error.componentId])).toEqual([
        ["field.locked", "plan"],
        ["field.locked", "price"],
        ["field.locked", "role"]
      ]);
      expect(out.values).toBeUndefined();
    });

    it("refuses a locked answer left out, which the browser would have sent", async () => {
      const rest = Object.fromEntries(Object.entries(honest).filter(([key]) => key !== "plan"));
      expect(codes(await run(form, rest))).toEqual(["field.locked"]);
    });

    it("holds a default reading host. only when the server gave a host context", async () => {
      expect((await run(form, { ...honest, tier: "gold" })).errors).toEqual([]);
      const out = await run(form, { ...honest, tier: "gold" }, { hostContext: { tier: "silver" } });
      expect(out.errors.map((error) => [error.code, error.componentId])).toEqual([["field.locked", "tier"]]);
      expect((await run(form, { ...honest, tier: "silver" }, { hostContext: { tier: "silver" } })).errors).toEqual([]);
    });

    it('under lockedAnswers "reset" puts the form\'s answers back before the rules read them', async () => {
      const gated = formOf(
        { id: "plan", type: "text", configuration: { disabled: true }, rules: { defaultValue: '"basic"' } },
        {
          id: "seats",
          type: "number",
          configuration: { required: true },
          rules: { visibleWhen: 'plan = "pro"' }
        }
      );
      const refused = await run(gated, { plan: "pro" });
      expect(codes(refused)).toEqual(["field.locked", "required"]);
      const reset = await run(gated, { plan: "pro" }, { lockedAnswers: "reset" });
      expect(reset.errors).toEqual([]);
      expect(reset.values).toEqual({ plan: "basic" });
    });
  });
});
