// The order rules (design §4.2, §6.1; requirements 4.1-4.14, 9.1, 11.1-11.8, 12.1, 12.6, 12.7).
// Stored rows become API Orders here, with the priority computed by the shared priority() on the
// request's date. The service never reads the clock: each route passes the one snapshot it took
// (design §4.1).
import { isForwardStep, priority } from '@sudu/shared';
import type {
  CreateOrderInput,
  ListOrdersQuery,
  Order,
  OrderListResponse,
  StatusChange,
} from '@sudu/shared';
import type { Clock } from '../clock.js';
import type { OrderRepository, StoredOrder } from '../db/order-repository.js';
import { invalidTransition, orderNotFound, staleStatus } from '../http/errors.js';

/** The request time a route read once from the clock, for every rule of that request. */
export type RequestTime = ReturnType<Clock['snapshot']>;

// The API's Order: exactly the eight 4.1 fields, named one by one so nothing else can travel with
// them, and the priority of `today` (12.1, 12.7). The score is never stored (12.6).
function toOrder(row: StoredOrder, today: RequestTime['today']): Order {
  return {
    id: row.id,
    productName: row.productName,
    quantity: row.quantity,
    status: row.status,
    dueDate: row.dueDate,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    priority: priority(row, today),
  };
}

export class OrderService {
  private readonly orders: OrderRepository;

  constructor(orders: OrderRepository) {
    this.orders = orders;
  }

  /**
   * One page of the orders that match `query`, and how many match in all (4.2). The repository
   * filters, sorts and pages in SQL (20.1); the priority sort uses the same date as the scores.
   */
  list(query: ListOrdersQuery, at: RequestTime): OrderListResponse {
    const { page, limit } = query;
    const { rows, total } = this.orders.list({
      status: query.status,
      sort: query.sort,
      order: query.order,
      limit,
      // page has at most 9 digits and limit is at most 100, so the offset is a safe integer.
      offset: (page - 1) * limit,
      today: at.today,
    });
    return { data: rows.map((row) => toOrder(row, at.today)), page, limit, total };
  }

  /** The order with `id` (4.12), or a thrown `404 ORDER_NOT_FOUND` when there is none (4.14). */
  get(id: number, at: RequestTime): Order {
    const row = this.orders.findById(id);
    if (row === undefined) throw orderNotFound(id);
    return toOrder(row, at.today);
  }

  /**
   * Stores a new `PENDING` order from a body that createOrderSchema already accepted, with the name
   * trimmed, and returns it (9.1). Both timestamps are the request time; no priority is written
   * (12.6), so the returned score is the one computed for `at.today`.
   */
  create(input: CreateOrderInput, at: RequestTime): Order {
    const row = this.orders.insert({
      productName: input.productName,
      quantity: input.quantity,
      dueDate: input.dueDate,
      status: 'PENDING',
      createdAt: at.nowIso,
      updatedAt: at.nowIso,
    });
    return toOrder(row, at.today);
  }

  /**
   * Moves the order with `id` one step forward and returns it with its new priority (11.1). The
   * checks run in the 11.8 order, after the route's 400s: 404, then INVALID_TRANSITION, then
   * STALE_STATUS (design §4.2, §8). Only `status` and `updatedAt` change (11.3); no priority is
   * written (12.6).
   */
  changeStatus(id: number, change: StatusChange, at: RequestTime): Order {
    // 1. 404 ORDER_NOT_FOUND (11.5).
    if (this.orders.findById(id) === undefined) throw orderNotFound(id);

    // 2. 409 INVALID_TRANSITION (11.6). The request's own expectedStatus to status, not the stored
    // status: a pure check, so a skipped, backward or same-status step never reaches a write.
    if (!isForwardStep(change.expectedStatus, change.status)) throw invalidTransition();

    // 3. 409 STALE_STATUS (11.2, 11.7). The guarded UPDATE checks and writes in one statement, so
    // of two requests with the same expectedStatus only the first matches the row.
    const row = this.orders.updateStatusIfCurrent(
      id,
      change.expectedStatus,
      change.status,
      at.nowIso,
    );
    if (row === undefined) throw staleStatus();

    // 4. The updated order, scored for the request's day (12.1).
    return toOrder(row, at.today);
  }
}
