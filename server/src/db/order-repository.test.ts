import { ORDER_STATUSES, daysBetween, priority } from '@sudu/shared';
import type { IsoDate, OrderStatus } from '@sudu/shared';
import type Database from 'better-sqlite3';
import { describe, expect, it, onTestFinished } from 'vitest';
import { openDatabase } from './database.js';
import { runMigrations } from './migrate.js';
import { OrderRepository, PRIORITY_SQL } from './order-repository.js';
import type { NewOrder, OrderListQuery, StoredOrder } from './order-repository.js';

type Db = Database.Database;
type SortKey = OrderListQuery['sort'];
type Direction = OrderListQuery['order'];

const TODAY: IsoDate = '2026-12-18';

const NEW_ORDER: NewOrder = {
  productName: 'Hydraulic pump housing',
  quantity: 1_200,
  dueDate: '2026-12-28',
  status: 'PENDING',
  createdAt: '2026-12-18T09:00:00.000Z',
  updatedAt: '2026-12-18T09:00:00.000Z',
};

// A new in-memory database with every file in server/migrations/ applied, closed when the test ends.
function migratedDatabase(): Db {
  const db = openDatabase(':memory:');
  onTestFinished(() => {
    db.close();
  });
  runMigrations(db);
  return db;
}

// The date `days` after `from`, or before it when `days` is negative. Date.UTC carries the day
// count over month and year ends, and every argument is a fixed number, so nothing reads the clock.
function addDays(from: IsoDate, days: number): IsoDate {
  const year = Number(from.slice(0, 4));
  const month = Number(from.slice(5, 7));
  const day = Number(from.slice(8, 10));
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

// The value at position `i` of `values`, starting again from the first after the last.
function cycle<T>(values: readonly [T, ...T[]], i: number): T {
  return values[i % values.length] ?? values[0];
}

describe('PRIORITY_SQL', () => {
  // The parity grid of design §9, built in SQL: every quantity from 1 to 10,000 and 1,000,000,
  // crossed with 38 due dates (-400, -31, -2, -1, 0 to 31, 60 and 400 days from @today), all with
  // the status @status. Its columns carry the orders table's names, so PRIORITY_SQL runs on it
  // unchanged. The modifier is day_offset || ' days', such as '-400 days' or '5 days', because
  // '+' || day_offset would give '+-400 days', which date() rejects.
  const GRID_SQL = `
    WITH RECURSIVE
      counter(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM counter WHERE n < 10000),
      quantities(quantity) AS (SELECT n FROM counter UNION ALL SELECT 1000000),
      near_days(day_offset) AS (
        SELECT 0 UNION ALL SELECT day_offset + 1 FROM near_days WHERE day_offset < 31
      ),
      day_offsets(day_offset) AS (
        SELECT day_offset FROM near_days UNION ALL VALUES (-400), (-31), (-2), (-1), (60), (400)
      ),
      grid AS (
        SELECT quantity, date(@today, day_offset || ' days') AS due_date, @status AS status,
               day_offset
        FROM quantities CROSS JOIN day_offsets
      )
    SELECT quantity, due_date, status, day_offset, ${PRIORITY_SQL} AS p FROM grid
  `;

  // 10,001 quantities times 38 due dates.
  const GRID_ROWS = 380_038;

  // One grid row as raw() returns it: the order's fields, the offset its due date was built from,
  // and the score PRIORITY_SQL gave it.
  type GridRow = [
    quantity: number,
    dueDate: IsoDate,
    status: OrderStatus,
    dayOffset: number,
    sqlScore: number,
  ];

  interface GridComparison {
    rows: number;
    // Rows whose due date is not dayOffset days after today, which would mean a wrong grid.
    wrongDates: number;
    mismatches: number;
    // The first ten rows where PRIORITY_SQL and priority() disagree.
    firstMismatches: string[];
    sqlScores: Set<number>;
  }

  // Runs the grid for `today` and `status` and compares the SQL score of every row with
  // priority(). iterate() reads one row at a time, so memory stays flat over the ~380,000 rows.
  function compareGrid(db: Db, today: IsoDate, status: OrderStatus): GridComparison {
    const grid = db.prepare<{ today: IsoDate; status: OrderStatus }, GridRow>(GRID_SQL).raw();
    const result: GridComparison = {
      rows: 0,
      wrongDates: 0,
      mismatches: 0,
      firstMismatches: [],
      sqlScores: new Set(),
    };
    for (const [quantity, dueDate, rowStatus, dayOffset, sqlScore] of grid.iterate({
      today,
      status,
    })) {
      result.rows += 1;
      if (daysBetween(today, dueDate) !== dayOffset) result.wrongDates += 1;
      result.sqlScores.add(sqlScore);
      const tsScore = priority({ quantity, dueDate, status: rowStatus }, today);
      if (sqlScore !== tsScore) {
        result.mismatches += 1;
        if (result.firstMismatches.length < 10) {
          result.firstMismatches.push(
            `quantity ${quantity}, due_date ${dueDate}: SQL ${sqlScore}, TS ${tsScore}`,
          );
        }
      }
    }
    return result;
  }

  it(
    'scores all 380,038 PENDING grid points exactly like priority(), with zero mismatches',
    { timeout: 30_000 },
    () => {
      const result = compareGrid(migratedDatabase(), TODAY, 'PENDING');

      expect(result).toMatchObject({
        rows: GRID_ROWS,
        wrongDates: 0,
        mismatches: 0,
        firstMismatches: [],
      });
      // The premise: the grid reaches both ends of the range, so it covers the clamped corners.
      expect(Math.min(...result.sqlScores)).toBe(0);
      expect(Math.max(...result.sqlScores)).toBe(100);
    },
  );

  it(
    'scores 0 for COMPLETED at every point of the same grid, as priority() does',
    { timeout: 30_000 },
    () => {
      const result = compareGrid(migratedDatabase(), TODAY, 'COMPLETED');

      expect(result).toMatchObject({
        rows: GRID_ROWS,
        wrongDates: 0,
        mismatches: 0,
        firstMismatches: [],
      });
      expect([...result.sqlScores]).toEqual([0]);
    },
  );
});

describe('OrderRepository.insert, findById and count', () => {
  it('stores a new order and returns the stored row, read back with RETURNING', () => {
    const repo = new OrderRepository(migratedDatabase());

    const row = repo.insert(NEW_ORDER);

    // Exactly the seven stored fields: no priority is written or returned (12.6).
    expect(row).toStrictEqual({ id: 1, ...NEW_ORDER });
    expect(repo.findById(row.id)).toStrictEqual(row);
  });

  it('returns undefined from findById for an id that matches no order', () => {
    const repo = new OrderRepository(migratedDatabase());
    const row = repo.insert(NEW_ORDER);

    expect(repo.findById(row.id + 1)).toBeUndefined();
  });

  it('counts every stored order', () => {
    const repo = new OrderRepository(migratedDatabase());
    expect(repo.count()).toBe(0);

    repo.insert(NEW_ORDER);
    repo.insertMany([NEW_ORDER, NEW_ORDER, NEW_ORDER]);

    expect(repo.count()).toBe(4);
  });
});

describe('OrderRepository.insertMany', () => {
  it('inserts the orders in the given order, so their ids follow it', () => {
    const repo = new OrderRepository(migratedDatabase());
    const orders: NewOrder[] = [
      { ...NEW_ORDER, productName: 'Gearbox output shaft', quantity: 40 },
      { ...NEW_ORDER, productName: 'Stainless flange DN50', status: 'IN_PROGRESS' },
      { ...NEW_ORDER, productName: 'Conveyor roller 50 mm', dueDate: '2026-12-10' },
    ];

    repo.insertMany(orders);

    expect([1, 2, 3].map((id) => repo.findById(id))).toStrictEqual(
      orders.map((order, i) => ({ id: i + 1, ...order })),
    );
    expect(repo.count()).toBe(3);
  });

  it('inserts none of the orders when one fails a CHECK, since they share one transaction', () => {
    const repo = new OrderRepository(migratedDatabase());
    const orders: NewOrder[] = [NEW_ORDER, NEW_ORDER, { ...NEW_ORDER, quantity: 0 }];

    expect(() => repo.insertMany(orders)).toThrow('CHECK constraint failed');
    expect(repo.count()).toBe(0);
  });
});

describe('OrderRepository.list', () => {
  const PRODUCT_NAMES: [string, ...string[]] = [
    'Gearbox output shaft',
    'M8 hex bolt, zinc plated',
    'Stainless flange DN50',
  ];

  // 200 orders whose sort keys repeat, so every sort has ties: 5 quantities, 7 due dates and
  // 3 statuses cycle together and repeat every 105 orders, 10 creation times cycle every 10
  // orders, and every COMPLETED order scores 0.
  function twoHundredOrders(): NewOrder[] {
    return Array.from({ length: 200 }, (_, i) => {
      const createdAt = `2026-12-${String(1 + (i % 10)).padStart(2, '0')}T08:00:00.000Z`;
      return {
        productName: `${cycle(PRODUCT_NAMES, i)} ${i + 1}`,
        quantity: cycle([1, 10, 100, 1_200, 10_000], i),
        dueDate: addDays(TODAY, cycle([-5, 0, 3, 10, 30, 60, 120], i)),
        status: cycle(ORDER_STATUSES, i),
        createdAt,
        updatedAt: createdAt,
      };
    });
  }

  // A repository holding twoHundredOrders(), and the orders as stored: ids 1 to 200 in insert
  // order, as the insertMany test shows.
  function repositoryWithTwoHundredOrders(): { repo: OrderRepository; stored: StoredOrder[] } {
    const repo = new OrderRepository(migratedDatabase());
    const orders = twoHundredOrders();
    repo.insertMany(orders);
    return { repo, stored: orders.map((order, i) => ({ id: i + 1, ...order })) };
  }

  const ALL_IDS = Array.from({ length: 200 }, (_, i) => i + 1);

  // Each neighbouring pair of `rows` out of priority order on TODAY: for desc, a lower score before
  // a higher one, or two equal scores with the lower id first; for asc, the reverse of both.
  function pairsOutOfPriorityOrder(rows: readonly StoredOrder[], order: Direction): string[] {
    const sign = order === 'asc' ? 1 : -1;
    const broken: string[] = [];
    for (const [i, row] of rows.entries()) {
      const previous = rows[i - 1];
      if (previous === undefined) continue;
      const score = priority(row, TODAY);
      const previousScore = priority(previous, TODAY);
      const scoreStep = sign * (score - previousScore);
      const idStep = sign * (row.id - previous.id);
      if (scoreStep < 0 || (scoreStep === 0 && idStep < 0)) {
        broken.push(`id ${previous.id} (${previousScore}) before id ${row.id} (${score})`);
      }
    }
    return broken;
  }

  function compareText(a: string, b: string): number {
    if (a < b) return -1;
    return a > b ? 1 : 0;
  }

  // Two orders compared by each sort key, lowest first.
  const COMPARE_BY: Record<SortKey, (a: StoredOrder, b: StoredOrder) => number> = {
    priority: (a, b) => priority(a, TODAY) - priority(b, TODAY),
    dueDate: (a, b) => compareText(a.dueDate, b.dueDate),
    createdAt: (a, b) => compareText(a.createdAt, b.createdAt),
  };

  // The page list() should return for `query`, worked out in TypeScript from the stored orders:
  // keep the status asked for, sort by the key and then by id, both in the query's direction,
  // and cut out the page.
  function expectedPage(stored: readonly StoredOrder[], query: OrderListQuery): StoredOrder[] {
    const sign = query.order === 'asc' ? 1 : -1;
    const compare = COMPARE_BY[query.sort];
    return stored
      .filter((order) => query.status === undefined || order.status === query.status)
      .toSorted((a, b) => sign * (compare(a, b) || a.id - b.id))
      .slice(query.offset, query.offset + query.limit);
  }

  const SORTS: { sort: SortKey; order: Direction }[] = [
    { sort: 'priority', order: 'desc' },
    { sort: 'priority', order: 'asc' },
    { sort: 'dueDate', order: 'desc' },
    { sort: 'dueDate', order: 'asc' },
    { sort: 'createdAt', order: 'desc' },
    { sort: 'createdAt', order: 'asc' },
  ];

  it('pages 200 orders by priority, highest first, with equal scores by id descending', () => {
    const { repo } = repositoryWithTwoHundredOrders();
    const query: OrderListQuery = {
      sort: 'priority',
      order: 'desc',
      limit: 100,
      offset: 0,
      today: TODAY,
    };

    const first = repo.list(query);
    const second = repo.list({ ...query, offset: 100 });

    const rows = [...first.rows, ...second.rows];
    expect([first.total, second.total]).toEqual([200, 200]);
    expect([first.rows.length, second.rows.length]).toEqual([100, 100]);
    // Every id exactly once: the pages do not overlap and miss no order.
    expect(rows.map((row) => row.id).toSorted((a, b) => a - b)).toEqual(ALL_IDS);
    expect(pairsOutOfPriorityOrder(rows, 'desc')).toEqual([]);
    // The premise: the 200 orders share 17 scores, so the id tie-break orders most of them.
    expect(new Set(rows.map((row) => priority(row, TODAY))).size).toBe(17);
  });

  it('pages 200 orders by priority, lowest first, with equal scores by id ascending', () => {
    const { repo } = repositoryWithTwoHundredOrders();
    const query: OrderListQuery = {
      sort: 'priority',
      order: 'asc',
      limit: 100,
      offset: 0,
      today: TODAY,
    };

    const first = repo.list(query);
    const second = repo.list({ ...query, offset: 100 });

    const rows = [...first.rows, ...second.rows];
    expect([first.total, second.total]).toEqual([200, 200]);
    expect([first.rows.length, second.rows.length]).toEqual([100, 100]);
    expect(rows.map((row) => row.id).toSorted((a, b) => a - b)).toEqual(ALL_IDS);
    expect(pairsOutOfPriorityOrder(rows, 'asc')).toEqual([]);
  });

  it.each(SORTS)(
    'pages every order by $sort $order, ties by id the same way, as a TypeScript sort does',
    ({ sort, order }) => {
      const { repo, stored } = repositoryWithTwoHundredOrders();

      // Pages of 30: six full pages, a last page of 20, then a page past the end.
      for (let offset = 0; offset <= 210; offset += 30) {
        const query: OrderListQuery = { sort, order, limit: 30, offset, today: TODAY };
        expect(repo.list(query)).toStrictEqual({ rows: expectedPage(stored, query), total: 200 });
      }
    },
  );

  it.each(SORTS)(
    'pages the IN_PROGRESS orders by $sort $order, ties by id the same way, as a TypeScript sort does',
    ({ sort, order }) => {
      const { repo, stored } = repositoryWithTwoHundredOrders();

      // 67 orders are IN_PROGRESS: pages of 30, 30 and 7, then a page past the end.
      for (let offset = 0; offset <= 90; offset += 30) {
        const query: OrderListQuery = {
          status: 'IN_PROGRESS',
          sort,
          order,
          limit: 30,
          offset,
          today: TODAY,
        };
        expect(repo.list(query)).toStrictEqual({ rows: expectedPage(stored, query), total: 67 });
      }
    },
  );

  it.each(ORDER_STATUSES)('returns only the %s orders and counts only those in total', (status) => {
    const { repo, stored } = repositoryWithTwoHundredOrders();
    const matchingIds = stored.filter((order) => order.status === status).map((order) => order.id);

    const page = repo.list({
      status,
      sort: 'createdAt',
      order: 'asc',
      limit: 100,
      offset: 0,
      today: TODAY,
    });

    expect(page.total).toBe(matchingIds.length);
    expect(page.rows.filter((row) => row.status !== status)).toEqual([]);
    expect(page.rows.map((row) => row.id).toSorted((a, b) => a - b)).toEqual(matchingIds);
  });

  it('returns no rows and the real total for a page past the end', () => {
    const { repo } = repositoryWithTwoHundredOrders();

    expect(
      repo.list({ sort: 'priority', order: 'desc', limit: 20, offset: 200, today: TODAY }),
    ).toStrictEqual({ rows: [], total: 200 });
    expect(
      repo.list({
        status: 'COMPLETED',
        sort: 'dueDate',
        order: 'asc',
        limit: 20,
        offset: 980,
        today: TODAY,
      }),
    ).toStrictEqual({ rows: [], total: 66 });
  });

  it('returns no rows and a total of 0 when there are no orders', () => {
    const repo = new OrderRepository(migratedDatabase());

    expect(
      repo.list({ sort: 'priority', order: 'desc', limit: 20, offset: 0, today: TODAY }),
    ).toStrictEqual({ rows: [], total: 0 });
  });

  it('sorts by the priority on the today it is given, not on the real date', () => {
    const repo = new OrderRepository(migratedDatabase());
    const day: IsoDate = '2001-06-15';
    // On 2001-06-15, 1 unit due that day scores 60 and 1,000,000 units due 60 days later score 40.
    // On any later date both are overdue and score 60 and 100, so a sort that read the clock, or
    // one that ignored the score and fell back to id descending, would put `large` first.
    const small = repo.insert({ ...NEW_ORDER, quantity: 1, dueDate: '2001-06-15' });
    const large = repo.insert({ ...NEW_ORDER, quantity: 1_000_000, dueDate: '2001-08-14' });

    const page = repo.list({ sort: 'priority', order: 'desc', limit: 20, offset: 0, today: day });

    expect(page.rows.map((row) => row.id)).toEqual([small.id, large.id]);
    expect(page.rows.map((row) => priority(row, day))).toEqual([60, 40]);
  });
});

describe('OrderRepository.updateStatusIfCurrent', () => {
  it('moves the matching order to the next status, changing only status and updated_at', () => {
    const repo = new OrderRepository(migratedDatabase());
    const before = repo.insert(NEW_ORDER);
    const other = repo.insert({ ...NEW_ORDER, productName: 'Gearbox output shaft' });

    const after = repo.updateStatusIfCurrent(
      before.id,
      'PENDING',
      'IN_PROGRESS',
      '2026-12-18T10:30:00.000Z',
    );

    expect(after).toStrictEqual({
      ...before,
      status: 'IN_PROGRESS',
      updatedAt: '2026-12-18T10:30:00.000Z',
    });
    expect(repo.findById(before.id)).toStrictEqual(after);
    expect(repo.findById(other.id)).toStrictEqual(other);
  });

  it('returns undefined and changes nothing when the status is no longer the expected one', () => {
    const repo = new OrderRepository(migratedDatabase());
    const order = repo.insert(NEW_ORDER);
    repo.updateStatusIfCurrent(order.id, 'PENDING', 'IN_PROGRESS', '2026-12-18T10:30:00.000Z');

    // A second request that loaded the order while it was still PENDING.
    const stale = repo.updateStatusIfCurrent(
      order.id,
      'PENDING',
      'IN_PROGRESS',
      '2026-12-18T10:31:00.000Z',
    );

    expect(stale).toBeUndefined();
    expect(repo.findById(order.id)).toStrictEqual({
      ...order,
      status: 'IN_PROGRESS',
      updatedAt: '2026-12-18T10:30:00.000Z',
    });
  });

  it('returns undefined for an id that matches no order and changes no row', () => {
    const repo = new OrderRepository(migratedDatabase());
    const order = repo.insert(NEW_ORDER);

    expect(
      repo.updateStatusIfCurrent(
        order.id + 1,
        'PENDING',
        'IN_PROGRESS',
        '2026-12-18T10:30:00.000Z',
      ),
    ).toBeUndefined();
    expect(repo.findById(order.id)).toStrictEqual(order);
  });
});

describe('OrderRepository with text that looks like SQL (16.6)', () => {
  it('stores and returns such a product name as plain text, since it is a bound value', () => {
    const repo = new OrderRepository(migratedDatabase());
    const productName = "Bracket'); DROP TABLE orders; --";

    const row = repo.insert({ ...NEW_ORDER, productName });

    expect(row.productName).toBe(productName);
    expect(repo.findById(row.id)?.productName).toBe(productName);
    expect(repo.count()).toBe(1);
  });

  it('matches a status filter that looks like SQL against no order, since it is a bound value', () => {
    const repo = new OrderRepository(migratedDatabase());
    repo.insert(NEW_ORDER);
    const query = {
      status: "PENDING' OR '1'='1",
      sort: 'priority',
      order: 'desc',
      limit: 20,
      offset: 0,
      today: TODAY,
    };

    // @ts-expect-error -- status takes only the three statuses; this caller ignores the type
    expect(repo.list(query)).toStrictEqual({ rows: [], total: 0 });
    expect(repo.count()).toBe(1);
  });

  it.each([
    { label: 'sort key', sort: 'id; DROP TABLE orders', order: 'desc' },
    { label: 'direction', sort: 'priority', order: 'DESC; DROP TABLE orders' },
  ])('refuses an unknown $label rather than write it into SQL', ({ sort, order }) => {
    const repo = new OrderRepository(migratedDatabase());
    repo.insert(NEW_ORDER);
    const query = { sort, order, limit: 20, offset: 0, today: TODAY };

    // @ts-expect-error -- sort and order take only the listed keys; this caller ignores the types
    expect(() => repo.list(query)).toThrow('No order list query for sort');
    expect(repo.count()).toBe(1);
  });
});
