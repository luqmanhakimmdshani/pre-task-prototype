// Order storage (design §6.4, §9; requirements 4.2, 4.5-4.11, 11.2, 11.3, 12.6, 12.8, 16.6,
// 20.1, 20.3). Code in server/src/db/ is the only server code that holds SQL. Every value reaches
// SQLite as a bound parameter; the only SQL text chosen per call comes from the constant maps
// below, and every statement is prepared once, in the constructor.
import type { IsoDate, ListOrdersQuery, Order, OrderStatus } from '@sudu/shared';
import type Database from 'better-sqlite3';

/** An order as stored: the API's Order without `priority`, which is computed on read (12.6). */
export type StoredOrder = Omit<Order, 'priority'>;

/** The fields of an order to insert. SQLite assigns the id. */
export interface NewOrder {
  productName: string;
  quantity: number;
  dueDate: IsoDate;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
}

/** One page of the order list. Filtering, sorting and paging all happen in SQL (20.1). */
export interface OrderListQuery {
  /** Only orders with this status; every status when undefined (4.5, 4.6). */
  status?: OrderStatus;
  sort: ListOrdersQuery['sort'];
  order: ListOrdersQuery['order'];
  limit: number;
  offset: number;
  /** The request's UTC date, bound as `@today` for the priority sort (12.8). */
  today: IsoDate;
}

/** The orders on one page, and the count of every order that matches the filter (4.2). */
export interface OrderListPage {
  rows: StoredOrder[];
  total: number;
}

/**
 * The SQL mirror of `priority()` in @sudu/shared (design §9), used only in ORDER BY (12.8). It
 * performs the same double operations in the same order, and order-repository.test.ts checks it
 * against `priority()` over a grid of about 380,000 orders. Change the two together.
 */
export const PRIORITY_SQL = `CASE WHEN status = 'COMPLETED' THEN 0 ELSE CAST(
  100.0 * (
      0.6 * min(1.0, max(0.0, 1.0 - (julianday(due_date) - julianday(@today)) / 30.0))
    + 0.4 * min(1.0, max(0.0, log10(quantity) / 4.0))
  ) + 0.5 AS INTEGER) END`;

// The SQL for each sort key and direction of the validated list query. The constructor builds the
// 12 list statements from these, so no text of a request ever becomes SQL (16.6).
const SORT_SQL: Record<ListOrdersQuery['sort'], string> = {
  priority: PRIORITY_SQL,
  dueDate: 'due_date',
  createdAt: 'created_at',
};
const DIRECTION_SQL: Record<ListOrdersQuery['order'], string> = { asc: 'ASC', desc: 'DESC' };

// Every column of an order under its StoredOrder name, for SELECT and RETURNING.
const COLUMNS = `id, product_name AS productName, quantity, status, due_date AS dueDate,
  created_at AS createdAt, updated_at AS updatedAt`;

// The named parameters of a list statement. A statement gets only the ones it uses: today only
// for the priority sort, status only when it filters.
interface ListParams {
  limit: number;
  offset: number;
  today?: IsoDate;
  status?: OrderStatus;
}

interface StatusChangeParams {
  id: number;
  expected: OrderStatus;
  next: OrderStatus;
  updatedAt: string;
}

// The cache key of a list statement: sort key, direction, and whether it filters by status.
function listKey(sort: string, order: string, filtered: boolean): string {
  return `${sort}/${order}/${filtered ? 'status' : 'all'}`;
}

// The six named parameters of the INSERT and nothing else, whatever else the caller's object holds.
function insertParams(o: NewOrder): NewOrder {
  return {
    productName: o.productName,
    quantity: o.quantity,
    dueDate: o.dueDate,
    status: o.status,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}

export class OrderRepository {
  private readonly listStatements = new Map<string, Database.Statement<ListParams, StoredOrder>>();
  private readonly countAll: Database.Statement<[], number>;
  private readonly countByStatus: Database.Statement<{ status: OrderStatus }, number>;
  private readonly selectById: Database.Statement<{ id: number }, StoredOrder>;
  private readonly insertRow: Database.Statement<NewOrder, StoredOrder>;
  private readonly insertAll: Database.Transaction<(orders: readonly NewOrder[]) => void>;
  private readonly changeStatus: Database.Statement<StatusChangeParams, StoredOrder>;

  /** Prepares every statement once. `db` must already hold the migrated `orders` table. */
  constructor(db: Database.Database) {
    for (const [sort, sortSql] of Object.entries(SORT_SQL)) {
      for (const [order, direction] of Object.entries(DIRECTION_SQL)) {
        for (const filtered of [false, true]) {
          const where = filtered ? 'WHERE status = @status' : '';
          // The id tie-break in the same direction gives a total order, so pages never overlap
          // or skip a row (4.10).
          const sql = `SELECT ${COLUMNS} FROM orders ${where}
            ORDER BY ${sortSql} ${direction}, id ${direction} LIMIT @limit OFFSET @offset`;
          this.listStatements.set(
            listKey(sort, order, filtered),
            db.prepare<ListParams, StoredOrder>(sql),
          );
        }
      }
    }
    this.countAll = db.prepare<[], number>('SELECT COUNT(*) FROM orders').pluck();
    this.countByStatus = db
      .prepare<{ status: OrderStatus }, number>(
        'SELECT COUNT(*) FROM orders WHERE status = @status',
      )
      .pluck();
    this.selectById = db.prepare<{ id: number }, StoredOrder>(
      `SELECT ${COLUMNS} FROM orders WHERE id = @id`,
    );
    // No priority column exists and none is written (12.6).
    this.insertRow = db.prepare<NewOrder, StoredOrder>(
      `INSERT INTO orders (product_name, quantity, status, due_date, created_at, updated_at)
       VALUES (@productName, @quantity, @status, @dueDate, @createdAt, @updatedAt)
       RETURNING ${COLUMNS}`,
    );
    this.insertAll = db.transaction((orders: readonly NewOrder[]) => {
      for (const o of orders) this.insertRow.run(insertParams(o));
    });
    // The status check and the write are one statement, so of two requests that expect the same
    // status only the first matches a row (11.2). Only status and updated_at change (11.3).
    this.changeStatus = db.prepare<StatusChangeParams, StoredOrder>(
      `UPDATE orders SET status = @next, updated_at = @updatedAt
       WHERE id = @id AND status = @expected
       RETURNING ${COLUMNS}`,
    );
  }

  /** The orders on the page `q` asks for, and the count of all orders that match its filter. */
  list(q: OrderListQuery): OrderListPage {
    const statement = this.listStatements.get(listKey(q.sort, q.order, q.status !== undefined));
    if (statement === undefined) {
      // Validated input never gets here. A caller that bypasses the types gets an error, and its
      // text never reaches SQL.
      throw new Error(
        `No order list query for sort ${JSON.stringify(q.sort)} and order ${JSON.stringify(q.order)}`,
      );
    }
    const params: ListParams = { limit: q.limit, offset: q.offset };
    if (q.sort === 'priority') params.today = q.today;
    if (q.status !== undefined) params.status = q.status;
    const rows = statement.all(params);
    const total =
      q.status === undefined ? this.countAll.get() : this.countByStatus.get({ status: q.status });
    // COUNT(*) always returns one row; the fallback only satisfies the type.
    return { rows, total: total ?? 0 };
  }

  /** The order with this id, or undefined when there is none. */
  findById(id: number): StoredOrder | undefined {
    return this.selectById.get({ id });
  }

  /** Inserts one order and returns it as stored, read back with RETURNING. */
  insert(o: NewOrder): StoredOrder {
    const row = this.insertRow.get(insertParams(o));
    // INSERT … RETURNING gives one row or throws, for example on a failed CHECK.
    if (row === undefined) throw new Error('INSERT INTO orders returned no row');
    return row;
  }

  /** Inserts the orders in their array order in one transaction: all of them or none. */
  insertMany(orders: readonly NewOrder[]): void {
    this.insertAll(orders);
  }

  /**
   * Sets the status to `next` and `updated_at` to `updatedAt` only when the order's status is still
   * `expected`. Returns the updated order, or undefined when no row matched: an unknown id or a
   * stale status.
   */
  updateStatusIfCurrent(
    id: number,
    expected: OrderStatus,
    next: OrderStatus,
    updatedAt: string,
  ): StoredOrder | undefined {
    return this.changeStatus.get({ id, expected, next, updatedAt });
  }

  /** The number of stored orders. */
  count(): number {
    // COUNT(*) always returns one row; the fallback only satisfies the type.
    return this.countAll.get() ?? 0;
  }
}
