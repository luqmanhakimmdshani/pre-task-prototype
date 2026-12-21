import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedClock, systemClock } from './clock.js';

// Replaces the global Date with one whose every reading of the current time, through `new Date()`
// or `Date.now()`, is 1 ms later than the one before, starting at `startIso`. A clock that reads
// the time twice for one snapshot therefore gets two different instants.
function stubTickingDate(startIso: string): void {
  const RealDate = Date;
  let next = RealDate.parse(startIso);
  const tick = (): number => next++;
  class TickingDate extends RealDate {
    constructor(...args: [] | [value: number | string]) {
      if (args.length === 0) {
        super(tick());
      } else {
        super(args[0]);
      }
    }

    static override now(): number {
      return tick();
    }
  }
  vi.stubGlobal('Date', TickingDate);
}

describe('systemClock', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('takes nowIso and today from one reading, even 1 ms before midnight UTC', () => {
    stubTickingDate('2026-12-18T23:59:59.999Z');

    expect(systemClock.snapshot()).toStrictEqual({
      nowIso: '2026-12-18T23:59:59.999Z',
      today: '2026-12-18',
    });
  });

  it('reads the time again on each call', () => {
    stubTickingDate('2026-12-18T23:59:59.999Z');
    systemClock.snapshot();

    expect(systemClock.snapshot()).toStrictEqual({
      nowIso: '2026-12-19T00:00:00.000Z',
      today: '2026-12-19',
    });
  });
});

describe('fixedClock', () => {
  it('returns the given instant and its UTC date', () => {
    expect(fixedClock('2026-12-18T09:00:00.000Z').snapshot()).toStrictEqual({
      nowIso: '2026-12-18T09:00:00.000Z',
      today: '2026-12-18',
    });
  });

  it('takes the UTC date of an instant written with an offset', () => {
    // 01:30 on 19 December at UTC+02:00 is 23:30 on 18 December in UTC.
    expect(fixedClock('2026-12-19T01:30:00+02:00').snapshot()).toStrictEqual({
      nowIso: '2026-12-18T23:30:00.000Z',
      today: '2026-12-18',
    });
  });

  it('returns the same values on every call', () => {
    const clock = fixedClock('2026-12-18T09:00:00.000Z');

    expect(clock.snapshot()).toStrictEqual(clock.snapshot());
  });

  it('is not changed by a caller that edits a snapshot it was given', () => {
    const clock = fixedClock('2026-12-18T09:00:00.000Z');
    const first = clock.snapshot();
    first.today = '2000-01-01';

    expect(clock.snapshot().today).toBe('2026-12-18');
  });

  it.each(['', 'not a date', '2026-13-01T00:00:00.000Z'])(
    'throws a RangeError that names the bad input %j',
    (iso) => {
      expect(() => fixedClock(iso)).toThrow(RangeError);
      expect(() => fixedClock(iso)).toThrow(
        `fixedClock needs a valid ISO 8601 timestamp, got ${JSON.stringify(iso)}`,
      );
    },
  );
});
