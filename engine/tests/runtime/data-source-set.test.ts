import { describe, expect, it, vi } from "vitest";

import { defineDataSources } from "../../form-engine/data/host/data-source-set.js";
import { StaticDataSourceProvider } from "../../form-engine/data/providers/static-data-source-provider.js";
import { RemoteDataSourceProvider } from "../../form-engine/data/providers/remote-data-source-provider.js";
import { DataSourceProviderRegistry } from "../../form-engine/data/providers/data-source-provider-registry.js";
import { DataSourceRegistry } from "../../form-engine/registry/data-sources/data-source-registry.js";
import { RegisteredClientDataSourceRuntime } from "../../form-engine/data/client/registered-client-data-source-runtime.js";
import {
  createHostDataSourceResolver,
  resolveThroughDataSourceSet,
  timedDataSourceSet,
  withDataSourceTimeout
} from "../../form-engine/render/core/host-data-sources.js";
import { buildRuntimeRenderOutput } from "../../form-engine/render/core/runtime-render-bridge.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import type { DataSourceContext, DataSourceRequest } from "../../form-engine/core/schema/contracts.js";

const COUNTRIES = [
  { value: "CA", label: "Canada" },
  { value: "US", label: "United States" }
];

describe("defineDataSources", () => {
  it("serves a fixed list, copied so callers cannot edit the definition", async () => {
    const sources = defineDataSources({ countries: COUNTRIES });
    const first = await sources.load("countries");
    first.items[0]!.label = "changed";
    const second = await sources.load("countries");
    expect(second.items[0]?.label).toBe("Canada");
    expect(sources.has("countries")).toBe(true);
    expect(sources.has("cities")).toBe(false);
    expect(sources.ids()).toEqual(["countries"]);
  });

  it("calls a loader with the request and a context carrying the environment, accepting a bare array back", async () => {
    const seen: Array<{ request: DataSourceRequest; context: DataSourceContext }> = [];
    const sources = defineDataSources({
      cities: (request, context) => {
        seen.push({ request, context });
        return context.values?.country === "CA" ? [{ value: "YOW", label: "Ottawa" }] : { items: [] };
      }
    });
    const result = await sources.load("cities", { limit: 5 }, { locale: "fr-CA", values: { country: "CA" } });
    expect(result.items).toEqual([{ value: "YOW", label: "Ottawa" }]);
    expect(seen[0]?.request).toEqual({ sourceId: "cities", query: { limit: 5 } });
    expect(seen[0]?.context).toEqual({ locale: "fr-CA", values: { country: "CA" }, environment: "client" });
    expect((await sources.load("cities", {}, { values: { country: "US" } })).items).toEqual([]);
  });

  it("wraps a provider, honouring the environment it declares", async () => {
    const sources = defineDataSources({
      countries: new StaticDataSourceProvider("static-countries", COUNTRIES),
      products: new RemoteDataSourceProvider(
        "products",
        "https://example.test/options",
        async () => new Response("{}"),
        {
          environments: ["server"]
        }
      )
    });
    expect((await sources.load("countries")).items).toEqual(COUNTRIES);
    await expect(sources.load("products")).rejects.toThrow(/not available in the client environment/);
    const server = defineDataSources(
      {
        products: new RemoteDataSourceProvider(
          "products",
          "https://example.test/options",
          async () => new Response('{"items":[]}'),
          { environments: ["server"] }
        )
      },
      { environment: "server" }
    );
    expect((await server.load("products")).items).toEqual([]);
  });

  it("refuses an id it does not hold, and an input it cannot read", async () => {
    const sources = defineDataSources({ countries: COUNTRIES });
    await expect(sources.load("cities")).rejects.toThrow("No data source defined for id: cities");
    expect(() => defineDataSources({ broken: "nope" as unknown as never })).toThrow(/must be an array of items/);
  });
});

describe("host data sources in the render bridge", () => {
  function makeRuntime(root: ComponentNode, dataSources?: RegisteredClientDataSourceRuntime): FormRuntime {
    const form: FormDefinition = {
      id: "f1",
      version: "1",
      schemaVersion: "1",
      root,
      localization: { defaultLocale: "en" }
    };
    const modes = new SubmissionModeRegistry();
    modes.register({ id: "m", validate: true, sign: false, serverValidation: false });
    return new FormRuntime(form, {
      submissionModes: modes,
      validationPipeline: new ValidationPipeline([]),
      ...(dataSources ? { dataSources } : {})
    });
  }

  function registered(): RegisteredClientDataSourceRuntime {
    const providers = new DataSourceProviderRegistry();
    providers.register(new StaticDataSourceProvider("static-methods", [{ value: "email", label: "Email" }]));
    const definitions = new DataSourceRegistry();
    definitions.register({ id: "contact-methods", providerId: "static-methods", version: "1.0.0" });
    return new RegisteredClientDataSourceRuntime(definitions, providers);
  }

  const root: ComponentNode = {
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [
        { id: "country", type: "select", configuration: { label: "Country", data: { sourceId: "countries" } } },
        { id: "method", type: "radio", configuration: { label: "Method", data: { sourceId: "contact-methods" } } },
        { id: "answer", type: "select", configuration: { label: "Answer", options: [{ value: "y", label: "Yes" }] } }
      ]
    }
  };

  it("asks the host's set first and falls back to the runtime's registered sources", async () => {
    const runtime = makeRuntime(root, registered());
    const resolver = createHostDataSourceResolver(runtime, defineDataSources({ countries: COUNTRIES }));
    expect((await resolver.resolveDataSource({ componentId: "country" }))?.items).toEqual(COUNTRIES);
    expect((await resolver.resolveDataSource({ componentId: "method" }))?.items).toEqual([
      { value: "email", label: "Email" }
    ]);
    expect(await resolver.resolveDataSource({ componentId: "answer" })).toBeUndefined();
  });

  it("with no set, answers through the runtime's own resolver without looking the component up", async () => {
    const runtime = makeRuntime(root, registered());
    const find = vi.fn(() => undefined);
    const resolver = createHostDataSourceResolver(runtime, undefined, find);
    expect((await resolver.resolveDataSource({ componentId: "method" }))?.items).toEqual([
      { value: "email", label: "Email" }
    ]);
    expect(await resolver.resolveDataSource({ componentId: "answer" })).toBeUndefined();
    expect(find).not.toHaveBeenCalled();
  });

  it("hands a loader the form's locale and values", async () => {
    const runtime = makeRuntime(root);
    runtime.setValue("answer", "y");
    const contexts: DataSourceContext[] = [];
    const resolver = createHostDataSourceResolver(
      runtime,
      defineDataSources({
        countries: (_request, context) => {
          contexts.push(context);
          return COUNTRIES;
        }
      })
    );
    await resolver.resolveDataSource({ componentId: "country" });
    expect(contexts[0]).toMatchObject({ locale: "en", environment: "client", values: { answer: "y" } });
  });

  it("reads the form's state only for a component whose source the set holds", async () => {
    const runtime = makeRuntime(root, registered());
    const state = vi.spyOn(runtime, "state");
    const set = defineDataSources({ countries: COUNTRIES });
    const has = vi.spyOn(set, "has");
    const resolver = createHostDataSourceResolver(runtime, set);
    // A state read copies every answer: one per component would make a render's cost grow with
    // the square of the form's size, so a component the set does not answer costs none.
    await resolver.resolveDataSource({ componentId: "method" });
    await resolver.resolveDataSource({ componentId: "answer" });
    expect(state).not.toHaveBeenCalled();
    await resolver.resolveDataSource({ componentId: "country" });
    expect(state).toHaveBeenCalled();
    // The set is asked once per request whether it holds the source, and never for a component naming none.
    expect(has.mock.calls).toEqual([["contact-methods"], ["countries"]]);
  });

  it("hands a loader the values as they stand at each request, not as they stood when the resolver was made", async () => {
    const runtime = makeRuntime(root);
    const contexts: DataSourceContext[] = [];
    const resolver = createHostDataSourceResolver(
      runtime,
      defineDataSources({
        countries: (_request, context) => {
          contexts.push(context);
          return COUNTRIES;
        }
      })
    );
    await resolver.resolveDataSource({ componentId: "country" });
    runtime.setValue("answer", "y");
    await resolver.resolveDataSource({ componentId: "country" });
    expect(contexts[0]?.values).not.toHaveProperty("answer", "y");
    expect(contexts[1]).toMatchObject({ locale: "en", values: { answer: "y" } });
    // A request that names its own locale is asked in it.
    await resolver.resolveDataSource({ componentId: "country", locale: "fr" });
    expect(contexts[2]).toMatchObject({ locale: "fr", values: { answer: "y" } });
  });

  it("builds a form with no source in the set without a state read per component", async () => {
    const fields = Array.from({ length: 50 }, (_unused, index) => ({
      id: `field_${index}`,
      type: "text",
      configuration: { label: `Field ${index}` }
    }));
    const runtime = makeRuntime({ id: "root", type: "form", configuration: {}, children: { content: fields } });
    const state = vi.spyOn(runtime, "state");
    await buildRuntimeRenderOutput(runtime, "interactive", {
      dataSources: defineDataSources({ countries: COUNTRIES })
    });
    // What the build itself reads does not grow with the number of fields.
    expect(state.mock.calls.length).toBeLessThan(fields.length);
  });

  it("finds each component a build asks for without a search of the tree, a repeated id naming its first", async () => {
    const plain = Array.from({ length: 50 }, (_unused, index) => ({
      id: `field_${index}`,
      type: "text",
      configuration: { label: `Field ${index}` }
    }));
    const twice = ["countries", "nowhere"].map((sourceId) => ({
      id: "country",
      type: "select",
      configuration: { label: "Country", data: { sourceId } }
    }));
    const content = [...plain, ...twice];
    const runtime = makeRuntime({ id: "root", type: "form", configuration: {}, children: { content } });
    const find = vi.spyOn(runtime.componentTree(), "find");
    const output = await buildRuntimeRenderOutput(runtime, "interactive", {
      dataSources: defineDataSources({ countries: COUNTRIES })
    });
    expect(find).not.toHaveBeenCalled();
    expect(output.components.find((model) => model.id === "country")?.optionState.items).toEqual(COUNTRIES);
  });

  it("answers for a component without searching the tree for it each time", async () => {
    const content = Array.from({ length: 50 }, (_unused, index) => ({
      id: `field_${index}`,
      type: "text",
      configuration: { label: `Field ${index}` }
    }));
    const runtime = makeRuntime({ id: "root", type: "form", configuration: {}, children: { content } });
    let reads = 0;
    const slots = runtime.formRoot().children!;
    const group = slots.content!;
    Object.defineProperty(slots, "content", {
      enumerable: true,
      get: () => {
        reads += 1;
        return group;
      }
    });
    for (const { id } of content) {
      expect(await runtime.resolveDataSource({ componentId: id })).toBeUndefined();
    }
    expect(reads).toBe(1);
    await expect(runtime.resolveDataSource({ componentId: "nobody" })).rejects.toThrow("Component not found: nobody");
  });

  describe("the answers a provisional build is drawn from", () => {
    /** A select over a source each request of which the test answers, or fails, by hand. */
    function asked() {
      const requests: Array<{ answer: (label: string) => void; fail: () => void }> = [];
      const options = {
        dataSources: defineDataSources({
          countries: () =>
            new Promise((resolve, reject) => {
              requests.push({
                answer: (label) => resolve([{ value: label, label }]),
                fail: () => reject(new Error("offline"))
              });
            })
        }),
        answerMemo: new Map()
      };
      const runtime = makeRuntime({
        id: "root",
        type: "form",
        configuration: {},
        children: { content: [root.children!.content![0]!] }
      });
      const drawn = (provisional = false) =>
        buildRuntimeRenderOutput(runtime, "interactive", { ...options, provisional }).then(
          (output) => output.components.find((model) => model.id === "country")!.optionState
        );
      return { requests, drawn };
    }
    const labels = (state: { items: ReadonlyArray<{ label: string }> }) => state.items.map((item) => item.label);

    it("are the latest request's, when an older one's comes in after it", async () => {
      const { requests, drawn } = asked();
      const first = drawn();
      const second = drawn();
      requests[1]!.answer("Quebec City");
      await second;
      requests[0]!.answer("Toronto");
      expect(labels(await first)).toEqual(["Toronto"]);
      expect(labels(await drawn(true))).toEqual(["Quebec City"]);
    });

    it("are an older request's while the newer is out, and when it fails", async () => {
      const { requests, drawn } = asked();
      const builds = [drawn(), drawn(), drawn()];
      requests[0]!.answer("Toronto");
      await builds[0];
      expect(labels(await drawn(true))).toEqual(["Toronto"]);
      requests[2]!.fail();
      expect((await builds[2]!).status).toBe("error");
      requests[1]!.answer("Quebec City");
      await builds[1];
      expect(labels(await drawn(true))).toEqual(["Quebec City"]);
    });
  });

  it("renders a select from a wiring-time set with no data-source runtime on the form at all", async () => {
    const runtime = makeRuntime(root);
    const output = await buildRuntimeRenderOutput(runtime, "interactive", {
      dataSources: defineDataSources({ countries: COUNTRIES })
    });
    const byId = new Map(output.components.map((model) => [model.id, model]));
    expect(byId.get("country")?.optionState.items).toEqual(COUNTRIES);
    // Not in the set, and the runtime has no registered sources: an error, reported as such.
    expect(byId.get("method")?.optionState.status).toBe("error");
    // Inline options still apply to a component naming no source.
    expect(byId.get("answer")?.optionState.items).toEqual([{ value: "y", label: "Yes" }]);
  });
});

describe("timedDataSourceSet", () => {
  it("fails a load that outlasts the limit, naming the source, and keeps has/ids", async () => {
    const set = defineDataSources({ slow: () => new Promise(() => undefined), fast: COUNTRIES });
    const timed = timedDataSourceSet(set, 30);
    expect(timed.has("slow")).toBe(true);
    expect(timed.ids()).toEqual(["slow", "fast"]);
    await expect(timed.load("slow")).rejects.toThrow(/"slow" did not answer within 30 ms/);
    expect((await timed.load("fast")).items).toHaveLength(2);
  });

  it("is the set itself for no limit, and passes a synchronous throw on as a rejection", async () => {
    const set = defineDataSources({ x: COUNTRIES });
    expect(timedDataSourceSet(set, 0)).toBe(set);
    const throwing = {
      has: () => true,
      ids: () => ["t"],
      load: () => {
        throw new Error("sync");
      }
    };
    await expect(timedDataSourceSet(throwing as never, 30).load("t")).rejects.toThrow("sync");
  });

  it("withDataSourceTimeout returns the promise untouched for no limit", async () => {
    const promise = Promise.resolve(1);
    expect(withDataSourceTimeout(promise, 0, "x")).toBe(promise);
  });
});

describe("a source that answers nothing has failed", () => {
  const lookup = {
    node: { id: "country", type: "select", configuration: { data: { sourceId: "src" } } } as ComponentNode,
    request: { componentId: "country" },
    locale: "en",
    values: {}
  };

  it.each([
    ["null", null],
    ["undefined", undefined]
  ])(
    "a host loader answering %s rejects, naming the source, instead of reading as no source",
    async (_name, answer) => {
      const set = defineDataSources({ src: (() => answer) as never });
      await expect(resolveThroughDataSourceSet(set, lookup)).rejects.toThrow('The data source "src" answered nothing');
    }
  );

  it("still answers undefined, the no-source signal, for an id the set does not hold", () => {
    expect(resolveThroughDataSourceSet(defineDataSources({ other: COUNTRIES }), lookup)).toBeUndefined();
  });
});
