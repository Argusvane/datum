/**
 * What `<datum-form>` and `<datum-form-builder>` take from the page alike: the theme and plugin
 * registries they follow, and the settings that say how a form is drawn and what it is made of.
 * Each element says in `settingChanged` what a new value makes it do.
 */
import {
  HTMLElementBase,
  defineDataSources,
  type ComponentDefinition,
  type DataSourceSet,
  type FormPlugin,
  type LiveAssets,
  type LiveBinding
} from "@argusvane/datum-engine";
import type { DatumFormDataSources } from "./form-element-types.js";
import { plugins as sharedPlugins, type DatumPluginRegistry } from "./plugins.js";
import { themes as sharedThemes, type DatumThemeRegistry, type PdfThemeInput } from "./themes.js";

/** The settings both elements take, by property. */
export type SharedSetting =
  | "assets"
  | "binding"
  | "componentDefinitions"
  | "dataSources"
  | "locale"
  | "pdfTheme"
  | "pluginRegistry"
  | "plugins"
  | "themes";

/** Whether `dataSources` was given a set already built with `defineDataSources`, rather than what it takes. */
function isDataSourceSet(value: DatumFormDataSources): value is DataSourceSet {
  return typeof (value as DataSourceSet).ids === "function" && typeof (value as DataSourceSet).has === "function";
}

export abstract class DatumHostElement extends HTMLElementBase {
  protected themesValue: DatumThemeRegistry = sharedThemes;
  /** The theme ids already reported as unknown, so each is told once. */
  protected readonly unresolvedThemes = new Set<string>();
  protected pluginRegistryValue: DatumPluginRegistry = sharedPlugins;
  protected pluginsValue: FormPlugin[] = [];
  protected componentDefinitionsValue: ComponentDefinition[] = [];
  protected dataSourcesValue: DataSourceSet | undefined;
  protected bindingValue: LiveBinding | string | undefined = undefined;
  protected assetsValue: LiveAssets | undefined = undefined;
  protected localeValue: string | undefined;
  protected pdfThemeValue: PdfThemeInput = undefined;
  private unsubscribeThemes: (() => void) | undefined;
  private unsubscribePlugins: (() => void) | undefined;

  /** `setting` has a new value, or the registry it names has a new entry. */
  protected abstract settingChanged(setting: SharedSetting): void;

  /** Follows both registries; for `connectedCallback`, once the element has drawn itself. */
  protected watchRegistries(): void {
    this.watchThemes();
    this.watchPlugins();
  }

  /** Off the page an element listens to nothing: a subscription would hold it for the registry's lifetime. */
  protected unwatchRegistries(): void {
    this.unsubscribeThemes?.();
    this.unsubscribeThemes = undefined;
    this.unsubscribePlugins?.();
    this.unsubscribePlugins = undefined;
  }

  private watchThemes(): void {
    this.unsubscribeThemes?.();
    this.unsubscribeThemes = this.themesValue.subscribe(() => this.settingChanged("themes"));
  }

  private watchPlugins(): void {
    this.unsubscribePlugins?.();
    this.unsubscribePlugins = this.pluginRegistryValue.subscribe(() => this.settingChanged("pluginRegistry"));
  }

  /** The page's plugins, then this element's own. */
  protected allPlugins(): FormPlugin[] {
    return [...this.pluginRegistryValue.plugins(), ...this.pluginsValue];
  }

  /**
   * The registry the element's theme ids (`pdf-theme`, and the builder's `theme`) resolve through:
   * the page's shared `themes` unless a host hands the element one of its own. A theme registered
   * after the element connected is picked up: an id the page could not resolve yet is retried.
   */
  public get themes(): DatumThemeRegistry {
    return this.themesValue;
  }

  public set themes(value: DatumThemeRegistry | undefined) {
    this.themesValue = value ?? sharedThemes;
    // Off the page the element listens to nothing: connecting subscribes.
    if (this.isConnected) {
      this.watchThemes();
    }
    this.settingChanged("themes");
  }

  /**
   * The registry the page's plugins come from: the shared `plugins` unless a host hands the
   * element one of its own. A plugin registered after the element connected is taken up. The form
   * rebuilds its runtime with it and keeps the answers typed so far; the builder's palette,
   * catalogue and canvas take it without reseeding the tree.
   */
  public get pluginRegistry(): DatumPluginRegistry {
    return this.pluginRegistryValue;
  }

  public set pluginRegistry(value: DatumPluginRegistry | undefined) {
    this.pluginRegistryValue = value ?? sharedPlugins;
    if (this.isConnected) {
      this.watchPlugins();
    }
    this.settingChanged("pluginRegistry");
  }

  /**
   * Plugins for this element alone, beside those the page registered with `plugins.register`:
   * `FormPlugin` objects whose components join the catalogue (a type matching a standard one
   * replaces it) and, through the palette entry each declares, the builder's palette; whose
   * validators run after the field constraints; whose hooks, submission handlers and PDF
   * renditions the runtime takes up; whose sandbox modules the sandbox is wired with; and whose
   * data sources resolve behind `dataSources`. A property only: a plugin is code, never markup.
   * Assigning rebuilds a form's runtime, the answers typed so far carried over, and reseeds a builder.
   */
  public get plugins(): FormPlugin[] {
    return this.pluginsValue;
  }

  public set plugins(value: FormPlugin[]) {
    this.pluginsValue = value;
    this.settingChanged("plugins");
  }

  /**
   * Component types beyond the standard catalogue (a type matching a standard one replaces it);
   * each one's `ComponentDefinition.adapter` draws it.
   */
  public get componentDefinitions(): ComponentDefinition[] {
    return this.componentDefinitionsValue;
  }

  public set componentDefinitions(value: ComponentDefinition[]) {
    this.componentDefinitionsValue = value;
    this.settingChanged("componentDefinitions");
  }

  /**
   * Data sources the form's selects, radios and checkboxes name in `data.sourceId`: a plain
   * object of static lists (also as a JSON attribute), loader functions, or providers (what
   * `defineDataSources` takes), or a set already built with it. The builder's canvas previews with
   * them, and the inspector's Data source picker lists them.
   */
  public get dataSources(): DataSourceSet | undefined {
    return this.dataSourcesValue;
  }

  public set dataSources(value: DatumFormDataSources | null | undefined) {
    if (value === undefined || value === null) {
      this.dataSourcesValue = undefined;
    } else {
      this.dataSourcesValue = isDataSourceSet(value) ? value : defineDataSources(value);
    }
    this.settingChanged("dataSources");
  }

  /**
   * The design-system binding the form, or the builder's canvas, is drawn by: a `LiveBinding`, the
   * id of one registered on the page (`bindings.register`), or nothing for Datum's own. A form
   * given an id nobody registered reports `datum-binding-error` and is drawn by Datum's binding
   * meanwhile; the canvas's picker offers the registered bindings beside this one.
   */
  public get binding(): LiveBinding | string | undefined {
    return this.bindingValue;
  }

  public set binding(value: LiveBinding | string | undefined) {
    this.bindingValue = value;
    this.settingChanged("binding");
  }

  /** The design system's files as the host serves them (stylesheets, fonts, scripts), for a binding that needs them. */
  public get assets(): LiveAssets | undefined {
    return this.assetsValue;
  }

  public set assets(value: LiveAssets | undefined) {
    this.assetsValue = value;
    this.settingChanged("assets");
  }

  /**
   * The locale a form is rendered in, or the builder's canvas and inspector resolve labels in. A
   * form negotiates it against its `localization.supportedLocales` (case-insensitive, then region
   * fall-back, then the default); "auto" negotiates the visitor's `navigator.languages`.
   */
  public get locale(): string | undefined {
    return this.localeValue;
  }

  public set locale(value: string | undefined) {
    this.localeValue = value;
    this.settingChanged("locale");
  }

  /**
   * The `"pdf"`-target theme PDFs render under: `"default"`, a registered id (`"acme"`), or a theme
   * object. A layout that names its own theme keeps it; this is the default for the rest.
   */
  public get pdfTheme(): PdfThemeInput {
    return this.pdfThemeValue;
  }

  public set pdfTheme(value: PdfThemeInput) {
    this.pdfThemeValue = value;
    this.settingChanged("pdfTheme");
  }
}
