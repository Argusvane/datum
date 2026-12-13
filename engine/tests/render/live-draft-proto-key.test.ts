// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";

import { definitionOf, mounted, quiet, runtimeOf, unmountAll } from "../live-chrome-harness.js";

/*
 * A draft parsed from storage can carry a `__proto__` key in its values. Hydrating it reaches
 * nothing on Object.prototype, and the drawn field does not read an inherited answer from it.
 */

afterEach(unmountAll);

const form = definitionOf([{ id: "name", type: "text", configuration: { label: "Name" } }]);

it("a draft's __proto__ key pollutes nothing and is not drawn as an answer", async () => {
  quiet();
  const runtime = runtimeOf(form);
  const m = await mounted(form, { runtime });
  const draft = JSON.parse(
    `{"id":"d","formId":${JSON.stringify(form.id)},"values":{"__proto__":{"name":"inherited","polluted":"yes"},"constructor":"c"},"state":{"mode":"normal","visitedSteps":[],"completedSteps":[]}}`
  );
  await runtime.hydrateFromDraft(draft);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await m.form.updated();

  expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  expect(({} as Record<string, unknown>)["name"]).toBeUndefined();
  const input = m.root.querySelector<HTMLInputElement>('.datum-live-field[data-component-id="name"] input');
  expect(input?.value).toBe("");
});
