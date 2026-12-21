// Calendar-date helpers (design §5.1). A date is a UTC calendar day written YYYY-MM-DD (A7, A8).
import type { OrderStatus } from './status.js';

/** A real calendar date in `YYYY-MM-DD` form, such as `2026-12-18`. */
export type IsoDate = string;

const ISO_DATE_FORM = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

// Year, month (1-12) and day, read from the fixed positions of a YYYY-MM-DD string.
function dateParts(v: string): [year: number, month: number, day: number] {
  return [Number(v.slice(0, 4)), Number(v.slice(5, 7)), Number(v.slice(8, 10))];
}

// Milliseconds since the epoch at 00:00 UTC on the given date.
function utcMidnight(v: IsoDate): number {
  const [year, month, day] = dateParts(v);
  return Date.UTC(year, month - 1, day);
}

/** True when `v` is in `YYYY-MM-DD` form and names a real calendar date (8.5). */
export function isIsoDate(v: string): boolean {
  if (!ISO_DATE_FORM.test(v)) return false;
  const [year, month, day] = dateParts(v);
  // Date.UTC rolls an impossible date over (2026-02-30 becomes 2026-03-02) and reads years 0-99
  // as 1900-1999, so only a date it represents exactly reads back with the same parts.
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** The UTC calendar date of `now` (A7). */
export function todayUtc(now: Date): IsoDate {
  return now.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  // UTC days are all 86,400,000 ms long, so the quotient is whole; Math.round guards against
  // floating-point noise.
  return Math.round((utcMidnight(to) - utcMidnight(from)) / MS_PER_DAY);
}

/** True when the order is due before `today` and is not COMPLETED; an order due today is not. */
export function isOverdue(o: { dueDate: IsoDate; status: OrderStatus }, today: IsoDate): boolean {
  // YYYY-MM-DD strings have a fixed width, so comparing them as strings compares the dates.
  return o.dueDate < today && o.status !== 'COMPLETED';
}
