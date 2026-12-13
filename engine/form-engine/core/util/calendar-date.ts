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
