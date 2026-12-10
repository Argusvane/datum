/**
 * The declarations that take an element out of sight and leave it to a screen reader, for a style
 * sheet's own rule. A style sheet that reads it is no plain string, so a bundler keeps it even
 * where nothing uses it: a sheet that other bundles drop writes the declarations out instead.
 */
export const SR_ONLY =
  "position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;";
