import { daysBetween, isIsoDate, isOverdue } from '@sudu/shared';
import type { OrderStatus } from '@sudu/shared';
import type Database from 'better-sqlite3';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { verifyPassword } from './auth/password.js';
import { fixedClock } from './clock.js';
import { openDatabase } from './db/database.js';
import { runMigrations } from './db/migrate.js';
import { OrderRepository } from './db/order-repository.js';
import type { NewOrder, StoredOrder } from './db/order-repository.js';
import { UserRepository } from './db/user-repository.js';
import { SEED_ORDERS } from './seed-data.js';
import { seedOrdersIfEmpty } from './seed.js';
import { AuthService } from './services/auth-service.js';

const NOW_ISO = '2026-06-15T10:00:00.000Z';
const DAY_MS = 86_400_000;

// YYYY-MM-DDTHH:MM:SS.sssZ, the timestamp format the API returns (requirement 4.1).
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// A new in-memory database with every file in server/migrations/ applied, closed when the test ends.
function migratedDatabase(): Database.Database {
  const db = openDatabase(':memory:');
  onTestFinished(() => {
    db.close();
  });
  runMigrations(db);
  return db;
}

// A repository on a new migrated database, seeded with the clock stopped at `iso`.
function seededRepository(iso: string): {
  repo: OrderRepository;
  at: { nowIso: string; today: string };
  inserted: number;
} {
  const repo = new OrderRepository(migratedDatabase());
  const at = fixedClock(iso).snapshot();
  const inserted = seedOrdersIfEmpty(repo, at);
  return { repo, at, inserted };
}

// Every stored order, read by id from 1 up to the count.
function storedOrders(repo: OrderRepository): StoredOrder[] {
  const rows: StoredOrder[] = [];
  for (let id = 1; id <= repo.count(); id += 1) {
    const row = repo.findById(id);
    if (row === undefined) throw new Error(`No order with id ${id}`);
    rows.push(row);
  }
  return rows;
}

describe('SEED_ORDERS', () => {
  it('names each order after a different part, trimmed, 1 to 120 characters long', () => {
    const names = SEED_ORDERS.map((order) => order.productName);

    expect(new Set(names).size).toBe(50);
    expect(names.filter((name) => name !== name.trim())).toEqual([]);
    expect(names.filter((name) => name.length < 1 || name.length > 120)).toEqual([]);
  });

  it('uses no placeholder text such as Lorem, Test, Sample or a numbered name', () => {
    const placeholders = SEED_ORDERS.map((order) => order.productName).filter(
      (name) =>
        /\b(lorem|ipsum|test|sample)\b/i.test(name) ||
        /\b(item|product|part|order)\s*#?\d+\b/i.test(name),
    );

    expect(placeholders).toEqual([]);
  });

  it('orders from 1 to 50,000 units, with exactly 1 and 10,000 among small, mid and large runs', () => {
    const quantities = SEED_ORDERS.map((order) => order.quantity);

    expect(quantities.every((q) => Number.isInteger(q) && q >= 1 && q <= 50_000)).toBe(true);
    expect(quantities).toContain(1);
    expect(quantities).toContain(10_000);
    // At least five runs in each band, so the volume part of the gauge shows its whole range.
    expect(quantities.filter((q) => q < 100).length).toBeGreaterThanOrEqual(5);
    expect(quantities.filter((q) => q >= 100 && q < 10_000).length).toBeGreaterThanOrEqual(5);
    expect(quantities.filter((q) => q >= 10_000).length).toBeGreaterThanOrEqual(5);
  });

  it('dates the open orders: 8 overdue, 4 due today or tomorrow, the other 23 in 2 to 90 days', () => {
    const open = SEED_ORDERS.filter((order) => order.status !== 'COMPLETED').map(
      (order) => order.dueInDays,
    );
    const all = SEED_ORDERS.map((order) => order.dueInDays);

    expect({
      open: open.length,
      openOverdue: open.filter((days) => days < 0).length,
      dueTodayOrTomorrow: all.filter((days) => days === 0 || days === 1).length,
      openDueIn2To90Days: open.filter((days) => days >= 2 && days <= 90).length,
      dueLaterThan90Days: all.filter((days) => days > 90).length,
    }).toEqual({
      open: 35,
      openOverdue: 8,
      dueTodayOrTomorrow: 4,
      openDueIn2To90Days: 23,
      dueLaterThan90Days: 0,
    });
  });

  it('creates every order 0 to 60 whole days ago and never after its due date (A2)', () => {
    const ages = SEED_ORDERS.map((order) => order.createdDaysAgo);

    expect(ages.every((days) => Number.isInteger(days) && days >= 0 && days <= 60)).toBe(true);
    expect(SEED_ORDERS.filter((order) => order.createdDaysAgo + order.dueInDays < 0)).toEqual([]);
  });
});

describe('seedOrdersIfEmpty', () => {
  it('inserts the 50 seed orders into an empty table as ids 1 to 50, in SEED_ORDERS order', () => {
    const { repo, inserted } = seededRepository(NOW_ISO);

    expect(inserted).toBe(50);
    expect(repo.count()).toBe(50);
    expect(
      SEED_ORDERS.map((_, i) => {
        const row = repo.findById(i + 1);
        return row && { id: row.id, productName: row.productName, quantity: row.quantity };
      }),
    ).toStrictEqual(
      SEED_ORDERS.map((order, i) => ({
        id: i + 1,
        productName: order.productName,
        quantity: order.quantity,
      })),
    );
    expect(repo.findById(51)).toBeUndefined();
  });

  it('stores 20 PENDING, 15 IN_PROGRESS and 15 COMPLETED orders', () => {
    const { repo } = seededRepository(NOW_ISO);
    const counts: Record<OrderStatus, number> = { PENDING: 0, IN_PROGRESS: 0, COMPLETED: 0 };

    for (const row of storedOrders(repo)) counts[row.status] += 1;

    expect(counts).toEqual({ PENDING: 20, IN_PROGRESS: 15, COMPLETED: 15 });
  });

  it('makes exactly eight open orders overdue, by 1, 2, 3, 5, 7, 9, 12 and 20 days', () => {
    const { repo, at } = seededRepository(NOW_ISO);

    const overdue = storedOrders(repo).filter((row) => isOverdue(row, at.today));

    expect(
      overdue.map((row) => daysBetween(at.today, row.dueDate)).toSorted((a, b) => a - b),
    ).toEqual([-20, -12, -9, -7, -5, -3, -2, -1]);
  });

  it.each([NOW_ISO, '2026-12-31T23:30:00.000Z', '2028-02-28T00:00:00.000Z'])(
    'sets each due date dueInDays days from today in UTC, with the clock at %s',
    (iso) => {
      const { repo, at } = seededRepository(iso);

      const rows = storedOrders(repo);

      expect(rows.filter((row) => !isIsoDate(row.dueDate))).toEqual([]);
      expect(rows.map((row) => daysBetween(at.today, row.dueDate))).toEqual(
        SEED_ORDERS.map((order) => order.dueInDays),
      );
    },
  );

  it('stamps both timestamps createdDaysAgo whole days before now, one instant per order', () => {
    const { repo, at } = seededRepository(NOW_ISO);
    const now = Date.parse(at.nowIso);

    const rows = storedOrders(repo);

    expect(rows.filter((row) => !ISO_TIMESTAMP.test(row.createdAt))).toEqual([]);
    expect(rows.filter((row) => row.updatedAt !== row.createdAt)).toEqual([]);
    expect(rows.map((row) => Math.floor((now - Date.parse(row.createdAt)) / DAY_MS))).toEqual(
      SEED_ORDERS.map((order) => order.createdDaysAgo),
    );
    // Ids follow creation order, as they do for orders created through the API, so no two
    // orders share a creation time and sorting by createdAt has no ties.
    const createdAt = rows.map((row) => row.createdAt);
    expect(new Set(createdAt).size).toBe(50);
    expect(createdAt).toEqual(createdAt.toSorted());
  });

  it('never stamps an order as created after its due date', () => {
    const { repo } = seededRepository(NOW_ISO);

    expect(storedOrders(repo).filter((row) => row.createdAt.slice(0, 10) > row.dueDate)).toEqual(
      [],
    );
  });

  it('stores identical rows in two databases seeded with the same clock', () => {
    const first = seededRepository(NOW_ISO);
    const second = seededRepository(NOW_ISO);

    expect(storedOrders(second.repo)).toStrictEqual(storedOrders(first.repo));
  });

  it('inserts nothing and returns 0 when the table already holds an order (15.5)', () => {
    const repo = new OrderRepository(migratedDatabase());
    const existing: NewOrder = {
      productName: 'Hydraulic pump housing',
      quantity: 40,
      dueDate: '2026-06-30',
      status: 'IN_PROGRESS',
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-02T08:00:00.000Z',
    };
    const row = repo.insert(existing);

    const inserted = seedOrdersIfEmpty(repo, fixedClock(NOW_ISO).snapshot());

    expect(inserted).toBe(0);
    expect(repo.count()).toBe(1);
    expect(repo.findById(row.id)).toStrictEqual(row);
  });
});

// Each ensureManager call runs scrypt, a few hundred milliseconds, so slow machines get more time.
describe('AuthService.ensureManager', { timeout: 15_000 }, () => {
  const PASSWORD = 'night shift wrench 7';
  const NEW_PASSWORD = 'day shift caliper 9';
  // A placeholder: these tests never sign a token.
  const JWT_SECRET = 'test-only-jwt-secret-0123456789abcdef';

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates the Manager with a scrypt hash of the password, never the password itself', async () => {
    const users = new UserRepository(migratedDatabase());

    await new AuthService(users, JWT_SECRET).ensureManager('manager', PASSWORD);

    const user = users.findByUsername('manager');
    expect(user).toMatchObject({ id: 1, username: 'manager' });
    expect(user?.passwordHash).toMatch(/^scrypt\$/);
    expect(user?.passwordHash).not.toContain(PASSWORD);
    await expect(verifyPassword(PASSWORD, user?.passwordHash ?? '')).resolves.toBe(true);
  });

  it('returns nothing and writes nothing to the console (16.10)', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    const users = new UserRepository(migratedDatabase());

    await expect(
      new AuthService(users, JWT_SECRET).ensureManager('manager', PASSWORD),
    ).resolves.toBeUndefined();

    expect(spies.filter((spy) => spy.mock.calls.length > 0)).toEqual([]);
  });

  it('replaces the hash on the same row when run again with a new password (15.6)', async () => {
    const users = new UserRepository(migratedDatabase());
    const service = new AuthService(users, JWT_SECRET);
    await service.ensureManager('manager', PASSWORD);
    const before = users.findByUsername('manager');

    await service.ensureManager('manager', NEW_PASSWORD);

    const after = users.findByUsername('manager');
    // The same id: the row was updated, not deleted and inserted again.
    expect(after?.id).toBe(before?.id);
    expect(after?.passwordHash).not.toBe(before?.passwordHash);
    await expect(verifyPassword(PASSWORD, after?.passwordHash ?? '')).resolves.toBe(false);
    await expect(verifyPassword(NEW_PASSWORD, after?.passwordHash ?? '')).resolves.toBe(true);
  });

  it('removes any other user, so only the Manager the environment names can sign in (A3)', async () => {
    const users = new UserRepository(migratedDatabase());
    const service = new AuthService(users, JWT_SECRET);
    // A Manager from an earlier boot, before MANAGER_USERNAME changed.
    await service.ensureManager('former-manager', 'previous shift password');

    await service.ensureManager('manager', PASSWORD);

    expect(users.findByUsername('former-manager')).toBeUndefined();
    expect(users.findByUsername('manager')).toMatchObject({ username: 'manager' });
  });
});
