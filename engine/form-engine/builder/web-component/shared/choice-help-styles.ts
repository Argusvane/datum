/**
 * What a select's choices say, for every root that draws the inspector's rows (the inspector and
 * the Print workspace's card): the line under the box for the chosen choice, and the list of every
 * described choice under the setting's help while the "?" has it open. Both are the help's quiet
 * small text: no box, no border, no colour of their own; a choice's name in the ink, as a label is.
 */
export const CHOICE_HELP_STYLES = `
  .property-choice { margin: 0; font-size: var(--db-text-sm); line-height: 1.4; color: var(--db-ink-muted); }
  .property-help-more { display: grid; gap: var(--db-space-2); }
  .property-help-more[hidden] { display: none; }
  .property-choices { margin: 0; display: grid; gap: var(--db-space-1); font-size: var(--db-text-sm); line-height: 1.4; }
  .property-choices dt { color: var(--db-ink); font-weight: 500; }
  .property-choices dd { margin: 0; color: var(--db-ink-muted); }
`;
