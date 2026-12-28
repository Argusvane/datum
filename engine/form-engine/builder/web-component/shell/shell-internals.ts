/**
 * The builder element as the modules under shell/ read and write it: the element itself. Those
 * modules are its methods, kept apart by subject, so they use every member it does not mark
 * `private`. Only they take it: what they reach is not part of the element's API.
 */
import type { DatumBuilderElement } from "../default-builder-element.js";

export type ShellInternals = DatumBuilderElement;
