import { basicPrintTheme } from "./basic.js";
import { datumPrintTheme } from "./datum.js";
import type { PrintTheme, PrintThemeChoice } from "./theme.js";

/**
 * The theme a `printTheme` setting names. Datum's two are named by id, so a page that sets one
 * does not carry it: this module loads with the print pipeline, on the first print. Nothing set is
 * the basic theme, as is a name that is neither, with a console warning.
 */
export function resolvePrintTheme(choice: PrintThemeChoice | undefined): PrintTheme {
  if (choice === undefined || choice === "basic") {
    return basicPrintTheme;
  }
  if (choice === "datum") {
    return datumPrintTheme;
  }
  if (typeof choice === "string") {
    console.warn(
      `printTheme "${String(choice)}" names no print theme: it is "basic", "datum" or a theme object. The basic theme is used.`
    );
    return basicPrintTheme;
  }
  return choice;
}
