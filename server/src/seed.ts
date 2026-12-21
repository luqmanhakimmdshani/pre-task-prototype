// Fills an empty database with the demo orders (design §7.3; requirements 15.4, 15.5). It writes
// only through OrderRepository (20.3) and skips createOrderSchema on purpose: A2 lets existing
// orders become overdue, and the past due dates are the point. Every value comes from `at` and
// SEED_ORDERS, so the same `at` always gives the same rows.
import type { IsoDate } from '@sudu/shared';
import type { NewOrder, OrderRepository } from './db/order-repository.js';
import { SEED_ORDERS } from './seed-data.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

// The date `days` after `day`, or before it when `days` is negative. Date.UTC carries the day
// count over month and year ends, in UTC, so no local timezone or daylight saving applies.
function addDays(day: IsoDate, days: number): IsoDate {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const date = Number(day.slice(8, 10));
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/**
 * Inserts the 50 SEED_ORDERS, in their array order, when the orders table is empty, and returns
 * the number inserted: 50, or 0 when the table holds any order (15.5). Boot calls it once, before
 * the server listens. `at` is the boot's clock snapshot.
 */
export function seedOrdersIfEmpty(
  repo: OrderRepository,
  at: { nowIso: string; today: IsoDate },
): number {
  if (repo.count() > 0) return 0;
  const now = Date.parse(at.nowIso);
  const rows: NewOrder[] = SEED_ORDERS.map((order, index) => {
    // Whole days keep the time of day of `now`. Each order then goes back another (index mod 24)
    // hours, so the orders do not all share one time of day. That is under a day, so
    // createdDaysAgo stays the order's age in whole days.
    const createdAt = new Date(
      now - order.createdDaysAgo * DAY_MS - (index % 24) * HOUR_MS,
    ).toISOString();
    return {
      productName: order.productName,
      quantity: order.quantity,
      status: order.status,
      dueDate: addDays(at.today, order.dueInDays),
      createdAt,
      updatedAt: createdAt,
    };
  });
  // One transaction: all 50 orders or none.
  repo.insertMany(rows);
  return rows.length;
}
