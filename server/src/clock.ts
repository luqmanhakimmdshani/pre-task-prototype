// Request time (design §4.1, A7). One Date reading gives both the timestamp and the UTC date, so
// every rule, timestamp and priority in one request uses the same instant.
import { todayUtc } from '@sudu/shared';
import type { IsoDate } from '@sudu/shared';

/** The source of the current time. Each route reads it once and passes the snapshot down. */
export interface Clock {
  /** The current instant as an ISO 8601 UTC timestamp, and its UTC calendar date. */
  snapshot(): { nowIso: string; today: IsoDate };
}

/** The real clock: one `new Date()` per snapshot. */
export const systemClock: Clock = {
  snapshot() {
    const d = new Date();
    return { nowIso: d.toISOString(), today: todayUtc(d) };
  },
};

/** A clock stopped at `iso`, for tests. Throws a `RangeError` when `iso` is not a valid date. */
export function fixedClock(iso: string): Clock {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    throw new RangeError(`fixedClock needs a valid ISO 8601 timestamp, got ${JSON.stringify(iso)}`);
  }
  const nowIso = d.toISOString();
  const today = todayUtc(d);
  // A new object per call, so a caller that edits its snapshot cannot change the next one.
  return { snapshot: () => ({ nowIso, today }) };
}
