/**
 * A date as the calendar day it falls on where the code runs, `YYYY-MM-DD`: the day a person
 * filling the form would name. Never `toISOString`, which names the UTC day and is a day off
 * in the evening or the morning for everyone east or west of it.
 */
export function localCalendarDate(date: Date): string {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${year < 1000 ? String(year).padStart(4, "0") : year}-${month < 10 ? "0" : ""}${month}-${day < 10 ? "0" : ""}${day}`;
}

/** The parts of a stored ISO `YYYY-MM-DD` date; empty strings for anything else. */
export function parseIsoDateParts(value: unknown): { year: string; month: string; day: string } {
  const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  return match
    ? { year: match[1] as string, month: match[2] as string, day: match[3] as string }
    : { year: "", month: "", day: "" };
}
