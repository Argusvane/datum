/**
 * The builder's design tokens: the "studio" look, light. The one list every `--db-*`
 * default is printed from — the shell's `:host` (wrapperStyles) and every panel's `:host`
 * (builderTokens) — so the two can no longer drift apart.
 *
 * A host, or a host-registered builder theme, may set every one. Seven are the documented contract it
 * can rely on across versions: `db-accent`, `db-accent-hover`, `db-accent-ink`, `db-accent-text`,
 * `db-accent-soft`, `db-font` and `db-font-mono`. The others can change between versions.
 * Every read uses the names below (--db-panel, --db-muted, --db-border, …).
 *
 * The layout values (bar height, rail and drawer widths, gaps) are the shell's own and stay in its
 * stylesheet: a theme must not set them.
 *
 * Contrast (light): every surface step is at least 1.15:1, card outlines at least 2:1 against the
 * card and the backdrop, input borders 3:1, dividers 1.5:1 — floors an HDR display's tone mapping
 * cannot flatten — and text 4.5:1 (WCAG 2.2 AA). `tests/builder/builder-default-tokens.test.ts` holds the dark
 * palette to these floors and the light accent and its ink to 4.5:1.
 */

/** Each custom property, without its leading dashes (`db-accent`), and its value. */
export const STUDIO_TOKENS: readonly (readonly [name: string, value: string])[] = [
  // --- Colour -------------------------------------------------------------------------------------
  // The page behind the cards (surface 1.15:1): decorative, so it holds no contrast floor; board A's soft grey.
  ["db-backdrop", "#edeff2"],
  // The backdrop's dot grid (decorative).
  ["db-backdrop-dot", "#d2d6dc"],
  // Cards, bar pills, drawers, controls.
  ["db-surface", "#ffffff"],
  // Wells: chips, code, read-only boxes (surface 1.16:1).
  ["db-surface-sunken", "#eceef1"],
  // Hover on any control (surface 1.24:1).
  ["db-surface-hover", "#e4e7eb"],
  // Text (surface 17.9:1).
  ["db-ink", "#16171a"],
  // Secondary text and icons (surface 7.8:1, backdrop 6.8:1).
  ["db-ink-muted", "#4e525b"],
  // Placeholders and hints (surface 6.0:1).
  ["db-ink-subtle", "#5f646d"],
  // Card and pill outlines (surface 2.58:1, backdrop 2.24:1).
  ["db-line-card", "#9aa2ad"],
  // Input and control borders (surface 3.88:1).
  ["db-line-input", "#7b828c"],
  // Dividers inside a card (surface 1.60:1).
  ["db-line-divider", "#c8cdd4"],
  // Primary fills, links, the drop indicator (surface 6.78:1).
  ["db-accent", "#2f4bd6"],
  // The accent fill hovered or pressed.
  ["db-accent-hover", "#2540c2"],
  // Text and icons on the accent (6.78:1).
  ["db-accent-ink", "#ffffff"],
  // The accent as text (surface 7.7:1).
  ["db-accent-text", "#2a44c4"],
  // Selected rows, the type badge (surface 1.23:1).
  ["db-accent-soft", "#e1e7fb"],
  // The current workspace, tab or segment; the selection bar.
  ["db-selected", "#16171a"],
  // Text and icons on --db-selected.
  ["db-selected-ink", "#ffffff"],
  // The focus ring, drawn 2px outside on the light surface.
  ["db-focus", "#2f4bd6"],
  // The focus ring inside a dark part (on selected 8.6:1).
  ["db-focus-on-dark", "#9db0ff"],
  // Errors and Delete (surface 6.6:1).
  ["db-danger", "#b42318"],
  // The error wash (surface 1.17:1).
  ["db-danger-soft", "#fce9e7"],
  // The error border (surface 3.08:1).
  ["db-danger-line", "#d9776d"],
  // Warnings and Not applied (surface 6.8:1).
  ["db-warn", "#8a4b00"],
  // The warning wash (surface 1.19:1).
  ["db-warn-soft", "#fae9cf"],
  // The warning border (surface 3.66:1).
  ["db-warn-line", "#b47a1e"],
  // Ready and passed (surface 6.5:1).
  ["db-ok", "#1e6b3a"],
  // The ready wash (surface 1.17:1).
  ["db-ok-soft", "#e0f1e5"],
  // The ready border (surface 3.50:1).
  ["db-ok-line", "#4c9868"],
  // Behind sheets and dialogs.
  ["db-scrim", "rgba(22, 23, 26, .42)"],
  // JSON strings (sunken 5.9:1).
  ["db-code-string", "#1b6f4a"],
  // JSON numbers, booleans, null (sunken 6.2:1).
  ["db-code-literal", "#7a3aa8"],
  // The css color-scheme of every builder root: what the native parts a stylesheet cannot reach (scrollbars, select popups, date pickers) follow; the dark look sets dark.
  ["db-color-scheme", "light"],
  // --- Type ---------------------------------------------------------------------------------------
  // The builder's face; the system face until Geist is loaded.
  ["db-font", '"Geist", system-ui, -apple-system, "Segoe UI", sans-serif'],
  // Keys and code.
  ["db-font-mono", '"Geist Mono", ui-monospace, Menlo, monospace'],
  // The smallest text the builder draws.
  ["db-text-xs", "11px"],
  // Labels, captions.
  ["db-text-sm", "12px"],
  // Body text in panels.
  ["db-text-md", "13px"],
  // Controls, the bar.
  ["db-text-base", "14px"],
  // Card titles.
  ["db-text-lg", "16px"],
  // Workspace titles.
  ["db-text-xl", "18px"],
  // Empty-state headings.
  ["db-text-2xl", "22px"],
  // --- Space, radius, elevation, layers, motion, size --------------------------------------------
  // The hairline step.
  ["db-space-half", "2px"],
  // 4px steps: 1 to 10.
  ["db-space-1", "4px"],
  ["db-space-2", "8px"],
  ["db-space-3", "12px"],
  ["db-space-4", "16px"],
  ["db-space-5", "20px"],
  ["db-space-6", "24px"],
  ["db-space-8", "32px"],
  ["db-space-10", "40px"],
  // Every line's width.
  ["db-border-w", "1px"],
  // Small chips.
  ["db-radius-xs", "6px"],
  // Buttons in lists.
  ["db-radius-sm", "8px"],
  // Inputs.
  ["db-radius-md", "10px"],
  // The canvas sheet.
  ["db-radius-lg", "14px"],
  // Cards and drawers.
  ["db-radius-xl", "18px"],
  // Pills.
  ["db-radius-pill", "999px"],
  // Bar pills.
  ["db-shadow-pill", "0 10px 24px -16px rgb(22 23 26 / .28)"],
  // Cards and the rail.
  ["db-shadow-card", "0 18px 40px -28px rgb(22 23 26 / .35)"],
  // The canvas sheet.
  ["db-shadow-sheet", "0 30px 60px -40px rgb(22 23 26 / .45)"],
  // A bottom sheet and its handle on the phone tier, and the Logic and Data surfaces' sheets.
  ["db-shadow-drawer", "0 -20px 40px -20px rgb(22 23 26 / .45)"],
  // The phone menu drawer from the start edge.
  ["db-shadow-drawer-side", "24px 0 48px -20px rgb(22 23 26 / .45)"],
  // Popovers, dialogs, drawers over the canvas.
  ["db-shadow-overlay", "0 24px 48px -20px rgb(22 23 26 / .45)"],
  // Selection bar, drop line.
  ["db-z-canvas-ui", "10"],
  // Bar, rail.
  ["db-z-chrome", "20"],
  // Drawers over the canvas.
  ["db-z-drawer", "30"],
  // Menus and popovers.
  ["db-z-popover", "40"],
  // Dialogs.
  ["db-z-dialog", "50"],
  // Hover, press; 0ms under reduced motion.
  ["db-motion-fast", "120ms"],
  // Drawers, menus; 0ms under reduced motion.
  ["db-motion-base", "180ms"],
  ["db-ease", "cubic-bezier(.2, 0, 0, 1)"],
  // A control's height: 40 comfortable, 34 compact (Short), 44 touch; the shell sets the density, which every panel inherits.
  ["db-control-h", "var(--db-density-control-h, 40px)"],
  // The glyph size icons draw at.
  ["db-icon-size", "16px"],
  // The canvas toggles' box.
  ["db-icon-btn-w", "30px"],
  // The canvas toggles' box (WCAG 2.5.8: at least 24px).
  ["db-icon-btn-h", "28px"],
  // An editor column: minmax(min, max).
  ["db-editor-min", "300px"],
  ["db-editor-max", "360px"]
];

/**
 * One token's light value: for the places that draw on a surface which stays light whatever the
 * builder's scheme (a PDF page's paper, a light form sheet), so the literal is read from the list
 * rather than typed again.
 */
export function studioLightValue(name: string): string {
  const entry = STUDIO_TOKENS.find(([candidate]) => candidate === name);
  if (entry === undefined) {
    throw new Error(`Unknown studio token: ${name}`);
  }
  return entry[1];
}

/** Every token as declarations for a `:host` rule, one per line, at `indent`. */
export function studioTokenDeclarations(indent = "      "): string {
  return STUDIO_TOKENS.map(([name, value]) => `${indent}--${name}: ${value};`).join("\n");
}

/**
 * The rules every builder root carries with the tokens: no motion under `prefers-reduced-motion`,
 * and the forced-colours mapping — system colours for surfaces, text and lines,
 * no shadows, and the selection drawn as the system highlight.
 */
export function studioTokenRules(): string {
  return `
    :host { color-scheme: var(--db-color-scheme); }
    @media (prefers-reduced-motion: reduce) {
      :host { --db-motion-fast: 0ms; --db-motion-base: 0ms; }
    }
    @media (forced-colors: active) {
      /* Important, because a scheme or a host theme writes its tokens as inline custom properties on the host, which would otherwise beat this rule and put a palette back under forced colours. */
      :host {
        --db-backdrop: Canvas !important; --db-backdrop-dot: Canvas !important; --db-surface: Canvas !important; --db-surface-sunken: Canvas !important;
        --db-surface-hover: Canvas !important; --db-ink: CanvasText !important; --db-ink-muted: CanvasText !important; --db-ink-subtle: GrayText !important;
        --db-line-card: CanvasText !important; --db-line-input: CanvasText !important; --db-line-divider: CanvasText !important;
        --db-accent: Highlight !important; --db-accent-hover: Highlight !important; --db-accent-ink: HighlightText !important; --db-accent-text: LinkText !important;
        --db-accent-soft: Canvas !important; --db-selected: Highlight !important; --db-selected-ink: HighlightText !important;
        --db-focus: Highlight !important; --db-focus-on-dark: HighlightText !important;
        --db-danger: CanvasText !important; --db-danger-soft: Canvas !important; --db-danger-line: CanvasText !important;
        --db-warn: CanvasText !important; --db-warn-soft: Canvas !important; --db-warn-line: CanvasText !important;
        --db-ok: CanvasText !important; --db-ok-soft: Canvas !important; --db-ok-line: CanvasText !important;
        --db-shadow-pill: none !important; --db-shadow-card: none !important; --db-shadow-sheet: none !important; --db-shadow-drawer: none !important; --db-shadow-drawer-side: none !important; --db-shadow-overlay: none !important;
      }
    }`;
}
