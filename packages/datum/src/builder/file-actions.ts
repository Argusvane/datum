/**
 * The bar's file actions of <datum-form-builder>: the element's own New, Open and Download over
 * its whole definition, the page's own over any of them, and Save when the page asks for one.
 */
import {
  definitionSizeProblem,
  isStarterSubmitButton,
  type BuilderFileActions,
  type BuilderFormFile,
  type FormDefinition
} from "@argusvane/datum-engine";

import type { DatumFormBuilderElement } from "../builder-element.js";
import type { DatumFormBuilderFileActions, DatumFormBuilderSaveDetail } from "../builder-element-types.js";
import {
  FILE_ACTION_NAMES,
  SAVE_METHODS,
  SAVE_TIMEOUT_MS,
  chosenAction,
  downloadFileName,
  freshFormId,
  startingFormRoot,
  type FileActionName,
  type SaveContext,
  type SaveMethod
} from "../builder-files.js";
import { emit, formDefinitionProblem, toFormDefinition, utf8Length } from "../support.js";

/** What {@link ElementFileActions} reads of the element it serves. */
export interface ElementFileActionsHost {
  /** The element, by its public surface: the definition, the cap a file is held to, and the saved baseline Save moves. */
  element: Pick<DatumFormBuilderElement, "definition" | "maxDefinitionBytes" | "savedDefinition"> & HTMLElement;
  /** Puts a definition in place for a file action now (see the element's `replaceDefinition`). */
  replaceDefinition: (definition: FormDefinition) => void;
  /** Throws while a `src` fetch is on its way. */
  refuseWhileSrcLoads: () => void;
}

/** The file actions as they stand: the element's own, the page's over them, and Save. */
export class ElementFileActions {
  /** The page's own file actions over the element's (`fileActions`): a function replaces one, `null` puts it away. */
  public override: DatumFormBuilderFileActions | undefined;
  /** The file actions `file-actions` names; `undefined` shows all three. */
  public named: ReadonlySet<FileActionName> | undefined;
  /**
   * `save`: the menu has a Save. `true` (the bare attribute) leaves the storing to the page's
   * `datum-builder-save` listener; a string is the address the element sends the form to itself.
   */
  public save: string | boolean = false;
  public saveMethod: SaveMethod = SAVE_METHODS[0];
  /** `save-label`: Save's name in the menu, whichever Save it is. */
  public saveLabel: string | undefined;

  private readonly host: ElementFileActionsHost;

  constructor(host: ElementFileActionsHost) {
    this.host = host;
  }

  /**
   * The element's own file actions, over its whole definition — the tree, the languages, the
   * identity, the PDF layouts, the journeys: New starts a form under a fresh neutral id (the
   * version and schema version are kept) holding one Submit button; Open takes a definition (or
   * a bare form tree) from a JSON file, refusing one the builder could not take (see
   * `formDefinitionProblem`); Download saves the definition as JSON, named after the form's
   * title, else its id. `isEmpty` tells the builder when New has nothing to lose,
   * whichever New the page uses: an empty tree, nothing set on the form, no languages, no
   * journeys, no tests, and no PDF layout but the one the PDF side derives for an empty form.
   */
  private readonly own = {
    new: (): void => {
      const { version, schemaVersion } = this.host.element.definition;
      // A neutral id of its own, not the last form's; a Submit button so the form
      // can be sent as it stands.
      this.host.replaceDefinition({ id: freshFormId(), version, schemaVersion, root: startingFormRoot() });
    },
    open: (file: BuilderFormFile): (() => void) => {
      this.host.refuseWhileSrcLoads();
      // Measured before it is parsed, as every other import is.
      const tooLarge = definitionSizeProblem(utf8Length(file.text), this.host.element.maxDefinitionBytes);
      if (tooLarge) {
        throw new Error(tooLarge);
      }
      let json: unknown;
      try {
        json = JSON.parse(file.text) as unknown;
      } catch (error) {
        throw new Error(`it is not JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      const definition = toFormDefinition(json);
      const problem = formDefinitionProblem(definition);
      if (problem) {
        throw new Error(problem);
      }
      return () => this.host.replaceDefinition(definition);
    },
    download: (): { name: string; text: string; type: string } => {
      const definition = this.host.element.definition;
      return {
        name: downloadFileName(definition),
        text: `${JSON.stringify(definition, null, 2)}\n`,
        type: "application/json"
      };
    },
    isEmpty: (): boolean => {
      const definition = this.host.element.definition;
      const root = definition.root;
      // The Submit button New seeds, untouched, is not work to lose: a New after a New asks nothing.
      if (
        Object.values<FormDefinition["root"][] | undefined>(root.children ?? {}).some((group) =>
          (group ?? []).some((child) => !isStarterSubmitButton(child))
        )
      ) {
        return false;
      }
      // A setting cleared on the Form panel can stay behind as a key with no value: nothing set.
      const configured = Object.values(root.configuration ?? {}).some((value) => value !== undefined);
      if (
        configured ||
        definition.localization !== undefined ||
        definition.journey !== undefined ||
        definition.tests !== undefined
      ) {
        return false;
      }
      // Every layout is someone's work: the PDF side derives none for an empty form.
      return (definition.pdf?.layouts?.length ?? 0) === 0;
    }
  } satisfies Required<Omit<BuilderFileActions, "save" | "saveLabel">>;

  /**
   * The bar's file actions as they stand: each the element's own unless the page handed in its
   * own, only those `file-actions` lets show, and Save when the page asks for one.
   */
  public actions(): BuilderFileActions {
    const shown = this.named ?? new Set<FileActionName>(FILE_ACTION_NAMES);
    const override = this.override ?? {};
    const own = this.own;
    const actions: BuilderFileActions = {};
    const newAction = shown.has("new") ? chosenAction(override.new, own.new) : undefined;
    const openAction = shown.has("open") ? chosenAction(override.open, own.open) : undefined;
    const downloadAction = shown.has("download") ? chosenAction(override.download, own.download) : undefined;
    // Only New asks whether the form is empty.
    const isEmpty = newAction ? chosenAction(override.isEmpty, own.isEmpty) : undefined;
    if (newAction) {
      actions.new = newAction;
    }
    if (openAction) {
      actions.open = openAction;
    }
    if (downloadAction) {
      actions.download = downloadAction;
    }
    if (isEmpty) {
      actions.isEmpty = isEmpty;
    }
    // Save is there only when the page asks for one, whatever `file-actions` names:
    // the element has nowhere of its own to keep a form. The page's function comes first; else
    // the element's own Save, which the `save` attribute turns on (see {@link ownSave}).
    const ownSave = this.save !== false ? this.ownSave : undefined;
    const save = typeof override.save === "function" ? override.save : ownSave;
    if (save) {
      actions.save = save;
      const label = typeof override.saveLabel === "string" ? override.saveLabel : this.saveLabel;
      if (label !== undefined) {
        actions.saveLabel = label;
      }
    }
    return actions;
  }

  /**
   * The element's own Save, behind the `save` attribute: `datum-builder-save` first, with the
   * form as it is sent, for the page to store it or to add to the storing (`waitUntil`); then,
   * with an address in `save` and unless a listener cancelled the event, the
   * element's own request. Once all of it has succeeded the form as sent is the saved one, so
   * `dirty` clears, and stays set for an edit made while the save ran. Anything that fails is
   * the save failing: the builder shows the reason beside the menu and the form stays unsaved.
   */
  private readonly ownSave = async (context: SaveContext): Promise<void> => {
    const element = this.host.element;
    const definition = element.definition;
    const waits: Promise<unknown>[] = [];
    let dispatching = true;
    const detail: DatumFormBuilderSaveDetail = {
      definition,
      localeChanges: context.localeChanges,
      ...(context.trigger === undefined ? {} : { trigger: context.trigger }),
      waitUntil: (work) => {
        if (!dispatching) {
          throw new Error("waitUntil() must be called while datum-builder-save is being dispatched");
        }
        waits.push(Promise.resolve(work));
      }
    };
    let proceed: boolean;
    try {
      proceed = emit<DatumFormBuilderSaveDetail>(element, "datum-builder-save", detail, { cancelable: true });
    } finally {
      dispatching = false;
    }
    await Promise.all(waits);
    const url = this.save;
    if (proceed && typeof url === "string") {
      await this.sendSave(url, definition);
    }
    element.savedDefinition = definition;
  };

  /** The request of `save="/url"`: the definition as JSON; a failure worded for "Could not save: …". */
  private async sendSave(url: string, definition: FormDefinition): Promise<void> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: this.saveMethod,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(definition),
        // `save` is held to the page's origin; an open redirect there must not carry the definition on.
        redirect: "error",
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS)
      });
    } catch (error) {
      throw new Error(
        (error as { name?: string } | null)?.name === "TimeoutError"
          ? "the server took too long to answer"
          : "the server could not be reached",
        { cause: error }
      );
    }
    if (!response.ok) {
      throw new Error(`the server answered ${response.status} ${response.statusText}`.trim());
    }
  }
}
