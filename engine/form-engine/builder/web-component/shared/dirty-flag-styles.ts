/**
 * "Not applied" / "Not saved": the warn ink and a dot, so the state is a word and a mark, not a hue alone.
 * Shared by the inspector, the Header & footer panel, Logic and Data.
 */
export const DIRTY_FLAG_STYLES = `
  .dirty-flag { display: inline-flex; align-items: center; gap: var(--db-space-1); font-size: var(--db-text-sm); font-weight: 500; color: var(--db-warn); }
  .dirty-flag::before { content: ""; flex: none; inline-size: 8px; block-size: 8px; border-radius: 50%; background: currentColor; }
  .dirty-flag[hidden] { display: none; }
`;
