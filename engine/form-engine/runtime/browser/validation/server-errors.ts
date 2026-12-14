/**
 * What the host's server said, in the error store: each server error remembered with the answers
 * it was reported against (it stands through the page's own re-validation until they change), and
 * the form-level errors a journey page's check left, owned by that page. The checks themselves are
 * the journey engine's (`JourneyChecks`); this is the store's half of them.
 */
import type { PresentationIndex } from "../../../core/journey/presentation.js";
import { kernelOwn } from "../../../core/state/submittable-fold.js";
import type { ActiveJourney } from "../journey-engine.js";
import type { FormStateStore } from "../../../core/state/form-state.js";
import { stringifyComponentPath } from "../../../core/tree/component-path.js";
import type { ComponentTree } from "../../../core/tree/component-tree.js";
import { collectionPathOf } from "../../../core/tree/data-scope.js";
import type { CollectionRuntime } from "../collection-runtime.js";
import type { RuntimeOrchestrator } from "../runtime-orchestrator.js";
import type { FormError } from "../../../core/errors/form-error.js";
import type { ErrorStore } from "../../../validation/core/error-store.js";

/** What {@link ServerErrors} reads of the runtime it serves. */
export interface ServerErrorsHost {
  errorStore: ErrorStore;
  stateStore: FormStateStore;
  tree: ComponentTree;
  orchestrator: RuntimeOrchestrator;
  collectionRuntime: CollectionRuntime;
  /** The journey engine's stable JSON, which an error's answers are recorded in. */
  stableJson: (value: unknown) => string;
  /** Each field of a repeating section's entries -> its key within an entry. */
  rowKeys: () => ReadonlyMap<string, string>;
  activeJourney: () => ActiveJourney | undefined;
  presentationValuePathOf: (id: string) => string | undefined;
  /** Announces the store as it stands, after something here changed it. */
  publishStoredErrors: () => void;
}

/** The server errors of one runtime's error store. */
export class ServerErrors {
  /**
   * Each stored server error (a host's `setErrors`, a page's check, the end check) -> its
   * field's answers when it was stored. The error stands through the page's own re-validation
   * until the answer changes: the server said it, and only the server unsays it.
   */
  private readonly serverErrorAnswers = new WeakMap<FormError, string>();
  /** The form-level errors a page's check left, owned by that page: gone when the page changes. */
  private readonly pageOwnedErrors = new WeakSet<FormError>();

  private readonly host: ServerErrorsHost;

  constructor(host: ServerErrorsHost) {
    this.host = host;
  }

  /**
   * Whether the stored `error` is one the host's server reported (a host's `setErrors`, a page's
   * check, the end check), known by where it came from, never by `source`.
   */
  public isServerError(error: FormError): boolean {
    return this.serverErrorAnswers.has(error);
  }

  /**
   * Whether the stored `error` is about the value path `key`: its own `path` is `key` — never
   * the path of a row beside it, never a component's id. A server error that names a component
   * and no path (`setErrors({ componentId })`) is on the path that component's answer is stored
   * at, so a check of that path can take it back once the answer changed.
   */
  public errorIsOnPath(error: FormError, key: string): boolean {
    if (error.path !== undefined) {
      return stringifyComponentPath(error.path) === key;
    }
    return (
      error.componentId !== undefined &&
      this.serverErrorAnswers.has(error) &&
      (this.host.presentationValuePathOf(error.componentId) ??
        this.host.orchestrator.valuePathOf(error.componentId)) === key
    );
  }

  /**
   * A page's check into the store. The page's slice becomes what its own validation
   * just found, warnings included, plus the server's word; what the server said about the page
   * before — on its components, or the form-level entries a page's check left — gives way.
   * The reply's form-level entries are the page's, until the page changes. What the server said
   * is known by where it came from, not by `source`: the errors a pipeline stage calling itself
   * `"server"` just found are the page's own, and are merged with the reply, never wiped by it.
   */
  public storePageCheck(members: ReadonlySet<string>, errors: FormError[]): void {
    this.host.errorStore.replaceWhere(
      (error) =>
        this.pageOwnedErrors.has(error) ||
        (this.serverErrorAnswers.has(error) && error.componentId !== undefined && members.has(error.componentId)),
      errors
    );
    this.rememberServerErrors(errors);
    for (const error of errors) {
      if (error.componentId === undefined) {
        this.pageOwnedErrors.add(error);
      }
    }
    this.host.publishStoredErrors();
  }

  /**
   * The page's "could not check" error, in place of any before it (the one the page already
   * shows with the same code). The page's earlier server errors stand: nothing unsaid them.
   */
  public showPageUnavailable(error: FormError): void {
    this.host.errorStore.replaceWhere(
      (stored) => this.pageOwnedErrors.has(stored) && stored.code === error.code,
      [error]
    );
    this.pageOwnedErrors.add(error);
    this.host.publishStoredErrors();
  }

  /** Drops the form-level errors a page's check left — the page they were about is no longer shown. */
  public dropPageOwnedErrors(): void {
    const before = this.host.errorStore.listAll().length;
    this.host.errorStore.removeWhere((error) => this.pageOwnedErrors.has(error));
    if (this.host.errorStore.listAll().length !== before) {
      this.host.publishStoredErrors();
    }
  }

  /**
   * Records each server error's answers as they stand: the error then stands
   * through the page's own re-validation until they change.
   */
  public rememberServerErrors(errors: readonly FormError[]): void {
    const values = this.host.stateStore.snapshot().values;
    for (const error of errors) {
      if (error.source !== "server") {
        continue;
      }
      const answers = this.answersOf(error, values);
      if (answers !== undefined) {
        this.serverErrorAnswers.set(error, answers);
      }
    }
  }

  /** Whether a server error's answers are the ones it was reported against. */
  public serverErrorStands(error: FormError, values: Readonly<Record<string, unknown>>): boolean {
    if (error.source !== "server") {
      return false;
    }
    const then = this.serverErrorAnswers.get(error);
    return then !== undefined && then === this.answersOf(error, values);
  }

  /**
   * What an error's field holds, as text: the answer at its value path and everything under it
   * (a container's fields, a repeating section's entries). An error naming a component takes in
   * the answers of its whole subtree — a fieldset or a panel stores nothing of its own, its
   * fields do — and, for a field of a repeating section, that field in every entry
   * (`items[0].sku`), where its answers actually live. Otherwise such an error would read "{}"
   * for good and never stop standing, whatever the person changed. `undefined` for an error
   * naming no field.
   */
  private answersOf(error: FormError, values: Readonly<Record<string, unknown>>): string | undefined {
    const roots: string[] = [];
    const entryKeys: RegExp[] = [];
    if (error.path !== undefined) {
      roots.push(stringifyComponentPath(error.path));
    } else if (error.componentId !== undefined) {
      // A node the running presentation owns is read where its answer lives — an
      // alias at the form field it fills, an own field at its `@` key — with what it holds.
      const presentation = this.host.activeJourney()?.presentation;
      const own = presentation !== undefined && kernelOwn(presentation.kindOf, error.componentId) !== undefined;
      const tree = own ? (presentation as PresentationIndex).tree : this.host.tree;
      const ids = [error.componentId, ...tree.descendantsOf(error.componentId).map((node) => node.id)];
      for (const id of ids) {
        roots.push(this.host.presentationValuePathOf(id) ?? this.host.orchestrator.valuePathOf(id));
        for (const [collectionPath, entry] of this.host.collectionRuntime.collections) {
          if (entry.componentId === id) {
            roots.push(collectionPath);
          }
        }
        const entryKey = this.entryKeyPattern(id);
        if (entryKey !== undefined) {
          entryKeys.push(entryKey);
        }
      }
    } else {
      return undefined;
    }
    const held: Record<string, unknown> = {};
    for (const key of Object.keys(values)) {
      if (
        roots.some((root) => key === root || key.startsWith(`${root}.`) || key.startsWith(`${root}[`)) ||
        entryKeys.some((pattern) => pattern.test(key))
      ) {
        held[key] = values[key];
      }
    }
    return this.host.stableJson(held);
  }

  /**
   * The keys a field of a repeating section holds its answers at — `items[0].sku`,
   * `items[1].sku`, and anything under them — as a pattern; `undefined` for a component in no
   * section. The section is the nearest one above the field: a section nested in another keeps
   * its entries at its own collection path, and its fields are keyed relative to it.
   */
  private entryKeyPattern(componentId: string): RegExp | undefined {
    const rowKey = this.host.rowKeys().get(componentId);
    if (rowKey === undefined) {
      return undefined;
    }
    for (const ancestor of this.host.tree.ancestorsOf(componentId)) {
      const collectionPath = collectionPathOf(ancestor);
      if (collectionPath !== undefined) {
        const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`^${escape(collectionPath)}\\[\\d+\\]\\.${escape(rowKey)}(?=$|[.[])`);
      }
    }
    return undefined;
  }
}
