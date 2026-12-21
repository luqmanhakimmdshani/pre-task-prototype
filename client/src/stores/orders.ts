// The order list on the dashboard: one page of orders with its filter and sort, and the create
// and status-change actions (design Â§10.3, requirements 5.1-5.9, 9.5-9.8, 10.5-10.11). Every
// change waits for the API: a new order reaches the list only through a fetch after the API has
// confirmed it (FR-7), and a changed row shows the order the API returned. Only the answer to the
// newest list request is shown.
import { STATUS_LABELS, nextStatus } from '@sudu/shared';
import type {
  CreateOrderInput,
  FieldError,
  ListOrdersQuery,
  Order,
  OrderStatus,
} from '@sudu/shared';
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { ApiError, changeStatus, createOrder, getOrder, listOrders } from '../api/client.js';
import { formatOrderId } from '../lib/format.js';
import { useToastsStore } from './toasts.js';

/** What the list shows: nothing yet, the loading state, a page of orders, or the error state. */
export type OrdersPhase = 'idle' | 'loading' | 'ready' | 'error';

/**
 * The outcome of create(): the order the API stored (9.6), the API's field errors to show next to
 * their fields (9.7), or one form-level error (9.8).
 */
export type CreateResult =
  | { ok: true; order: Order }
  | { ok: false; fieldErrors: FieldError[] }
  | { ok: false; formError: string };

// 9.8: any failure but a 400 with field errors. A 401 has also ended the session (2.4).
const CREATE_FAILED = 'The order was not created, try again';

export const useOrdersStore = defineStore('orders', () => {
  const toasts = useToastsStore();

  /** The orders on the current page, in the API's order. */
  const orders = ref<Order[]>([]);
  /** Every order that matches the status filter, on all pages (4.2). */
  const total = ref(0);
  const page = ref(1);
  const limit = ref(20);
  /** The status filter; '' shows every status (4.6). */
  const status = ref<OrderStatus | ''>('');
  const sort = ref<ListOrdersQuery['sort']>('priority');
  const order = ref<ListOrdersQuery['order']>('desc');
  const phase = ref<OrdersPhase>('idle');
  /** The ids of the orders whose status change is waiting for the API (10.6). */
  const updatingIds = ref(new Set<number>());
  /** The HTTP status of the last failed list request, or null; a 500 has its own message (14.12). */
  const lastErrorStatus = ref<number | null>(null);

  // The number of the newest list request. An answer to an older one changes nothing (5.9).
  // reset() moves it on as well, so a page asked for before a sign-out is never shown.
  let latestList = 0;
  // True from a create's request until its result is returned, the refetch included (9.5).
  let creating = false;

  /**
   * Fetches the current page with the current filter and sort. It never throws: a failure shows
   * as phase `error`.
   */
  async function load(): Promise<void> {
    latestList += 1;
    const request = latestList;
    phase.value = 'loading';
    lastErrorStatus.value = null;
    try {
      let answer = await listOrders(listQuery(page.value));
      if (request !== latestList) return;
      // 5.8: a page past the end, such as after the last order on it left the filter. Asked
      // once for the last page that has orders; never more, so an emptied list cannot loop.
      if (answer.data.length === 0 && answer.total > 0) {
        answer = await listOrders(listQuery(Math.ceil(answer.total / limit.value)));
        if (request !== latestList) return;
      }
      orders.value = answer.data;
      total.value = answer.total;
      page.value = answer.page;
      phase.value = 'ready';
    } catch (error) {
      if (request !== latestList) return;
      phase.value = 'error';
      lastErrorStatus.value = error instanceof ApiError ? (error.status ?? null) : null;
    }
  }

  // The list query for page `p` with the current filter and sort. An empty status filter is left
  // out, which asks for every status.
  function listQuery(p: number): ListOrdersQuery {
    return {
      status: status.value === '' ? undefined : status.value,
      sort: sort.value,
      order: order.value,
      page: p,
      limit: limit.value,
    };
  }

  /** Shows page 1 of the orders with status `next`; '' shows every status (5.2). */
  function setStatus(next: OrderStatus | ''): Promise<void> {
    status.value = next;
    page.value = 1;
    return load();
  }

  /** Shows page 1 sorted by `field` in `direction` (5.3). */
  function setSort(
    field: ListOrdersQuery['sort'],
    direction: ListOrdersQuery['order'],
  ): Promise<void> {
    sort.value = field;
    order.value = direction;
    page.value = 1;
    return load();
  }

  /** Shows page `n` with the current filter and sort (5.4). */
  function goToPage(n: number): Promise<void> {
    page.value = n;
    return load();
  }

  /** Fetches the current page again with the current filter and sort (5.7). */
  function refresh(): Promise<void> {
    return load();
  }

  /**
   * Sends a new order (9.1). While another create is waiting this returns undefined and sends
   * nothing (9.5). After the API's 201 it fetches the current page again, so the order shows in
   * its ranked place when that place is on this page (9.6); it never adds the order itself.
   */
  async function create(input: CreateOrderInput): Promise<CreateResult | undefined> {
    if (creating) return undefined;
    creating = true;
    try {
      const created = await createOrder(input);
      await load();
      return { ok: true, order: created };
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VALIDATION_ERROR' && error.details) {
        return { ok: false, fieldErrors: error.details };
      }
      return { ok: false, formError: CREATE_FAILED };
    } finally {
      creating = false;
    }
  }

  /**
   * Moves `row` one step forward, guarded by the status the row shows (10.5), and puts the order
   * the API returns in its place (10.7). Ignored while the row's change waits (10.6), and for a
   * COMPLETED order, which has no next step.
   */
  async function advance(row: Order): Promise<void> {
    const next = nextStatus(row.status);
    if (next === null || updatingIds.value.has(row.id)) return;
    updatingIds.value.add(row.id);
    const shownId = formatOrderId(row.id);
    try {
      const changed = await changeStatus(row.id, { status: next, expectedStatus: row.status });
      replaceRow(changed);
      toasts.push('success', `${shownId} is now ${STATUS_LABELS[changed.status]}`);
    } catch (error) {
      const failure = error instanceof ApiError ? error : undefined;
      // The api client has already ended the session, and the login view says so (2.4).
      if (failure?.status === 401) return;
      if (failure?.code === 'STALE_STATUS') {
        toasts.push('error', `${shownId} had already changed, showing its current status`);
        await reloadOrder(row.id);
      } else if (failure?.code === 'INVALID_TRANSITION') {
        toasts.push('error', `${shownId} cannot move back, orders only move forward`);
        await reloadOrder(row.id);
      } else if (failure?.status === 404) {
        toasts.push('error', `${shownId} no longer exists, the list has been refreshed`);
        await refresh();
      } else {
        // 10.11: the row keeps its status and its button, so the Manager can try again.
        toasts.push('error', `${shownId} was not changed, try again`);
      }
    } finally {
      updatingIds.value.delete(row.id);
    }
  }

  /** Fetches one order again and shows it in its row, when that row is on this page (10.9). */
  async function reloadOrder(id: number): Promise<void> {
    try {
      replaceRow(await getOrder(id));
    } catch {
      // The row keeps what it showed. The toast before this call has said it is out of date.
    }
  }

  // Puts `fresh` in the place of the row with its id. Nothing changes when that order is not on
  // this page.
  function replaceRow(fresh: Order): void {
    const index = orders.value.findIndex((row) => row.id === fresh.id);
    if (index !== -1) orders.value[index] = fresh;
  }

  /**
   * Back to the state before the first load, on sign-out and when the session ends (2.4, 2.5).
   * A list answer still on its way is dropped.
   */
  function reset(): void {
    latestList += 1;
    orders.value = [];
    total.value = 0;
    page.value = 1;
    limit.value = 20;
    status.value = '';
    sort.value = 'priority';
    order.value = 'desc';
    phase.value = 'idle';
    updatingIds.value.clear();
    lastErrorStatus.value = null;
  }

  return {
    orders,
    total,
    page,
    limit,
    status,
    sort,
    order,
    phase,
    updatingIds,
    lastErrorStatus,
    load,
    setStatus,
    setSort,
    goToPage,
    refresh,
    create,
    advance,
    reloadOrder,
    reset,
  };
});
