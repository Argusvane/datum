import text from "./text.mjs";
import textarea from "./textarea.mjs";
import select from "./select.mjs";
import radio from "./radio.mjs";
import checkboxes from "./checkboxes.mjs";
import date from "./date.mjs";
import fieldset from "./fieldset.mjs";
import errors from "./errors.mjs";
import modes from "./modes.mjs";
import tabs from "./tabs.mjs";
import grid from "./grid.mjs";
import journey from "./journey.mjs";
import i18n from "./i18n.mjs";
import caps from "./caps.mjs";
import hooks from "./hooks.mjs";
import kinds from "./kinds.mjs";
import advice from "./advice.mjs";
import pending from "./pending.mjs";
import canvas from "./canvas.mjs";
import choices from "./choices.mjs";
import sources from "./sources.mjs";
import described from "./described.mjs";
import serverCheck from "./server-check.mjs";
import languages from "./languages.mjs";
export const FIXTURES = Object.fromEntries(
  [
    text,
    textarea,
    select,
    radio,
    checkboxes,
    date,
    fieldset,
    errors,
    modes,
    tabs,
    grid,
    journey,
    i18n,
    caps,
    hooks,
    kinds,
    advice,
    pending,
    canvas,
    choices,
    sources,
    described,
    serverCheck,
    languages
  ].map((fixture) => [fixture.id, fixture])
);
