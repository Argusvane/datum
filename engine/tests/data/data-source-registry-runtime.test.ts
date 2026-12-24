import { describe, expect, it } from "vitest";

import { RegisteredClientDataSourceRuntime } from "../../form-engine/data/client/registered-client-data-source-runtime.js";
import { RegisteredDataSourceRuntime } from "../../form-engine/data/providers/registered-data-source-runtime.js";
import { DataSourceProviderRegistry } from "../../form-engine/data/providers/data-source-provider-registry.js";
import { StaticDataSourceProvider } from "../../form-engine/data/providers/static-data-source-provider.js";
import { DataSourceRegistry } from "../../form-engine/registry/data-sources/data-source-registry.js";

describe("data source registry runtime", () => {
  it("resolves latest source definition and merges default query", async () => {
    const defs = new DataSourceRegistry();
    defs.register({
      id: "countries",
      providerId: "static-countries",
      version: "1.0.0",
      defaultQuery: { region: "americas" }
    });

    const providers = new DataSourceProviderRegistry();
    providers.register(
      new StaticDataSourceProvider("static-countries", [{ value: "CA", label: "Canada", meta: { region: "americas" } }])
    );

    const runtime = new RegisteredClientDataSourceRuntime(defs, providers);
    const result = await runtime.load("countries", { localeHint: "en" }, { locale: "en-CA" });

    expect(result.items[0]?.value).toBe("CA");
  });

  it("hands the provider the environment it runs in", async () => {
    const defs = new DataSourceRegistry();
    defs.register({ id: "countries", providerId: "provider", version: "1.0.0" });

    const providers = new DataSourceProviderRegistry();
    const seen: string[] = [];
    providers.register({
      id: "provider",
      load: async (_request, context) => {
        seen.push(context.environment);
        return { items: [] };
      }
    });

    const runtime = new RegisteredDataSourceRuntime(defs, providers, "server");
    await runtime.load("countries");
    await new RegisteredClientDataSourceRuntime(defs, providers).load("countries");

    expect(seen).toEqual(["server", "client"]);
  });

  it("throws when source definition is missing", async () => {
    const defs = new DataSourceRegistry();
    const providers = new DataSourceProviderRegistry();
    const runtime = new RegisteredClientDataSourceRuntime(defs, providers);

    await expect(runtime.load("missing")).rejects.toThrow(/No data source registered/);
  });

  it("throws for a definition whose provider is not registered", async () => {
    const defs = new DataSourceRegistry();
    defs.register({ id: "countries", providerId: "gone", version: "1.0.0" });
    const runtime = new RegisteredClientDataSourceRuntime(defs, new DataSourceProviderRegistry());

    await expect(runtime.load("countries")).rejects.toThrow(/not found/);
  });

  it("refuses a provider that leaves out the runtime's environment, and takes one that lists both", async () => {
    const defs = new DataSourceRegistry();
    defs.register({ id: "ledger", providerId: "ledger", version: "1.0.0" });
    defs.register({ id: "both", providerId: "both", version: "1.0.0" });
    const providers = new DataSourceProviderRegistry();
    providers.register({ id: "ledger", environments: ["server"], load: async () => ({ items: [] }) });
    providers.register({
      id: "both",
      environments: ["client", "server"],
      load: async (_request, context) => ({ items: [{ value: context.environment, label: context.environment }] })
    });

    const client = new RegisteredClientDataSourceRuntime(defs, providers);
    const server = new RegisteredDataSourceRuntime(defs, providers, "server");
    await expect(client.load("ledger")).rejects.toThrow(/provider "ledger" is available in the client environment/);
    await expect(server.load("ledger")).resolves.toEqual({ items: [] });
    expect((await client.load("both")).items[0]?.value).toBe("client");
    expect((await server.load("both")).items[0]?.value).toBe("server");
  });
});
