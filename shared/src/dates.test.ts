import { describe, expect, it } from 'vitest';
import { daysBetween, isIsoDate, isOverdue, todayUtc } from './dates.js';
import type { OrderStatus } from './status.js';

describe('isIsoDate', () => {
  it('accepts a real date in YYYY-MM-DD form', () => {
    expect(isIsoDate('2026-12-18')).toBe(true);
  });

  it('rejects 2026-02-30, which is not a real calendar date', () => {
    expect(isIsoDate('2026-02-30')).toBe(false);
  });

  it.each(['2024-02-29', '2000-02-29'])('accepts %s, a real leap day', (v) => {
    expect(isIsoDate(v)).toBe(true);
  });

  it.each(['2026-02-29', '1900-02-29'])('rejects %s, since that year has no 29 February', (v) => {
    expect(isIsoDate(v)).toBe(false);
  });

  it.each(['2026-13-01', '2026-00-10', '2026-01-00', '2026-01-32', '2026-04-31'])(
    'rejects %s, whose month or day does not exist',
    (v) => {
      expect(isIsoDate(v)).toBe(false);
    },
  );

  it.each([
    '',
    '2026-1-5',
    '26-01-05',
    '2026/01/05',
    '20260105',
    '2026-12-18T00:00:00.000Z',
    ' 2026-12-18',
    '2026-12-18\n',
  ])('rejects %j, which is not in YYYY-MM-DD form', (v) => {
    expect(isIsoDate(v)).toBe(false);
  });

  it('rejects a year before 0100, which Date.UTC would read as a year in 1900-1999', () => {
    expect(isIsoDate('0099-12-31')).toBe(false);
  });
});

describe('todayUtc', () => {
  it('returns the UTC date late in the UTC day, when local time east of UTC is a day ahead', () => {
    expect(todayUtc(new Date('2026-12-18T23:30:00.000Z'))).toBe('2026-12-18');
  });

  it('returns the UTC date early in the UTC day, when local time west of UTC is a day behind', () => {
    expect(todayUtc(new Date('2026-12-18T00:00:00.000Z'))).toBe('2026-12-18');
  });
});

describe('daysBetween', () => {
  it('returns 0 for the same date', () => {
    expect(daysBetween('2026-12-18', '2026-12-18')).toBe(0);
  });

  it('counts 1 day across a month boundary', () => {
    expect(daysBetween('2026-01-31', '2026-02-01')).toBe(1);
  });

  it('counts 1 day across a year boundary', () => {
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
  });

  it('counts 30 days from 2026-12-18 to 2027-01-17', () => {
    expect(daysBetween('2026-12-18', '2027-01-17')).toBe(30);
  });

  it('counts 29 February in a leap year', () => {
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2);
  });

  it('counts no 29 February outside a leap year', () => {
    expect(daysBetween('2026-02-28', '2026-03-01')).toBe(1);
  });

  it('is negative when the arguments are reversed', () => {
    expect(daysBetween('2026-02-01', '2026-01-31')).toBe(-1);
    expect(daysBetween('2027-01-17', '2026-12-18')).toBe(-30);
  });
});

describe('isOverdue', () => {
  it.each<OrderStatus>(['PENDING', 'IN_PROGRESS'])(
    'is false for an order due today with status %s',
    (status) => {
      expect(isOverdue({ dueDate: '2026-12-18', status }, '2026-12-18')).toBe(false);
    },
  );

  it('is false for a COMPLETED order whose due date has passed', () => {
    expect(isOverdue({ dueDate: '2026-12-01', status: 'COMPLETED' }, '2026-12-18')).toBe(false);
  });

  it('is true for a PENDING order due the day before today', () => {
    expect(isOverdue({ dueDate: '2026-12-17', status: 'PENDING' }, '2026-12-18')).toBe(true);
  });

  it('is true for an IN_PROGRESS order whose due date has passed', () => {
    expect(isOverdue({ dueDate: '2026-12-10', status: 'IN_PROGRESS' }, '2026-12-18')).toBe(true);
  });

  it('is false for an order due after today', () => {
    expect(isOverdue({ dueDate: '2026-12-19', status: 'PENDING' }, '2026-12-18')).toBe(false);
  });

  it('is true for an order due on the last day of the previous year', () => {
    expect(isOverdue({ dueDate: '2026-12-31', status: 'PENDING' }, '2027-01-01')).toBe(true);
  });
});
