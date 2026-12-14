/**
 * The canonical envelope a submission sends, and a journey's check hands its validator: the
 * answers, locale and journey under the host's version context, enriched with the versions of
 * the form's component types and of the installed plugins from the registries, and what such a
 * context still lacks before a submission can be accepted.
 */
import {
  canonicalizeSubmission,
  type CanonicalSubmission,
  type SubmissionVersionContext
} from "../../../core/submission/canonical-submission.js";
import {
  assertEnvelopeComplete,
  type EnvelopeCompletenessResult
} from "../../../core/submission/envelope-completeness.js";
import type { FormDefinition } from "../../../core/schema/types.js";
import type { ComponentTree } from "../../../core/tree/component-tree.js";
import type { ComponentRegistry } from "../../../registry/components/component-registry.js";
import type { PluginRegistry } from "../../../registry/plugins/plugin-registry.js";
import type { PluginPlatform, PluginPlatformResult } from "../../../plugins/platform/plugin-platform.js";

/** The envelopes of one compiled form. */
export class SubmissionEnvelopes {
  private readonly form: FormDefinition;
  private readonly tree: ComponentTree;
  private readonly componentRegistry: ComponentRegistry | undefined;
  private readonly pluginRegistry: PluginRegistry | undefined;
  private readonly pluginPlatform: PluginPlatform | undefined;
  /** What the plugin platform installed, once it has. */
  private readonly installedPlugins: () => PluginPlatformResult | undefined;

  constructor(options: {
    form: FormDefinition;
    tree: ComponentTree;
    componentRegistry: ComponentRegistry | undefined;
    pluginRegistry: PluginRegistry | undefined;
    pluginPlatform: PluginPlatform | undefined;
    installedPlugins: () => PluginPlatformResult | undefined;
  }) {
    this.form = options.form;
    this.tree = options.tree;
    this.componentRegistry = options.componentRegistry;
    this.pluginRegistry = options.pluginRegistry;
    this.pluginPlatform = options.pluginPlatform;
    this.installedPlugins = options.installedPlugins;
  }

  /** The canonical envelope over `values`: Submit's, and a journey check's `document`. */
  public envelope(
    enrichedContext: SubmissionVersionContext,
    locale: string,
    values: Record<string, unknown>,
    journeyId: string | undefined
  ): CanonicalSubmission {
    return canonicalizeSubmission({
      versionContext: enrichedContext,
      submission: {
        locale,
        values,
        // Which journey the answers were given through — never its path, which a
        // server works out again from the values.
        ...(journeyId !== undefined ? { journey: { id: journeyId } } : {})
      }
    });
  }

  /** `versionContext` with the registries' component and plugin versions filled in. */
  public enrichVersionContext(
    versionContext: SubmissionVersionContext,
    requireServer: boolean
  ): SubmissionVersionContext {
    const components: Record<string, string> = { ...(versionContext.client.components ?? {}) };
    if (this.componentRegistry) {
      for (const type of this.formComponentTypes()) {
        if (!components[type]) {
          try {
            components[type] = this.componentRegistry.resolve(type).version;
          } catch {
            // Unregistered types are reported by the completeness check.
          }
        }
      }
    }

    const plugins: Record<string, string> = {
      ...(versionContext.client.plugins ?? {}),
      ...this.installedPluginVersions()
    };

    const enriched: SubmissionVersionContext = {
      form: versionContext.form,
      client: {
        ...versionContext.client,
        components,
        plugins
      }
    };
    if (versionContext.server || requireServer) {
      enriched.server = { ...(versionContext.server ?? {}) };
    }
    return enriched;
  }

  /** What an enriched version context still lacks before a submission can be accepted. */
  public completeness(enriched: SubmissionVersionContext, requireServer: boolean): EnvelopeCompletenessResult {
    return assertEnvelopeComplete(enriched, {
      // Component-manifest coverage is only enforceable when a registry can supply and
      // verify versions; runtime/renderer/schema/plugin/server manifests are always checked.
      componentTypes: this.componentRegistry ? this.formComponentTypes() : [],
      pluginVersions: this.installedPluginVersions(),
      requireServer
    });
  }

  private formComponentTypes(): string[] {
    const types = new Set<string>([this.form.root.type]);
    for (const node of this.tree.descendantsOf(this.form.root.id)) {
      types.add(node.type);
    }
    return [...types];
  }

  private installedPluginVersions(): Record<string, string> {
    // The plugins the platform installed (what shaped a formula's value), then the engine registry's.
    const installed = this.installedPlugins();
    const versions: Record<string, string> =
      this.pluginPlatform && installed ? this.pluginPlatform.pluginVersions(installed.installedPluginIds) : {};
    for (const plugin of this.pluginRegistry?.listLatest() ?? []) {
      versions[plugin.id] = plugin.version;
    }
    return versions;
  }
}
