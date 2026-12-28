/**
 * The builder's workspaces as data: their ids in the bar's order, which ones are a designer's
 * and the mode each designer belongs to. Pure, so every part of the shell reads the same list.
 */

/**
 * The builder's workspaces: what the author is doing,
 * one at a time — the Form itself, its Logic, its Data, its Languages, its Journeys, its PDF
 * layouts and how it Prints. A layer over the panels and the modes, not a mode of its own: Form,
 * Logic, Data, Languages and Print edit the form's controller; Journeys and PDF open on their overview with the form
 * still the page's mode, and a card's Open puts that mode's designer on the page.
 */
export type BuilderWorkspace = "form" | "logic" | "data" | "languages" | "journeys" | "pdf" | "print";

/** The workspaces in the bar's order. */
export const BUILDER_WORKSPACES: readonly BuilderWorkspace[] = [
  "form",
  "logic",
  "data",
  "languages",
  "journeys",
  "pdf",
  "print"
];

/** The workspaces of a designer: each one's mode, whose documents its overview lists. */
export const DESIGNER_WORKSPACES = { journeys: "journeys", pdf: "pdf" } as const satisfies Partial<
  Record<BuilderWorkspace, string>
>;

export type DesignerWorkspace = keyof typeof DESIGNER_WORKSPACES;

/** A workspace that edits the form's own controller: every one but a designer's. */
export type FormWorkspace = Exclude<BuilderWorkspace, DesignerWorkspace>;

export function isDesignerWorkspace(id: BuilderWorkspace): id is DesignerWorkspace {
  return id === "journeys" || id === "pdf";
}

/** Whether `id` puts a surface of its own where the form's canvas stands: every form workspace but Form itself. */
export function isSurfaceWorkspace(id: BuilderWorkspace): id is Exclude<FormWorkspace, "form"> {
  return id !== "form" && !isDesignerWorkspace(id);
}

/** The designer workspace a mode belongs to; none for the form, or a host's mode of another kind. */
export function workspaceForMode(modeId: string): DesignerWorkspace | undefined {
  return (Object.keys(DESIGNER_WORKSPACES) as DesignerWorkspace[]).find((id) => DESIGNER_WORKSPACES[id] === modeId);
}

export interface BuilderWorkspaceChangeDetail {
  workspace: BuilderWorkspace;
  previous: BuilderWorkspace;
}

export function isWorkspace(value: unknown): value is BuilderWorkspace {
  return typeof value === "string" && (BUILDER_WORKSPACES as readonly string[]).includes(value);
}
