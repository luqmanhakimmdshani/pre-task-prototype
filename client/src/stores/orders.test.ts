import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { CreateOrderInput, Order, OrderListResponse } from '@sudu/shared';
import { configureApi } from '../api/client.js';
import { useOrdersStore } from './orders.js';
import { useToastsStore } from './toasts.js';

type FetchMock = Mock<typeof fetch>;

// Orders as the API returns them (4.1), with the priorities it computes on 2026-12-18. Sorted by
// priority, highest first, they come in this order.
const IN_PROGRESS_ORDER: Order = {
  id: 7,
  productName: 'Gearbox output shaft',
  quantity: 300,
  status: 'IN_PROGRESS',
  dueDate: '2026-12-21',
  createdAt: '2026-12-15T08:00:00.000Z',
  updatedAt: '2026-12-16T13:20:00.000Z',
  priority: 79,
};
const PENDING_ORDER: Order = {
  id: 42,
  productName: 'Hydraulic pump housing',
  quantity: 1_200,
  status: 'PENDING',
  dueDate: '2026-12-28',
  createdAt: '2026-12-18T09:00:00.000Z',
  updatedAt: '2026-12-18T09:00:00.000Z',
  priority: 71,
};
const COMPLETED_ORDER: Order = {
  id: 3,
  productName: 'Stainless flange DN50',
  quantity: 50,
  status: 'COMPLETED',
  dueDate: '2026-12-10',
  createdAt: '2026-12-01T07:30:00.000Z',
  updatedAt: '2026-12-09T15:45:00.000Z',
  priority: 0,
};

// Page 1 of every status, highest priority first, 20 a page (5.1).
const FIRST_PAGE: OrderListResponse = {
  data: [IN_PROGRESS_ORDER, PENDING_ORDER, COMPLETED_ORDER],
  page: 1,
  limit: 20,
  total: 3,
};

// What the create form sends, and the order the API stores from it (9.1).
const NEW_ORDER: CreateOrderInput = {
  productName: 'Conveyor roller 50 mm',
  quantity: 1_200,
  dueDate: '2026-12-18',
};
const CREATED_ORDER: Order = {
  id: 51,
  productName: 'Conveyor roller 50 mm',
  quantity: 1_200,
  status: 'PENDING',
  dueDate: '2026-12-18',
  createdAt: '2026-12-18T11:00:00.000Z',
  updatedAt: '2026-12-18T11:00:00.000Z',
  priority: 91,
};

// What the fake API does with one request, `afterMs` of fake time after it is sent (0: at once):
// answer with a status and a JSON body, or fail the way fetch fails when the server cannot be
// reached.
type Answer =
  { status: number; body: unknown; afterMs?: number } | { fail: unknown; afterMs?: number };

// Error answers as the API sends them (design Â§8).
const UNAUTHORIZED: Answer = {
  status: 401,
  body: { error: { code: 'UNAUTHORIZED', message: 'Sign in to continue' } },
};
const ORDER_NOT_FOUND: Answer = {
  status: 404,
  body: { error: { code: 'ORDER_NOT_FOUND', message: 'No order with id 42' } },
};
const STALE_STATUS: Answer = {
  status: 409,
  body: {
    error: {
      code: 'STALE_STATUS',
      message: 'The order changed since it was loaded, reload it and try again',
    },
  },
};
const INVALID_TRANSITION: Answer = {
  status: 409,
  body: {
    error: {
      code: 'INVALID_TRANSITION',
      message: 'Orders only move forward: PENDING to IN_PROGRESS to COMPLETED',
    },
  },
};
const INTERNAL_ERROR: Answer = {
  status: 500,
  body: {
    error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on the server, try again' },
  },
};
const NETWORK_FAILURE: Answer = { fail: new TypeError('Failed to fetch') };

// Replaces fetch with a fake that settles the n-th request with the n-th answer. A request with no
// answer left fails like an unreachable server, and requestsSent() still lists it.
function stubFetch(...answers: Answer[]): FetchMock {
  const fake = vi.fn<typeof fetch>(() =>
    Promise.reject(new TypeError('The test has no answer for this request')),
  );
  for (const answer of answers) {
    fake.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve, reject) => {
          const settle = () => {
            if ('fail' in answer) reject(answer.fail);
            else resolve(jsonResponse(answer.status, answer.body));
          };
          if (answer.afterMs) setTimeout(settle, answer.afterMs);
          else settle();
        }),
    );
  }
  vi.stubGlobal('fetch', fake);
  return fake;
}

// A response as the API sends it: `body` as JSON, with `status`.
function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// The requests the store sent through `fake`, as `METHOD url`, in the order it sent them.
function requestsSent(fake: FetchMock): string[] {
  return fake.mock.calls.map(([input, init]) => `${init?.method ?? 'GET'} ${String(input)}`);
}

// The JSON body of request `n` (from 0).
function bodySent(fake: FetchMock, n: number): unknown {
  const body = fake.mock.calls[n]?.[1]?.body;
  return typeof body === 'string' ? (JSON.parse(body) as unknown) : undefined;
}

// The toasts on screen, without their ids.
function toastsShown() {
  return useToastsStore().toasts.map(({ kind, text }) => ({ kind, text }));
}

// Each test gets a fresh Pinia, so the orders and toasts stores start empty, and a fake clock, so
// a test can hold an answer back and choose which of two requests is answered first.
beforeEach(() => {
  setActivePinia(createPinia());
  vi.useFakeTimers();
  // The api client keeps its options between calls. Same origin, as the URLs below are written.
  configureApi({ baseUrl: '' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the initial state', () => {
  it('is page 1 of every status, highest priority first, 20 a page, with nothing loaded (5.1)', () => {
    const store = useOrdersStore();

    expect(store.$state).toStrictEqual({
      orders: [],
      total: 0,
      page: 1,
      limit: 20,
      status: '',
      sort: 'priority',
      order: 'desc',
      phase: 'idle',
      updatingIds: new Set(),
      lastErrorStatus: null,
    });
  });
});

describe('load', () => {
  it('asks for page 1 of every status, highest priority first, 20 a page (5.1)', async () => {
    const fake = stubFetch({ status: 200, body: FIRST_PAGE });
    const store = useOrdersStore();

    await store.load();

    expect(requestsSent(fake)).toStrictEqual([
      'GET /api/orders?sort=priority&order=desc&page=1&limit=20',
    ]);
  });

  it('is loading while the page is on its way, then shows its orders and total', async () => {
    stubFetch({ status: 200, body: FIRST_PAGE, afterMs: 100 });
    const store = useOrdersStore();

    const loading = store.load();
    expect(store.phase).toBe('loading');

    await vi.advanceTimersByTimeAsync(100);
    await loading;
    expect(store.phase).toBe('ready');
    expect(store.orders).toStrictEqual([IN_PROGRESS_ORDER, PENDING_ORDER, COMPLETED_ORDER]);
    expect(store.total).toBe(3);
    expect(store.page).toBe(1);
  });

  it.each<[string, Answer]>([
    ['a 500', INTERNAL_ERROR],
    ['a network failure', NETWORK_FAILURE],
  ])('is in error after %s (7.7)', async (_what, answer) => {
    stubFetch(answer);
    const store = useOrdersStore();

    await store.load();

    expect(store.phase).toBe('error');
  });

  it('keeps the HTTP status of a failed load, so the view can name a 500 (14.12)', async () => {
    stubFetch(INTERNAL_ERROR);
    const store = useOrdersStore();

    await store.load();

    expect(store.lastErrorStatus).toBe(500);
  });

  it('keeps no status when a load fails without an HTTP answer', async () => {
    stubFetch(NETWORK_FAILURE);
    const store = useOrdersStore();

    await store.load();

    expect(store.lastErrorStatus).toBeNull();
  });

  it('clears the status of the last failure when the next load starts', async () => {
    stubFetch(INTERNAL_ERROR, { status: 200, body: FIRST_PAGE, afterMs: 100 });
    const store = useOrdersStore();
    await store.load();

    const loading = store.load();

    expect(store.lastErrorStatus).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    await loading;
    expect(store.lastErrorStatus).toBeNull();
  });

  it('asks once for the last page that has orders when its page comes back empty while total is above 0 (5.8)', async () => {
    const fake = stubFetch(
      { status: 200, body: { data: [], page: 4, limit: 20, total: 41 } },
      { status: 200, body: { data: [PENDING_ORDER], page: 3, limit: 20, total: 41 } },
    );
    const store = useOrdersStore();
    store.$patch({ page: 4 });

    await store.load();

    expect(requestsSent(fake)).toStrictEqual([
      'GET /api/orders?sort=priority&order=desc&page=4&limit=20',
      'GET /api/orders?sort=priority&order=desc&page=3&limit=20',
    ]);
    expect(store.page).toBe(3);
    expect(store.orders).toStrictEqual([PENDING_ORDER]);
    expect(store.total).toBe(41);
    expect(store.phase).toBe('ready');
  });

  it('asks for the last page only once, even when that page comes back empty too (5.8)', async () => {
    // Between the two requests, orders left the filter: 41 matched, then 21.
    const fake = stubFetch(
      { status: 200, body: { data: [], page: 4, limit: 20, total: 41 } },
      { status: 200, body: { data: [], page: 3, limit: 20, total: 21 } },
    );
    const store = useOrdersStore();
    store.$patch({ page: 4 });

    await store.load();

    expect(fake).toHaveBeenCalledTimes(2);
    expect(store.page).toBe(3);
    expect(store.orders).toStrictEqual([]);
    expect(store.total).toBe(21);
    expect(store.phase).toBe('ready');
  });

  it('shows an empty list without asking again when no order matches (7.5)', async () => {
    const fake = stubFetch({ status: 200, body: { data: [], page: 1, limit: 20, total: 0 } });
    const store = useOrdersStore();

    await store.load();

    expect(fake).toHaveBeenCalledTimes(1);
    expect(store.orders).toStrictEqual([]);
    expect(store.total).toBe(0);
    expect(store.phase).toBe('ready');
  });
});

describe('list answers that arrive out of order (5.9)', () => {
  it('keep the newest answer when an older one arrives after it', async () => {
    stubFetch(
      { status: 200, body: FIRST_PAGE, afterMs: 200 },
      { status: 200, body: { data: [PENDING_ORDER], page: 1, limit: 20, total: 1 }, afterMs: 100 },
    );
    const store = useOrdersStore();
    const older = store.load();
    const newer = store.setStatus('PENDING');

    await vi.advanceTimersByTimeAsync(100);
    await newer;
    await vi.advanceTimersByTimeAsync(100);
    await older;

    expect(store.orders).toStrictEqual([PENDING_ORDER]);
    expect(store.total).toBe(1);
    expect(store.phase).toBe('ready');
  });

  it('drop an older answer that arrives first and stay loading until the newest one arrives', async () => {
    stubFetch(
      { status: 200, body: FIRST_PAGE, afterMs: 100 },
      { status: 200, body: { data: [PENDING_ORDER], page: 1, limit: 20, total: 1 }, afterMs: 200 },
    );
    const store = useOrdersStore();
    const older = store.load();
    const newer = store.setStatus('PENDING');

    await vi.advanceTimersByTimeAsync(100);
    await older;
    expect(store.phase).toBe('loading');
    expect(store.orders).toStrictEqual([]);

    await vi.advanceTimersByTimeAsync(100);
    await newer;
    expect(store.phase).toBe('ready');
    expect(store.orders).toStrictEqual([PENDING_ORDER]);
  });

  it('drop the failure of an older request that ends after the newest answer is shown', async () => {
    stubFetch(
      { ...INTERNAL_ERROR, afterMs: 200 },
      { status: 200, body: { data: [PENDING_ORDER], page: 1, limit: 20, total: 1 }, afterMs: 100 },
    );
    const store = useOrdersStore();
    const older = store.load();
    const newer = store.setStatus('PENDING');

    await vi.advanceTimersByTimeAsync(100);
    await newer;
    await vi.advanceTimersByTimeAsync(100);
    await older;

    expect(store.phase).toBe('ready');
    expect(store.orders).toStrictEqual([PENDING_ORDER]);
  });

  it('drop the last-page answer of an older request once a newer one has been sent (5.8)', async () => {
    const fake = stubFetch(
      // The older request: page 4 comes back empty, then its last page arrives last of all.
      { status: 200, body: { data: [], page: 4, limit: 20, total: 41 }, afterMs: 10 },
      {
        status: 200,
        body: { data: [IN_PROGRESS_ORDER], page: 3, limit: 20, total: 41 },
        afterMs: 200,
      },
      // The newer request.
      { status: 200, body: { data: [PENDING_ORDER], page: 1, limit: 20, total: 1 }, afterMs: 100 },
    );
    const store = useOrdersStore();
    store.$patch({ page: 4 });
    const older = store.load();
    await vi.advanceTimersByTimeAsync(10);
    // The older request has asked for its last page before the newer one is sent.
    expect(fake).toHaveBeenCalledTimes(2);
    const newer = store.setStatus('PENDING');

    await vi.advanceTimersByTimeAsync(100);
    await newer;
    await vi.advanceTimersByTimeAsync(100);
    await older;

    expect(store.orders).toStrictEqual([PENDING_ORDER]);
    expect(store.page).toBe(1);
    expect(store.total).toBe(1);
  });
});

describe('setStatus', () => {
  it('shows page 1 of the orders with that status (5.2)', async () => {
    const fake = stubFetch({
      status: 200,
      body: { data: [IN_PROGRESS_ORDER], page: 1, limit: 20, total: 1 },
    });
    const store = useOrdersStore();
    store.$patch({ page: 3 });

    await store.setStatus('IN_PROGRESS');

    expect(requestsSent(fake)).toStrictEqual([
      'GET /api/orders?status=IN_PROGRESS&sort=priority&order=desc&page=1&limit=20',
    ]);
    expect(store.status).toBe('IN_PROGRESS');
    expect(store.page).toBe(1);
    expect(store.orders).toStrictEqual([IN_PROGRESS_ORDER]);
  });

  it('with an empty status shows page 1 of every status again (5.2)', async () => {
    const fake = stubFetch({ status: 200, body: FIRST_PAGE });
    const store = useOrdersStore();
    store.$patch({ status: 'PENDING', page: 2 });

    await store.setStatus('');

    expect(requestsSent(fake)).toStrictEqual([
      'GET /api/orders?sort=priority&order=desc&page=1&limit=20',
    ]);
    expect(store.status).toBe('');
    expect(store.page).toBe(1);
  });
});

describe('setSort', () => {
  it('shows page 1 sorted by that field in that direction, keeping the status filter (5.3)', async () => {
    const fake = stubFetch({
      status: 200,
      body: { data: [PENDING_ORDER], page: 1, limit: 20, total: 1 },
    });
    const store = useOrdersStore();
    store.$patch({ status: 'PENDING', page: 3 });

    await store.setSort('dueDate', 'asc');

    expect(requestsSent(fake)).toStrictEqual([
      'GET /api/orders?status=PENDING&sort=dueDate&order=asc&page=1&limit=20',
    ]);
    expect(store.sort).toBe('dueDate');
    expect(store.order).toBe('asc');
    expect(store.page).toBe(1);
  });
});

describe('goToPage', () => {
  it('shows that page with the current filter and sort (5.4)', async () => {
    const fake = stubFetch({
      status: 200,
      body: { data: [COMPLETED_ORDER], page: 2, limit: 20, total: 21 },
    });
    const store = useOrdersStore();
    store.$patch({ status: 'COMPLETED', sort: 'createdAt', order: 'asc' });

    await store.goToPage(2);

    expect(requestsSent(fake)).toStrictEqual([
      'GET /api/orders?status=COMPLETED&sort=createdAt&order=asc&page=2&limit=20',
    ]);
    expect(store.page).toBe(2);
    expect(store.orders).toStrictEqual([COMPLETED_ORDER]);
  });
});

describe('refresh', () => {
  it('asks for the current page again with the current filter and sort (5.7)', async () => {
    const fake = stubFetch({
      status: 200,
      body: { data: [PENDING_ORDER], page: 2, limit: 20, total: 21 },
    });
    const store = useOrdersStore();
    store.$patch({ page: 2, status: 'PENDING', sort: 'dueDate', order: 'desc' });

    await store.refresh();

    expect(requestsSent(fake)).toStrictEqual([
      'GET /api/orders?status=PENDING&sort=dueDate&order=desc&page=2&limit=20',
    ]);
    expect(store.page).toBe(2);
    expect(store.orders).toStrictEqual([PENDING_ORDER]);
  });
});

describe('reset', () => {
  it('puts every state field back to its initial value', () => {
    const store = useOrdersStore();
    store.$patch({
      orders: [PENDING_ORDER],
      total: 41,
      page: 3,
      limit: 50,
      status: 'PENDING',
      sort: 'dueDate',
      order: 'asc',
      phase: 'error',
      lastErrorStatus: 500,
    });
    store.updatingIds.add(42);

    store.reset();

    expect(store.$state).toStrictEqual({
      orders: [],
      total: 0,
      page: 1,
      limit: 20,
      status: '',
      sort: 'priority',
      order: 'desc',
      phase: 'idle',
      updatingIds: new Set(),
      lastErrorStatus: null,
    });
  });

  it('drops a list answer that was on its way, as on sign-out (2.5)', async () => {
    stubFetch({ status: 200, body: FIRST_PAGE, afterMs: 100 });
    const store = useOrdersStore();
    const loading = store.load();

    store.reset();
    await vi.advanceTimersByTimeAsync(100);
    await loading;

    expect(store.orders).toStrictEqual([]);
    expect(store.total).toBe(0);
    expect(store.phase).toBe('idle');
  });

  it('drops the 401 of a list request when that 401 ends the session (2.4)', async () => {
    stubFetch(UNAUTHORIZED);
    const store = useOrdersStore();
    // What main.ts wires up: on a 401 the session store expires, and expiry resets this store.
    configureApi({ baseUrl: '', onUnauthorized: () => store.reset() });
    store.$patch({ status: 'PENDING', page: 2 });

    await store.load();

    expect(store.phase).toBe('idle');
    expect(store.status).toBe('');
    expect(store.page).toBe(1);
  });
});

describe('create', () => {
  it('posts the order, fetches the current page again and returns the created order (9.6)', async () => {
    const fake = stubFetch(
      { status: 201, body: CREATED_ORDER },
      { status: 200, body: { data: [PENDING_ORDER, CREATED_ORDER], page: 1, limit: 20, total: 2 } },
    );
    const store = useOrdersStore();
    store.$patch({ status: 'PENDING', sort: 'dueDate', order: 'desc' });

    const result = await store.create(NEW_ORDER);

    expect(result).toStrictEqual({ ok: true, order: CREATED_ORDER });
    expect(requestsSent(fake)).toStrictEqual([
      'POST /api/orders',
      'GET /api/orders?status=PENDING&sort=dueDate&order=desc&page=1&limit=20',
    ]);
    expect(bodySent(fake, 0)).toStrictEqual(NEW_ORDER);
    expect(store.orders).toStrictEqual([PENDING_ORDER, CREATED_ORDER]);
  });

  it('never adds the order to the list itself, while it waits or after the API confirms it (FR-7, 9.5)', async () => {
    // The new order ranks on page 1, so page 2 does not show it: one order moves down onto it.
    stubFetch(
      { status: 201, body: CREATED_ORDER, afterMs: 100 },
      {
        status: 200,
        body: {
          data: [IN_PROGRESS_ORDER, PENDING_ORDER, COMPLETED_ORDER],
          page: 2,
          limit: 20,
          total: 23,
        },
      },
    );
    const store = useOrdersStore();
    store.$patch({ orders: [PENDING_ORDER, COMPLETED_ORDER], total: 22, page: 2, phase: 'ready' });

    const creating = store.create(NEW_ORDER);
    await vi.advanceTimersByTimeAsync(50);
    expect(store.orders).toStrictEqual([PENDING_ORDER, COMPLETED_ORDER]);

    await vi.advanceTimersByTimeAsync(50);
    await creating;
    expect(store.orders).toStrictEqual([IN_PROGRESS_ORDER, PENDING_ORDER, COMPLETED_ORDER]);
    expect(store.total).toBe(23);
  });

  it('ignores a second create while the first one waits for the API (9.5)', async () => {
    const fake = stubFetch(
      { status: 201, body: CREATED_ORDER, afterMs: 100 },
      { status: 200, body: { data: [CREATED_ORDER], page: 1, limit: 20, total: 1 } },
    );
    const store = useOrdersStore();

    const first = store.create(NEW_ORDER);
    const second = await store.create(NEW_ORDER);
    expect(second).toBeUndefined();

    await vi.advanceTimersByTimeAsync(100);
    await expect(first).resolves.toStrictEqual({ ok: true, order: CREATED_ORDER });
    expect(requestsSent(fake)).toStrictEqual([
      'POST /api/orders',
      'GET /api/orders?sort=priority&order=desc&page=1&limit=20',
    ]);
  });

  it('takes a new create once the one before it has failed', async () => {
    const fake = stubFetch(
      INTERNAL_ERROR,
      { status: 201, body: CREATED_ORDER },
      { status: 200, body: { data: [CREATED_ORDER], page: 1, limit: 20, total: 1 } },
    );
    const store = useOrdersStore();
    await store.create(NEW_ORDER);

    const result = await store.create(NEW_ORDER);

    expect(result).toStrictEqual({ ok: true, order: CREATED_ORDER });
    expect(requestsSent(fake)).toStrictEqual([
      'POST /api/orders',
      'POST /api/orders',
      'GET /api/orders?sort=priority&order=desc&page=1&limit=20',
    ]);
  });

  it('returns the field errors of a 400 and fetches nothing more (9.7)', async () => {
    // The browser's day can be ahead of the API's around midnight UTC; the API's answer is final.
    const details = [{ field: 'dueDate', message: 'Due date must be today or later' }];
    const fake = stubFetch({
      status: 400,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Some fields are invalid, see details',
          details,
        },
      },
    });
    const store = useOrdersStore();

    const result = await store.create({ ...NEW_ORDER, dueDate: '2026-12-19' });

    expect(result).toStrictEqual({ ok: false, fieldErrors: details });
    expect(fake).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Answer]>([
    ['a 500', INTERNAL_ERROR],
    ['a network failure', NETWORK_FAILURE],
    ['a 201 whose body is not an order', { status: 201, body: { id: 51 } }],
    [
      'a 400 that is not a validation error',
      {
        status: 400,
        body: { error: { code: 'BAD_REQUEST', message: 'The request could not be processed' } },
      },
    ],
    [
      'a 400 validation error without details',
      {
        status: 400,
        body: {
          error: { code: 'VALIDATION_ERROR', message: 'Some fields are invalid, see details' },
        },
      },
    ],
  ])(
    'returns `The order was not created, try again` for %s and fetches nothing more (9.8)',
    async (_what, answer) => {
      const fake = stubFetch(answer);
      const store = useOrdersStore();

      const result = await store.create(NEW_ORDER);

      expect(result).toStrictEqual({
        ok: false,
        formError: 'The order was not created, try again',
      });
      expect(fake).toHaveBeenCalledTimes(1);
    },
  );

  it('returns the same form error for a 401, after the api client has called onUnauthorized (2.4)', async () => {
    const onUnauthorized = vi.fn();
    configureApi({ baseUrl: '', onUnauthorized });
    const fake = stubFetch(UNAUTHORIZED);
    const store = useOrdersStore();

    const result = await store.create(NEW_ORDER);

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(result).toStrictEqual({ ok: false, formError: 'The order was not created, try again' });
    expect(fake).toHaveBeenCalledTimes(1);
  });
});

describe('advance', () => {
  it('starts a PENDING order, expecting PENDING, and says `PO-000042 is now In progress` (10.5, 10.7)', async () => {
    const started: Order = {
      ...PENDING_ORDER,
      status: 'IN_PROGRESS',
      updatedAt: '2026-12-18T10:30:00.000Z',
    };
    const fake = stubFetch({ status: 200, body: started });
    const store = useOrdersStore();
    store.$patch({ orders: [PENDING_ORDER] });

    await store.advance(PENDING_ORDER);

    expect(requestsSent(fake)).toStrictEqual(['PATCH /api/orders/42']);
    expect(bodySent(fake, 0)).toStrictEqual({ status: 'IN_PROGRESS', expectedStatus: 'PENDING' });
    expect(store.orders).toStrictEqual([started]);
    expect(toastsShown()).toStrictEqual([
      { kind: 'success', text: 'PO-000042 is now In progress' },
    ]);
  });

  it('completes an IN_PROGRESS order, expecting IN_PROGRESS, and says `PO-000007 is now Completed` (10.5, 10.7)', async () => {
    const completed: Order = {
      ...IN_PROGRESS_ORDER,
      status: 'COMPLETED',
      updatedAt: '2026-12-18T10:30:00.000Z',
      priority: 0,
    };
    const fake = stubFetch({ status: 200, body: completed });
    const store = useOrdersStore();
    store.$patch({ orders: [IN_PROGRESS_ORDER] });

    await store.advance(IN_PROGRESS_ORDER);

    expect(requestsSent(fake)).toStrictEqual(['PATCH /api/orders/7']);
    expect(bodySent(fake, 0)).toStrictEqual({
      status: 'COMPLETED',
      expectedStatus: 'IN_PROGRESS',
    });
    expect(store.orders).toStrictEqual([completed]);
    expect(toastsShown()).toStrictEqual([{ kind: 'success', text: 'PO-000007 is now Completed' }]);
  });

  it('replaces the row in place with the returned order, its new priority included, and leaves the other rows alone (10.7)', async () => {
    const completed: Order = {
      ...IN_PROGRESS_ORDER,
      status: 'COMPLETED',
      updatedAt: '2026-12-18T10:30:00.000Z',
      priority: 0,
    };
    stubFetch({ status: 200, body: completed });
    const store = useOrdersStore();
    store.$patch({ orders: [IN_PROGRESS_ORDER, PENDING_ORDER, COMPLETED_ORDER] });

    await store.advance(IN_PROGRESS_ORDER);

    // In place: the list is not sorted again, so the row keeps its position until the next fetch.
    expect(store.orders).toStrictEqual([completed, PENDING_ORDER, COMPLETED_ORDER]);
  });

  it('does nothing for a COMPLETED order, which has no next step (10.3)', async () => {
    const fake = stubFetch();
    const store = useOrdersStore();
    store.$patch({ orders: [COMPLETED_ORDER] });

    await store.advance(COMPLETED_ORDER);

    expect(fake).not.toHaveBeenCalled();
    expect(store.updatingIds.size).toBe(0);
    expect(toastsShown()).toStrictEqual([]);
  });

  it('marks the row as updating while the change waits, keeps its status and ignores more activations (10.6)', async () => {
    const started: Order = {
      ...PENDING_ORDER,
      status: 'IN_PROGRESS',
      updatedAt: '2026-12-18T10:30:00.000Z',
    };
    const fake = stubFetch({ status: 200, body: started, afterMs: 100 });
    const store = useOrdersStore();
    store.$patch({ orders: [PENDING_ORDER] });

    const first = store.advance(PENDING_ORDER);
    expect(store.updatingIds.has(42)).toBe(true);
    await store.advance(PENDING_ORDER);
    await vi.advanceTimersByTimeAsync(50);
    expect(store.orders).toStrictEqual([PENDING_ORDER]);
    expect(fake).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(50);
    await first;
    expect(store.updatingIds.has(42)).toBe(false);
    expect(store.orders).toStrictEqual([started]);
    expect(fake).toHaveBeenCalledTimes(1);
  });

  it('lets another row change while one waits', async () => {
    const started: Order = {
      ...PENDING_ORDER,
      status: 'IN_PROGRESS',
      updatedAt: '2026-12-18T10:30:00.000Z',
    };
    const completed: Order = {
      ...IN_PROGRESS_ORDER,
      status: 'COMPLETED',
      updatedAt: '2026-12-18T10:30:00.000Z',
      priority: 0,
    };
    const fake = stubFetch(
      { status: 200, body: started, afterMs: 100 },
      { status: 200, body: completed, afterMs: 100 },
    );
    const store = useOrdersStore();
    store.$patch({ orders: [IN_PROGRESS_ORDER, PENDING_ORDER] });

    const first = store.advance(PENDING_ORDER);
    const second = store.advance(IN_PROGRESS_ORDER);
    expect([...store.updatingIds]).toStrictEqual([42, 7]);

    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([first, second]);
    expect(requestsSent(fake)).toStrictEqual(['PATCH /api/orders/42', 'PATCH /api/orders/7']);
    expect(store.orders).toStrictEqual([completed, started]);
    expect(store.updatingIds.size).toBe(0);
  });

  it('on a 409 STALE_STATUS says the order had already changed, then shows its current status (10.9)', async () => {
    // Someone else started the order after this page was loaded.
    const current: Order = {
      ...PENDING_ORDER,
      status: 'IN_PROGRESS',
      updatedAt: '2026-12-18T10:05:00.000Z',
    };
    const fake = stubFetch(STALE_STATUS, { status: 200, body: current });
    const store = useOrdersStore();
    store.$patch({ orders: [IN_PROGRESS_ORDER, PENDING_ORDER] });

    await store.advance(PENDING_ORDER);

    expect(requestsSent(fake)).toStrictEqual(['PATCH /api/orders/42', 'GET /api/orders/42']);
    expect(toastsShown()).toStrictEqual([
      { kind: 'error', text: 'PO-000042 had already changed, showing its current status' },
    ]);
    expect(store.orders).toStrictEqual([IN_PROGRESS_ORDER, current]);
    expect(store.updatingIds.has(42)).toBe(false);
  });

  it('on a 409 INVALID_TRANSITION says orders only move forward, then shows its current status (10.9)', async () => {
    const current: Order = {
      ...PENDING_ORDER,
      status: 'COMPLETED',
      updatedAt: '2026-12-18T10:05:00.000Z',
      priority: 0,
    };
    const fake = stubFetch(INVALID_TRANSITION, { status: 200, body: current });
    const store = useOrdersStore();
    store.$patch({ orders: [IN_PROGRESS_ORDER, PENDING_ORDER] });

    await store.advance(PENDING_ORDER);

    expect(requestsSent(fake)).toStrictEqual(['PATCH /api/orders/42', 'GET /api/orders/42']);
    expect(toastsShown()).toStrictEqual([
      { kind: 'error', text: 'PO-000042 cannot move back, orders only move forward' },
    ]);
    expect(store.orders).toStrictEqual([IN_PROGRESS_ORDER, current]);
    expect(store.updatingIds.has(42)).toBe(false);
  });

  it('on a 404 says the order no longer exists and fetches the current page again (10.10)', async () => {
    const fake = stubFetch(ORDER_NOT_FOUND, {
      status: 200,
      body: { data: [IN_PROGRESS_ORDER], page: 2, limit: 20, total: 21 },
    });
    const store = useOrdersStore();
    store.$patch({
      orders: [IN_PROGRESS_ORDER, PENDING_ORDER],
      total: 22,
      page: 2,
      sort: 'dueDate',
      order: 'asc',
      phase: 'ready',
    });

    await store.advance(PENDING_ORDER);

    expect(requestsSent(fake)).toStrictEqual([
      'PATCH /api/orders/42',
      'GET /api/orders?sort=dueDate&order=asc&page=2&limit=20',
    ]);
    expect(toastsShown()).toStrictEqual([
      { kind: 'error', text: 'PO-000042 no longer exists, the list has been refreshed' },
    ]);
    expect(store.orders).toStrictEqual([IN_PROGRESS_ORDER]);
    expect(store.total).toBe(21);
    expect(store.updatingIds.has(42)).toBe(false);
  });

  it.each<[string, Answer]>([
    ['a 500', INTERNAL_ERROR],
    ['a network failure', NETWORK_FAILURE],
    ['a 200 whose body is not an order', { status: 200, body: { status: 'IN_PROGRESS' } }],
  ])(
    'on %s says the status was not changed and keeps the row as it was (10.11)',
    async (_what, answer) => {
      const fake = stubFetch(answer);
      const store = useOrdersStore();
      store.$patch({ orders: [PENDING_ORDER] });

      await store.advance(PENDING_ORDER);

      expect(fake).toHaveBeenCalledTimes(1);
      expect(toastsShown()).toStrictEqual([
        { kind: 'error', text: 'PO-000042 was not changed, try again' },
      ]);
      expect(store.orders).toStrictEqual([PENDING_ORDER]);
      expect(store.updatingIds.has(42)).toBe(false);
    },
  );

  it('on a 401 adds no toast and keeps the row: the session has ended and the login view says so (2.4, 10.11)', async () => {
    const onUnauthorized = vi.fn();
    configureApi({ baseUrl: '', onUnauthorized });
    const fake = stubFetch(UNAUTHORIZED);
    const store = useOrdersStore();
    store.$patch({ orders: [PENDING_ORDER] });

    await store.advance(PENDING_ORDER);

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(fake).toHaveBeenCalledTimes(1);
    expect(toastsShown()).toStrictEqual([]);
    expect(store.orders).toStrictEqual([PENDING_ORDER]);
    expect(store.updatingIds.has(42)).toBe(false);
  });
});

describe('reloadOrder', () => {
  it('replaces the row with the order as the API has it now (10.9)', async () => {
    const current: Order = {
      ...PENDING_ORDER,
      status: 'IN_PROGRESS',
      updatedAt: '2026-12-18T10:05:00.000Z',
    };
    const fake = stubFetch({ status: 200, body: current });
    const store = useOrdersStore();
    store.$patch({ orders: [IN_PROGRESS_ORDER, PENDING_ORDER, COMPLETED_ORDER] });

    await store.reloadOrder(42);

    expect(requestsSent(fake)).toStrictEqual(['GET /api/orders/42']);
    expect(store.orders).toStrictEqual([IN_PROGRESS_ORDER, current, COMPLETED_ORDER]);
  });

  it('leaves the list as it is when the order is not on this page', async () => {
    stubFetch({ status: 200, body: PENDING_ORDER });
    const store = useOrdersStore();
    store.$patch({ orders: [IN_PROGRESS_ORDER, COMPLETED_ORDER] });

    await store.reloadOrder(42);

    expect(store.orders).toStrictEqual([IN_PROGRESS_ORDER, COMPLETED_ORDER]);
  });

  it('keeps the row as it was when the order cannot be fetched', async () => {
    stubFetch(NETWORK_FAILURE);
    const store = useOrdersStore();
    store.$patch({ orders: [PENDING_ORDER] });

    await expect(store.reloadOrder(42)).resolves.toBeUndefined();

    expect(store.orders).toStrictEqual([PENDING_ORDER]);
  });
});
