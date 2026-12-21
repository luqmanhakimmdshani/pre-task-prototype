import { describe, expect, it } from 'vitest';
import type { IsoDate } from './dates.js';
import { priority, priorityParts } from './priority.js';
import { ORDER_STATUSES } from './status.js';

// The order argument of priority(), so each test builds exactly what the function accepts.
type OrderInput = Parameters<typeof priority>[0];

const TODAY: IsoDate = '2026-12-18';

// The date `days` after `from`, or before it when `days` is negative. Date.UTC carries the day
// count over month and year ends, and every argument is a fixed number, so nothing reads the clock.
function addDays(from: IsoDate, days: number): IsoDate {
  const year = Number(from.slice(0, 4));
  const month = Number(from.slice(5, 7));
  const day = Number(from.slice(8, 10));
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

// The sweep: quantities from 1 unit to the 1,000,000 cap, and every whole-day offset from -400 to
// 400. That range holds the 38 offsets of the SQL parity test (design §9): -400, -31, -2, -1,
// 0 to 31, 60 and 400.
const SWEEP_QUANTITIES = [1, 2, 7, 99, 500, 1_200, 9_999, 10_000, 1_000_000];
const SWEEP_OFFSETS = Array.from({ length: 801 }, (_, i) => i - 400);

describe('priority', () => {
  // The nine examples of 12.5 (design §14.3), all with today = 2026-12-18.
  it('12.5 example: 1 unit due in 30 days scores 0', () => {
    const order: OrderInput = { quantity: 1, dueDate: '2027-01-17', status: 'PENDING' };
    expect(priority(order, TODAY)).toBe(0);
  });

  it('12.5 example: 100 units due in 15 days scores 50', () => {
    const order: OrderInput = { quantity: 100, dueDate: '2027-01-02', status: 'PENDING' };
    expect(priority(order, TODAY)).toBe(50);
  });

  it('12.5 example: 1 unit due today scores 60', () => {
    const order: OrderInput = { quantity: 1, dueDate: '2026-12-18', status: 'PENDING' };
    expect(priority(order, TODAY)).toBe(60);
  });

  it('12.5 example: 1,200 units due in 10 days scores 71', () => {
    const order: OrderInput = { quantity: 1_200, dueDate: '2026-12-28', status: 'PENDING' };
    expect(priority(order, TODAY)).toBe(71);
  });

  it('12.5 example: 1,200 units due in 3 days scores 85', () => {
    const order: OrderInput = { quantity: 1_200, dueDate: '2026-12-21', status: 'PENDING' };
    expect(priority(order, TODAY)).toBe(85);
  });

  it('12.5 example: 500 units 2 days overdue IN_PROGRESS scores 87', () => {
    const order: OrderInput = { quantity: 500, dueDate: '2026-12-16', status: 'IN_PROGRESS' };
    expect(priority(order, TODAY)).toBe(87);
  });

  it('12.5 example: 10,000 units overdue scores 100', () => {
    const order: OrderInput = { quantity: 10_000, dueDate: '2026-12-17', status: 'PENDING' };
    expect(priority(order, TODAY)).toBe(100);
  });

  it('12.5 example: 1,000,000 units due in 60 days scores 40', () => {
    const order: OrderInput = { quantity: 1_000_000, dueDate: '2027-02-16', status: 'PENDING' };
    expect(priority(order, TODAY)).toBe(40);
  });

  it('12.5 example: COMPLETED scores 0 whatever the date', () => {
    const order: OrderInput = { quantity: 10_000, dueDate: '2026-12-16', status: 'COMPLETED' };
    expect(priority(order, TODAY)).toBe(0);
  });

  it('rounds a score of exactly 2.5 up to 3, since halves round up (12.1)', () => {
    // A whole quantity never scores exactly x.5. The score is 60 x urgency + 10 x log10(quantity):
    // the first term is a whole number for a whole day count, and the second is irrational unless
    // the quantity is a power of ten. So the tie uses a fractional quantity. For 10 ** 0.25 units
    // due in 30 days, urgency is 0 and volume is log10(10 ** 0.25) / 4 = 0.0625, so the score is
    // 100 x (0.6 x 0 + 0.4 x 0.0625) = 2.5. Rounding half to even would give 2.
    const order: OrderInput = { quantity: 10 ** 0.25, dueDate: '2027-01-17', status: 'PENDING' };
    const { urgency, volume, score } = priorityParts(order, TODAY);
    expect(100 * (0.6 * urgency + 0.4 * volume)).toBe(2.5); // the premise: an exact tie
    expect(score).toBe(3);
  });

  it('rounds 62.4999... down to 62, so a score just under a half does not round up', () => {
    // 1,122 units due in 14 days: 60 x (1 - 14/30) + 10 x log10(1122) = 32 + 30.49993 = 62.49993.
    // Each of the nine 12.5 examples is a whole number or has a fraction of .79 or more, so a
    // ceiling in place of the rounding would pass all nine. This case is the one that fails it.
    const order: OrderInput = { quantity: 1_122, dueDate: '2027-01-01', status: 'PENDING' };
    expect(priority(order, TODAY)).toBe(62);
  });

  it('rounds 62.5038 up to 63, so a score just over a half rounds up', () => {
    // 1,123 units due in 14 days: 32 + 10 x log10(1123) = 32 + 30.50380 = 62.50380. Together with
    // the 1,122-unit case, a whole quantity on each side of 62.5 pins the rounding point.
    const order: OrderInput = { quantity: 1_123, dueDate: '2027-01-01', status: 'PENDING' };
    expect(priority(order, TODAY)).toBe(63);
  });

  it('scores a whole number from 0 to 100 for every status, quantity and due date in the sweep', () => {
    const outside: string[] = [];
    for (const status of ORDER_STATUSES) {
      for (const quantity of SWEEP_QUANTITIES) {
        for (const offset of SWEEP_OFFSETS) {
          const score = priority({ quantity, dueDate: addDays(TODAY, offset), status }, TODAY);
          if (!Number.isInteger(score) || score < 0 || score > 100) {
            outside.push(`${status}, ${quantity} units, ${offset} days: ${score}`);
          }
        }
      }
    }
    expect(outside).toEqual([]);
  });

  it('scores 0 for a COMPLETED order at every quantity and due date in the sweep', () => {
    const notZero: string[] = [];
    for (const quantity of SWEEP_QUANTITIES) {
      for (const offset of SWEEP_OFFSETS) {
        const dueDate = addDays(TODAY, offset);
        const score = priority({ quantity, dueDate, status: 'COMPLETED' }, TODAY);
        if (score !== 0) notZero.push(`${quantity} units, ${offset} days: ${score}`);
      }
    }
    expect(notZero).toEqual([]);
  });

  it('gives the same score for equal inputs', () => {
    const first: OrderInput = { quantity: 1_200, dueDate: '2026-12-28', status: 'PENDING' };
    const second: OrderInput = { quantity: 1_200, dueDate: '2026-12-28', status: 'PENDING' };
    const score = priority(first, TODAY);
    expect(score).toBe(71); // a real score, so two equal NaN results cannot pass
    expect(priority(second, TODAY)).toBe(score);
  });

  it('depends on the days from today to the due date, not on the calendar dates', () => {
    // Both pairs are 10 days apart. The second pair spans 29 February 2024.
    const december: OrderInput = { quantity: 1_200, dueDate: '2026-12-28', status: 'PENDING' };
    const leapYear: OrderInput = { quantity: 1_200, dueDate: '2024-03-06', status: 'PENDING' };
    expect(priority(december, TODAY)).toBe(71);
    expect(priority(leapYear, '2024-02-25')).toBe(71);
  });

  it('changes with today: one day closer to the due date scores higher', () => {
    const order: OrderInput = { quantity: 1_200, dueDate: '2026-12-28', status: 'PENDING' };
    expect(priority(order, '2026-12-19')).toBeGreaterThan(priority(order, TODAY));
  });
});

describe('priorityParts', () => {
  it('gives daysUntilDue -2 and urgency exactly 1 for a 500-unit order due 2026-12-16', () => {
    const order: OrderInput = { quantity: 500, dueDate: '2026-12-16', status: 'IN_PROGRESS' };
    const parts = priorityParts(order, TODAY);
    expect(parts.daysUntilDue).toBe(-2);
    expect(parts.urgency).toBe(1);
  });

  it.each([1, 30, 400])('gives urgency exactly 1 for an order overdue by %i d', (daysOverdue) => {
    const order: OrderInput = {
      quantity: 500,
      dueDate: addDays(TODAY, -daysOverdue),
      status: 'PENDING',
    };
    expect(priorityParts(order, TODAY).urgency).toBe(1);
  });

  it('returns score 0 and still returns finite urgency and volume for a COMPLETED order', () => {
    const order: OrderInput = { quantity: 10_000, dueDate: '2026-12-16', status: 'COMPLETED' };
    const parts = priorityParts(order, TODAY);
    expect(parts.score).toBe(0);
    expect(Number.isFinite(parts.urgency)).toBe(true);
    expect(Number.isFinite(parts.volume)).toBe(true);
  });

  it('gives volume exactly 0 for 1 unit', () => {
    const order: OrderInput = { quantity: 1, dueDate: '2026-12-28', status: 'PENDING' };
    expect(priorityParts(order, TODAY).volume).toBe(0);
  });

  it('gives volume exactly 1 for 10,000 units, since Math.log10(10000) is exactly 4', () => {
    const order: OrderInput = { quantity: 10_000, dueDate: '2026-12-28', status: 'PENDING' };
    expect(priorityParts(order, TODAY).volume).toBe(1);
  });

  it('returns the parts behind a score: 1,200 units due in 10 days', () => {
    const order: OrderInput = { quantity: 1_200, dueDate: '2026-12-28', status: 'PENDING' };
    const parts = priorityParts(order, TODAY);
    expect(parts.daysUntilDue).toBe(10);
    expect(parts.urgency).toBeCloseTo(2 / 3, 10); // 1 - 10 / 30
    expect(parts.volume).toBeCloseTo(0.7698, 4); // log10(1200) / 4 = 3.0792 / 4
    expect(parts.score).toBe(71);
  });

  it('reports daysUntilDue as the whole days from today to the due date at every sweep offset', () => {
    // This also confirms that addDays builds the dates the sweeps claim to cover.
    const wrong = SWEEP_OFFSETS.filter((offset) => {
      const order: OrderInput = { quantity: 1, dueDate: addDays(TODAY, offset), status: 'PENDING' };
      return priorityParts(order, TODAY).daysUntilDue !== offset;
    });
    expect(wrong).toEqual([]);
  });
});
