import type { FormPlugin } from "../../form-engine/core/schema/contracts.js";
import type { SubmissionHandlerDefinition } from "../../form-engine/core/submission/submission-handler.js";
import { DataSourceProviderRegistry } from "../../form-engine/data/providers/data-source-provider-registry.js";
import { PluginPlatform } from "../../form-engine/plugins/platform/plugin-platform.js";
import { ComponentRegistry } from "../../form-engine/registry/components/component-registry.js";
import { DataSourceRegistry } from "../../form-engine/registry/data-sources/data-source-registry.js";
import { PluginRegistry } from "../../form-engine/registry/plugins/plugin-registry.js";
import { SubmissionHandlerRegistry } from "../../form-engine/registry/submission/submission-handler-registry.js";
import { ValidatorRegistry } from "../../form-engine/registry/validators/validator-registry.js";

/** A plugin platform over fresh registries, holding these plugins. */
export function platformOf(...plugins: FormPlugin[]): PluginPlatform {
  const registry = new PluginRegistry();
  for (const plugin of plugins) {
    registry.register(plugin);
  }
  return new PluginPlatform({
    plugins: registry,
    components: new ComponentRegistry(),
    validators: new ValidatorRegistry(),
    dataSourceProviders: new DataSourceProviderRegistry(),
    dataSources: new DataSourceRegistry(),
    submissionHandlers: new SubmissionHandlerRegistry()
  });
}

/** A platform whose one plugin delivers submissions to `handler`. */
export function platformDelivering(handler: SubmissionHandlerDefinition): PluginPlatform {
  return platformOf({ id: `${handler.id}-plugin`, version: "1.0.0", submissionHandlers: [handler] });
}
