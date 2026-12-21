/**
 * Two settings that go together on one row (`settingPairHtml`), for every stylesheet that draws the
 * inspector's rows (the inspector's own, the Print workspace's card). The pair is a size container:
 * its two rows sit side by side once it is as wide as its fit needs (`setting-pairs-model.ts`), and
 * one under the other, spaced as any two rows, when it is narrower, whatever the window (the
 * inspector dragged narrow, the 240px Form panel). Each row keeps what it draws under its own box.
 * A label line is as tall as a "?", so two boxes start level whether or not both labels have one.
 */
export const SETTING_PAIR_STYLES = `
  .property-pair { container: db-setting-pair / inline-size; display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--db-space-4) var(--db-space-3); }
  .property-pair > .property-row { flex: 1 1 100%; min-width: 0; margin: 0; }
  .property-pair > .property-row > strong, .property-pair .property-label { display: flex; align-items: center; min-block-size: 24px; }
  @container db-setting-pair (min-width: 15.5rem) { [data-pair-fit="narrow"] > .property-row { flex-basis: 0; } }
  @container db-setting-pair (min-width: 20rem) { [data-pair-fit="wide"] > .property-row { flex-basis: 0; } }
`;
