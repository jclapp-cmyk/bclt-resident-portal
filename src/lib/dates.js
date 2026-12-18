// Calendar dates for HomeBase.
//
// BCLT's properties are in California, so "today" and "this month" mean the
// Pacific date, whatever the clock of the device or server says.
// `new Date().toISOString().slice(0, 10)` gives the UTC date, which is already
// tomorrow from 4pm (5pm in summer) Pacific — payments, notes and requests
// entered late in the day were being stamped with the next day's date.

const PACIFIC = 'America/Los_Angeles';

const parts = (date, timeZone) => {
  const out = {};
  for (const p of new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  return out;
};

/** Today's date in Pacific time, as YYYY-MM-DD. */
export function todayPT(now = new Date()) {
  const p = parts(now, PACIFIC);
  return `${p.year}-${p.month}-${p.day}`;
}

/** The current month in Pacific time, as YYYY-MM. */
export function monthPT(now = new Date()) {
  return todayPT(now).slice(0, 7);
}

/** The current year in Pacific time. */
export function yearPT(now = new Date()) {
  return Number(todayPT(now).slice(0, 4));
}

/** YYYY-MM-DD for a Date's own calendar fields (no UTC shift). */
export function ymd(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Add whole days to a YYYY-MM-DD string. */
export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + days));
}

/**
 * Parse a stored value for display. A bare YYYY-MM-DD is a calendar date, not
 * a moment: `new Date("2026-12-14")` is midnight UTC, which displays as
 * Dec 13 in California. Parse those as local dates; pass timestamps through.
 */
export function asDate(value) {
  if (typeof value === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  return new Date(value);
}
