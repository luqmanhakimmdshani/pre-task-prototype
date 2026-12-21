// The order routes behind requireAuth, through the real app on an in-memory database (design
// §4.1, §4.2, §6.1-§6.4, §8, §14.1, §14.2; requirements 2.1, 2.2, 4.1-4.14, 8.9, 9.1-9.4,
// 11.1-11.8, 12.1, 12.6, 12.7, 14.2-14.6, 14.9, 14.10, 20.1, 20.2, 23.1, 23.2). No module is mocked.
import { errorEnvelopeSchema, orderListResponseSchema, orderSchema, priority } from '@sudu/shared';
import type { ErrorEnvelope, Order } from '@sudu/shared';
import type Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { fixedClock } from '../clock.js';
import type { Config } from '../config.js';
import { openDatabase } from '../db/database.js';
import { runMigrations } from '../db/migrate.js';
import { OrderRepository } from '../db/order-repository.js';
import type { NewOrder } from '../db/order-repository.js';
import { UserRepository } from '../db/user-repository.js';
import { AuthService } from '../services/auth-service.js';
import { OrderService } from '../services/order-service.js';

// Placeholder settings for tests only; none of them is a real secret.
const testConfig: Config = {
  jwtSecret: 'test-only-jwt-secret-0123456789abcdef',
  managerUsername: 'manager',
  managerPassword: 'test-password',
  corsOrigin: undefined,
  databasePath: ':memory:',
  port: 3000,
  trustProxyHops: 0,
};

// The design §14.1 test instant, and its UTC date.
const NOW = '2026-12-18T09:00:00.000Z';
const TODAY = '2026-12-18';

const UNAUTHORIZED = { code: 'UNAUTHORIZED', message: 'Sign in to continue' };

const ORDER_FIELDS = [
  'createdAt',
  'dueDate',
  'id',
  'priority',
  'productName',
  'quantity',
  'status',
  'updatedAt',
];

// Due dates on both sides of today, quantities from 1 to 1,000,000, all three statuses, and pairs
// that tie on priority (ids 4 and 5 at 71, ids 6 and 12 at 50, ids 7 to 10 at 0), on due date
// (ids 4 and 5, ids 6 and 12) and on createdAt (ids 2 and 3). Inserted in this order: ids 1 to 12.
const FIXTURES: NewOrder[] = [
  order('Hydraulic pump housing', 500, '2026-12-16', 'IN_PROGRESS', '2026-12-01T08:00:00.000Z'),
  order('M8 hex bolt, zinc plated', 10_000, '2026-12-17', 'PENDING', '2026-12-02T08:00:00.000Z'),
  order('Gearbox output shaft', 1_200, '2026-12-21', 'PENDING', '2026-12-02T08:00:00.000Z'),
  order('Stainless flange DN50', 1_200, '2026-12-28', 'PENDING', '2026-12-03T10:30:00.000Z'),
  order('Conveyor roller 50 mm', 1_200, '2026-12-28', 'IN_PROGRESS', '2026-12-04T07:15:00.000Z'),
  order('Motor controller PCB assembly', 100, '2027-01-02', 'PENDING', '2026-12-05T13:00:00.000Z'),
  order('Aluminium mounting bracket 40×40', 1, '2027-01-17', 'PENDING', '2026-12-06T09:45:00.000Z'),
  order('Injection-moulded cable clip', 1, '2026-12-18', 'COMPLETED', '2026-11-20T11:00:00.000Z'),
  order('Spindle bearing seat', 10_000, '2026-12-10', 'COMPLETED', '2026-11-21T08:00:00.000Z'),
  order('Coolant pump impeller', 50, '2027-02-01', 'COMPLETED', '2026-11-22T08:00:00.000Z'),
  order('M4 washer, stainless', 1_000_000, '2027-02-16', 'IN_PROGRESS', '2026-12-07T06:00:00.000Z'),
  order('Linear rail carriage', 100, '2027-01-02', 'IN_PROGRESS', '2026-12-08T16:20:00.000Z'),
];

function order(
  productName: string,
  quantity: number,
  dueDate: string,
  status: NewOrder['status'],
  createdAt: string,
): NewOrder {
  return { productName, quantity, dueDate, status, createdAt, updatedAt: createdAt };
}

// The Order the API should return for the fixture with this id: the stored fields plus the score
// of the shared priority() on the test day (12.7).
function expectedOrder(id: number): Order {
  const f = FIXTURES[id - 1];
  if (f === undefined) throw new Error(`No fixture with id ${id}`);
  return { id, ...f, priority: priority(f, TODAY) };
}

const ALL: Order[] = FIXTURES.map((_, i) => expectedOrder(i + 1));

// The ids of `orders` sorted by `key`, ties broken by id, both in `direction` (4.7, 4.10).
function idsSortedBy(
  orders: readonly Order[],
  key: 'priority' | 'dueDate' | 'createdAt',
  direction: 'asc' | 'desc',
): number[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...orders]
    .sort((a, b) => {
      const byKey = a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0;
      return sign * (byKey !== 0 ? byKey : a.id - b.id);
    })
    .map((o) => o.id);
}

// A database holding `fixtures`, the Manager, an app on the test clock and a signed-in token,
// built the way index.ts builds them (design §14.1).
interface TestApp {
  db: Database.Database;
  repo: OrderRepository;
  app: ReturnType<typeof createApp>;
  token: string;
}

async function startApp(fixtures: readonly NewOrder[]): Promise<TestApp> {
  const db = openDatabase(':memory:');
  runMigrations(db);
  const authService = new AuthService(new UserRepository(db), testConfig.jwtSecret);
  await authService.ensureManager(testConfig.managerUsername, testConfig.managerPassword);
  const repo = new OrderRepository(db);
  repo.insertMany(fixtures);
  const app = createApp({
    config: testConfig,
    authService,
    orderService: new OrderService(repo),
    clock: fixedClock(NOW),
  });
  const res = await request(app)
    .post('/api/auth/login')
    .send({ username: testConfig.managerUsername, password: testConfig.managerPassword });
  if (res.status !== 200) throw new Error(`Sign-in failed with ${res.status}`);
  return { db, repo, app, token: (res.body as { token: string }).token };
}

let db: Database.Database;
let repo: OrderRepository;
let app: ReturnType<typeof createApp>;
let token: string;

// One app on the fixtures for the read tests, which share them. The create tests below write rows,
// so they get an app of their own.
beforeAll(async () => {
  ({ db, repo, app, token } = await startApp(FIXTURES));
});

afterAll(() => {
  db.close();
});

// The parts of a Supertest response the helpers read.
interface Reply {
  status: number;
  type: string;
  body: unknown;
}

// One error response (14.1): the status and a body of exactly `{ error }` in the envelope.
function expectError(res: Reply, status: number, error: ErrorEnvelope['error']): void {
  expect(res.status).toBe(status);
  expect(res.type).toBe('application/json');
  expect(errorEnvelopeSchema.safeParse(res.body)).toMatchObject({ success: true });
  expect(res.body).toStrictEqual({ error });
}

// An authenticated GET.
function get(path: string) {
  return request(app).get(path).set('Authorization', `Bearer ${token}`);
}

// The ids on one authenticated page of the list.
async function listIds(query: string): Promise<number[]> {
  const res = await get(`/api/orders?${query}`);
  expect(res.status).toBe(200);
  return (res.body as { data: Order[] }).data.map((o) => o.id);
}

// One hand-built JWT segment.
function segment(json: object): string {
  return Buffer.from(JSON.stringify(json)).toString('base64url');
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

// Tokens requireAuth must refuse (2.2). Each one is built here, not by the server's signToken.
const BAD_TOKENS: Array<[string, () => string]> = [
  ['a malformed token', () => 'not-a-jwt'],
  ['a token with only two segments', () => `${segment({ alg: 'HS256' })}.${segment({ sub: '1' })}`],
  [
    'an expired token',
    () =>
      jwt.sign(
        { sub: '1', iat: nowSeconds() - 9 * 3600, exp: nowSeconds() - 3600 },
        testConfig.jwtSecret,
        { algorithm: 'HS256' },
      ),
  ],
  [
    'a token signed with another secret',
    () =>
      jwt.sign({ sub: '1' }, 'another-secret-of-at-least-32-characters', {
        algorithm: 'HS256',
        expiresIn: '1h',
      }),
  ],
  [
    'an alg none token',
    () => `${segment({ alg: 'none', typ: 'JWT' })}.${segment({ sub: '1', iat: nowSeconds() })}.`,
  ],
  [
    'an HS512 token signed with the server secret',
    () => jwt.sign({ sub: '1' }, testConfig.jwtSecret, { algorithm: 'HS512', expiresIn: '1h' }),
  ],
];

// Every order route, as the four requests of design §6.3. POST and PATCH carry a valid body, so
// only the missing or bad token can refuse them.
const ROUTES: Array<[string, (authorization?: string) => request.Test]> = [
  ['GET /api/orders', (a) => withAuth(request(app).get('/api/orders'), a)],
  ['GET /api/orders/1', (a) => withAuth(request(app).get('/api/orders/1'), a)],
  [
    'POST /api/orders',
    (a) =>
      withAuth(request(app).post('/api/orders'), a).send({
        productName: 'Hydraulic pump housing',
        quantity: 10,
        dueDate: '2026-12-30',
      }),
  ],
  [
    'PATCH /api/orders/2',
    (a) =>
      withAuth(request(app).patch('/api/orders/2'), a).send({
        status: 'IN_PROGRESS',
        expectedStatus: 'PENDING',
      }),
  ],
];

function withAuth(req: request.Test, authorization?: string): request.Test {
  return authorization === undefined ? req : req.set('Authorization', authorization);
}

describe('requireAuth on /api/orders (2.1, 2.2, 14.3)', () => {
  describe.each(ROUTES)('%s', (_name, send) => {
    it('answers 401 UNAUTHORIZED without an Authorization header, and changes no order', async () => {
      const res = await send();

      expectError(res, 401, UNAUTHORIZED);
      expect(repo.count()).toBe(FIXTURES.length);
      expect(repo.findById(2)?.status).toBe('PENDING');
    });

    it.each(BAD_TOKENS)('answers 401 UNAUTHORIZED for %s', async (_label, makeToken) => {
      const res = await send(`Bearer ${makeToken()}`);

      expectError(res, 401, UNAUTHORIZED);
      expect(repo.count()).toBe(FIXTURES.length);
    });
  });

  it.each([
    ['another scheme', () => `Token ${token}`],
    ['Basic credentials', () => 'Basic bWFuYWdlcjp0ZXN0LXBhc3N3b3Jk'],
    ['the scheme alone', () => 'Bearer'],
    ['the scheme and a space', () => 'Bearer '],
    ['two spaces after the scheme', () => `Bearer  ${token}`],
    ['the token without a scheme', () => token],
    ['a token followed by more text', () => `Bearer ${token} extra`],
  ])('answers 401 UNAUTHORIZED for %s', async (_label, header) => {
    const res = await request(app).get('/api/orders').set('Authorization', header());

    expectError(res, 401, UNAUTHORIZED);
  });

  it.each(['bearer', 'BEARER', 'Bearer'])('accepts the scheme written %s', async (scheme) => {
    const res = await request(app).get('/api/orders').set('Authorization', `${scheme} ${token}`);

    expect(res.status).toBe(200);
  });

  it('answers 401 before 400 when there is no token and the query is invalid (14.10)', async () => {
    const res = await request(app).get('/api/orders?page=0');

    expectError(res, 401, UNAUTHORIZED);
  });

  it('answers 401 before 400 when there is no token and the id is invalid (14.10)', async () => {
    const res = await request(app).get('/api/orders/abc');

    expectError(res, 401, UNAUTHORIZED);
  });
});

describe('GET /api/orders (4.1-4.11, 12.1, 12.7, 20.1)', () => {
  it('answers 200 with { data, page, limit, total } and nothing else (4.2)', async () => {
    const res = await get('/api/orders');

    expect(res.status).toBe(200);
    expect(res.type).toBe('application/json');
    expect(Object.keys(res.body as object).sort()).toStrictEqual([
      'data',
      'limit',
      'page',
      'total',
    ]);
    expect(orderListResponseSchema.safeParse(res.body)).toMatchObject({ success: true });
  });

  it('returns each order with exactly the eight 4.1 fields', async () => {
    const res = await get('/api/orders?limit=100');
    const data = (res.body as { data: object[] }).data;

    expect(data).toHaveLength(FIXTURES.length);
    for (const item of data) {
      expect(Object.keys(item).sort()).toStrictEqual(ORDER_FIELDS);
      expect(orderSchema.safeParse(item)).toMatchObject({ success: true });
    }
  });

  it('returns each order as stored, with priority() from shared on the request day (12.1, 12.7)', async () => {
    const res = await get('/api/orders?limit=100&sort=createdAt&order=asc');
    const data = (res.body as { data: Order[] }).data;

    const byId = [...data].sort((a, b) => a.id - b.id);
    expect(byId).toStrictEqual(ALL);
    // Spot checks against the worked examples of design §5.2, so the test does not rest on
    // priority() alone: 500 units 2 days overdue is 87, 10,000 overdue is 100, completed is 0.
    expect(byId.slice(0, 3).map((o) => o.priority)).toStrictEqual([87, 100, 85]);
    expect(byId[8]?.priority).toBe(0);
  });

  it('uses page 1, limit 20, sort priority and order desc by default (4.3, 4.8)', async () => {
    const res = await get('/api/orders');
    const body = res.body as { data: Order[]; page: number; limit: number; total: number };

    expect(body.page).toBe(1);
    expect(body.limit).toBe(20);
    expect(body.total).toBe(FIXTURES.length);
    expect(body.data.map((o) => o.id)).toStrictEqual(idsSortedBy(ALL, 'priority', 'desc'));
    expect(body.data[0]?.id).toBe(2);
  });

  it('echoes the requested page and limit', async () => {
    const res = await get('/api/orders?page=2&limit=5');
    const body = res.body as { page: number; limit: number; total: number };

    expect([body.page, body.limit, body.total]).toStrictEqual([2, 5, FIXTURES.length]);
  });

  describe('sort and order (4.7, 4.10)', () => {
    it.each([
      ['priority', 'asc'],
      ['priority', 'desc'],
      ['dueDate', 'asc'],
      ['dueDate', 'desc'],
      ['createdAt', 'asc'],
      ['createdAt', 'desc'],
    ] as const)('orders by %s %s, ties broken by id in the same direction', async (sort, dir) => {
      const ids = await listIds(`sort=${sort}&order=${dir}&limit=100`);

      expect(ids).toStrictEqual(idsSortedBy(ALL, sort, dir));
    });

    it('keeps orders with equal priority in id order', async () => {
      const desc = await listIds('sort=priority&order=desc&limit=100');
      const asc = await listIds('sort=priority&order=asc&limit=100');

      // Ids 4 and 5 both score 71; ids 7, 8, 9 and 10 all score 0.
      expect(desc.filter((id) => id === 4 || id === 5)).toStrictEqual([5, 4]);
      expect(asc.filter((id) => id === 4 || id === 5)).toStrictEqual([4, 5]);
      expect(asc.slice(0, 4)).toStrictEqual([7, 8, 9, 10]);
    });

    it('returns the same rows in the same order for a repeated request', async () => {
      const first = await listIds('sort=dueDate&order=asc&limit=100');
      const second = await listIds('sort=dueDate&order=asc&limit=100');

      expect(second).toStrictEqual(first);
    });
  });

  describe('pages (4.10, 4.11)', () => {
    it('shows each order on exactly one page', async () => {
      const pages = await Promise.all([1, 2, 3].map((p) => listIds(`page=${p}&limit=5`)));

      expect(pages.map((p) => p.length)).toStrictEqual([5, 5, 2]);
      expect(pages.flat()).toStrictEqual(idsSortedBy(ALL, 'priority', 'desc'));
    });

    it('answers a page past the end with 200, empty data and the real total', async () => {
      const res = await get('/api/orders?page=4&limit=5');

      expect(res.status).toBe(200);
      expect(res.body).toStrictEqual({ data: [], page: 4, limit: 5, total: FIXTURES.length });
    });

    it('answers the largest allowed page with empty data', async () => {
      const res = await get('/api/orders?page=999999999&limit=100');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ data: [], total: FIXTURES.length });
    });
  });

  describe('status filter (4.5, 4.6)', () => {
    it.each(['PENDING', 'IN_PROGRESS', 'COMPLETED'] as const)(
      'returns only %s orders, and total counts only them',
      async (status) => {
        const res = await get(`/api/orders?status=${status}&limit=100`);
        const body = res.body as { data: Order[]; total: number };
        const matching = ALL.filter((o) => o.status === status);

        expect(res.status).toBe(200);
        expect(body.total).toBe(matching.length);
        expect(body.data.map((o) => o.id)).toStrictEqual(idsSortedBy(matching, 'priority', 'desc'));
      },
    );

    it('counts the filtered total across pages, not only the page', async () => {
      const res = await get('/api/orders?status=PENDING&limit=2');
      const body = res.body as { data: Order[]; total: number };

      expect(body.data).toHaveLength(2);
      expect(body.total).toBe(ALL.filter((o) => o.status === 'PENDING').length);
    });

    it('returns every status when status is empty', async () => {
      const res = await get('/api/orders?status=&limit=100');

      expect((res.body as { total: number }).total).toBe(FIXTURES.length);
    });
  });

  describe('invalid query parameters (4.4, 4.9, 14.2)', () => {
    const PAGE = 'page must be a whole number of 1 or more';
    const LIMIT = 'limit must be a whole number from 1 to 100';

    it.each([
      ['page=0', 'page', PAGE],
      ['page=-1', 'page', PAGE],
      ['page=1.5', 'page', PAGE],
      ['page=abc', 'page', PAGE],
      ['page=01', 'page', PAGE],
      ['page=', 'page', PAGE],
      ['page=1&page=2', 'page', PAGE],
      ['limit=0', 'limit', LIMIT],
      ['limit=101', 'limit', LIMIT],
      ['limit=abc', 'limit', LIMIT],
      ['limit=2.5', 'limit', LIMIT],
      ['status=DONE', 'status', 'status must be PENDING, IN_PROGRESS or COMPLETED'],
      ['status=pending', 'status', 'status must be PENDING, IN_PROGRESS or COMPLETED'],
      ['sort=productName', 'sort', 'sort must be priority, dueDate or createdAt'],
      ['sort=priority;DROP TABLE orders', 'sort', 'sort must be priority, dueDate or createdAt'],
      ['order=up', 'order', 'order must be asc or desc'],
      ['order=ASC', 'order', 'order must be asc or desc'],
    ])('answers ?%s with 400 VALIDATION_ERROR naming %s', async (query, field, message) => {
      const res = await get(`/api/orders?${encodeURI(query)}`);

      expectError(res, 400, {
        code: 'VALIDATION_ERROR',
        message: 'Some fields are invalid, see details',
        details: [{ field, message }],
      });
    });

    it('names every invalid parameter at once', async () => {
      const res = await get('/api/orders?page=0&limit=0&status=x&sort=x&order=x');
      const details = (res.body as ErrorEnvelope).error.details ?? [];

      expect(res.status).toBe(400);
      expect(details.map((d) => d.field).sort()).toStrictEqual([
        'limit',
        'order',
        'page',
        'sort',
        'status',
      ]);
    });

    it('ignores unknown query parameters', async () => {
      const res = await get('/api/orders?foo=bar');

      expect(res.status).toBe(200);
    });
  });
});

describe('GET /api/orders/:id (4.12-4.14, 14.4)', () => {
  it('answers 200 with the order and its priority', async () => {
    const res = await get('/api/orders/3');

    expect(res.status).toBe(200);
    expect(res.type).toBe('application/json');
    expect(res.body).toStrictEqual(expectedOrder(3));
    expect((res.body as Order).priority).toBe(85);
  });

  it('answers a completed order with priority 0', async () => {
    const res = await get('/api/orders/9');

    expect(res.body).toStrictEqual(expectedOrder(9));
    expect((res.body as Order).priority).toBe(0);
  });

  it.each(['abc', '0', '-1', '1.5', '01', '1e3', '99999999999999999'])(
    'answers id %s with 400 VALIDATION_ERROR',
    async (id) => {
      const res = await get(`/api/orders/${id}`);

      expectError(res, 400, {
        code: 'VALIDATION_ERROR',
        message: 'Some fields are invalid, see details',
        details: [{ field: 'id', message: 'Order id must be a positive whole number' }],
      });
    },
  );

  it('answers an id with no order with 404 ORDER_NOT_FOUND', async () => {
    const res = await get('/api/orders/99999');

    expectError(res, 404, { code: 'ORDER_NOT_FOUND', message: 'No order with id 99999' });
  });
});

describe('POST /api/orders (8.9, 9.1–9.4, 12.6, 14.2, 14.9, 14.10)', () => {
  // An empty database of its own, so the rows these tests write leave the read fixtures alone.
  let created: TestApp;

  beforeAll(async () => {
    created = await startApp([]);
  });

  afterAll(() => {
    created.db.close();
  });

  // 1,200 units due in 10 days scores 71 on the test day (12.5). The name has spaces to trim.
  const VALID = {
    productName: '  Stainless flange DN50  ',
    quantity: 1_200,
    dueDate: '2026-12-28',
  };

  function post(body: object) {
    return request(created.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${created.token}`)
      .send(body);
  }

  function invalid(details: Array<{ field: string; message: string }>): ErrorEnvelope['error'] {
    return { code: 'VALIDATION_ERROR', message: 'Some fields are invalid, see details', details };
  }

  it('creates a pending order: 201, the eight 4.1 fields and a Location header (9.1, 23.2)', async () => {
    const before = created.repo.count();

    const res = await post(VALID);
    const body = res.body as Order;

    expect(res.status).toBe(201);
    expect(res.type).toBe('application/json');
    expect(Object.keys(body).sort()).toStrictEqual(ORDER_FIELDS);
    expect(orderSchema.safeParse(body)).toMatchObject({ success: true });
    expect(body).toStrictEqual({
      id: body.id,
      productName: 'Stainless flange DN50',
      quantity: 1_200,
      status: 'PENDING',
      dueDate: '2026-12-28',
      createdAt: NOW,
      updatedAt: NOW,
      priority: 71,
    });
    expect(res.headers.location).toBe(`/api/orders/${body.id}`);
    expect(created.repo.count()).toBe(before + 1);
  });

  it('stores the order as returned, with no priority written (12.6)', async () => {
    const res = await post({
      productName: 'Gearbox output shaft',
      quantity: 10_000,
      dueDate: TODAY,
    });
    const { priority: score, ...stored } = res.body as Order;

    expect(res.status).toBe(201);
    expect(created.repo.findById(stored.id)).toStrictEqual(stored);
    // The score comes from the shared priority() on the request day (12.1, 12.7).
    expect(score).toBe(priority(stored, TODAY));
  });

  it('serves the new order at its Location', async () => {
    const res = await post(VALID);
    const location = res.headers.location ?? '';

    const read = await request(created.app)
      .get(location)
      .set('Authorization', `Bearer ${created.token}`);

    expect(read.status).toBe(200);
    expect(read.body).toStrictEqual(res.body);
  });

  it('accepts a due date of today on the request clock (8.6, design §4.1)', async () => {
    const res = await post({ ...VALID, dueDate: TODAY });

    expect(res.status).toBe(201);
    expect((res.body as Order).dueDate).toBe(TODAY);
  });

  describe('invalid bodies write no row (9.2–9.4, 14.2, 23.2)', () => {
    const QUANTITY = 'Quantity must be a whole number from 1 to 1,000,000';

    it.each([
      ['quantity 0', { ...VALID, quantity: 0 }, 'quantity', QUANTITY],
      ['quantity -1', { ...VALID, quantity: -1 }, 'quantity', QUANTITY],
      [
        'a due date before today',
        { ...VALID, dueDate: '2026-12-17' },
        'dueDate',
        'Due date must be today or later',
      ],
      [
        'a blank product name',
        { ...VALID, productName: '   ' },
        'productName',
        'Enter a product name',
      ],
      [
        'a 121-character product name',
        { ...VALID, productName: 'x'.repeat(121) },
        'productName',
        'Product name must be 120 characters or fewer',
      ],
      ['quantity as the string "12"', { ...VALID, quantity: '12' }, 'quantity', QUANTITY],
      ['an extra status field', { ...VALID, status: 'COMPLETED' }, 'status', 'Unknown field'],
    ])(
      'answers %s with 400 VALIDATION_ERROR naming the field',
      async (_label, body, field, message) => {
        const before = created.repo.count();

        const res = await post(body);

        expectError(res, 400, invalid([{ field, message }]));
        expect(created.repo.count()).toBe(before);
      },
    );

    it('names every invalid field at once', async () => {
      const before = created.repo.count();

      const res = await post({ productName: '', quantity: 0, dueDate: '2026-12-17' });

      expectError(
        res,
        400,
        invalid([
          { field: 'productName', message: 'Enter a product name' },
          { field: 'quantity', message: QUANTITY },
          { field: 'dueDate', message: 'Due date must be today or later' },
        ]),
      );
      expect(created.repo.count()).toBe(before);
    });
  });

  it('answers a body over 10 kB with 413 PAYLOAD_TOO_LARGE in the envelope (14.9)', async () => {
    const before = created.repo.count();

    const res = await post({ ...VALID, productName: 'x'.repeat(11 * 1024) });

    expectError(res, 413, {
      code: 'PAYLOAD_TOO_LARGE',
      message: 'The request body is larger than 10 kB',
    });
    expect(created.repo.count()).toBe(before);
  });

  describe('without a token, 401 comes before any body error (14.10)', () => {
    it.each([
      ['an invalid body', { ...VALID, quantity: 0 }],
      ['a body over 10 kB', { ...VALID, productName: 'x'.repeat(11 * 1024) }],
    ])('answers %s with 401 UNAUTHORIZED', async (_label, body) => {
      const before = created.repo.count();

      const res = await request(created.app).post('/api/orders').send(body);

      expectError(res, 401, UNAUTHORIZED);
      expect(created.repo.count()).toBe(before);
    });
  });
});

describe('PATCH /api/orders/:id (11.1-11.8, 12.1, 14.4-14.6, 14.10, 23.2)', () => {
  // A database of its own, because these tests change statuses. Each test works on its own rows,
  // listed by purpose; the rows a refused request touches must stay exactly as inserted.
  const PATCH_FIXTURES: NewOrder[] = [
    // 1: PENDING to IN_PROGRESS. 1,200 units due in 10 days scores 71 before and after.
    order('Gearbox output shaft', 1_200, '2026-12-28', 'PENDING', '2026-12-01T08:00:00.000Z'),
    // 2: IN_PROGRESS to COMPLETED. 500 units 2 days overdue scores 87, then 0 once completed.
    order('Hydraulic pump housing', 500, '2026-12-16', 'IN_PROGRESS', '2026-12-02T08:00:00.000Z'),
    // 3: two changes from the same PENDING, one after the other.
    order('Conveyor roller 50 mm', 1_200, '2026-12-21', 'PENDING', '2026-12-03T08:00:00.000Z'),
    // 4, 5 and 6: refused transitions from each status. None of them is ever changed.
    order('Stainless flange DN50', 100, '2027-01-02', 'PENDING', '2026-12-04T08:00:00.000Z'),
    order('Linear rail carriage', 100, '2027-01-02', 'IN_PROGRESS', '2026-12-05T08:00:00.000Z'),
    order('Spindle bearing seat', 10_000, '2026-12-10', 'COMPLETED', '2026-12-06T08:00:00.000Z'),
    // 7: the target of invalid requests. Never changed.
    order('M8 hex bolt, zinc plated', 10_000, '2026-12-17', 'PENDING', '2026-12-07T08:00:00.000Z'),
    // 8: IN_PROGRESS, so a PENDING to COMPLETED request is both a skip and stale. Never changed.
    order('Coolant pump impeller', 50, '2027-02-01', 'IN_PROGRESS', '2026-12-08T08:00:00.000Z'),
    // 9: two changes from the same PENDING sent at the same time.
    order('Motor controller PCB', 100, '2026-12-30', 'PENDING', '2026-12-09T08:00:00.000Z'),
  ];

  let patched: TestApp;

  beforeAll(async () => {
    patched = await startApp(PATCH_FIXTURES);
  });

  afterAll(() => {
    patched.db.close();
  });

  // The row as inserted, which is how findById returns a row no request has changed.
  function inserted(id: number): Omit<Order, 'priority'> {
    const f = PATCH_FIXTURES[id - 1];
    if (f === undefined) throw new Error(`No fixture with id ${id}`);
    return { id, ...f };
  }

  // Every stored row, to show a refused request changed nothing.
  function allStored() {
    return PATCH_FIXTURES.map((_, i) => patched.repo.findById(i + 1));
  }

  function patch(id: number | string, body: object) {
    return request(patched.app)
      .patch(`/api/orders/${id}`)
      .set('Authorization', `Bearer ${patched.token}`)
      .send(body);
  }

  function invalid(details: Array<{ field: string; message: string }>): ErrorEnvelope['error'] {
    return { code: 'VALIDATION_ERROR', message: 'Some fields are invalid, see details', details };
  }

  const STATUS = 'status must be PENDING, IN_PROGRESS or COMPLETED';
  const EXPECTED_STATUS = 'expectedStatus must be PENDING, IN_PROGRESS or COMPLETED';

  const INVALID_TRANSITION = {
    code: 'INVALID_TRANSITION',
    message: 'Orders only move forward: PENDING to IN_PROGRESS to COMPLETED',
  };

  const STALE_STATUS = {
    code: 'STALE_STATUS',
    message: 'The order changed since it was loaded, reload it and try again',
  };

  describe('one forward step (11.1, 11.3, 12.1)', () => {
    it.each([
      [1, 'PENDING', 'IN_PROGRESS', 71],
      [2, 'IN_PROGRESS', 'COMPLETED', 0],
    ] as const)(
      'moves order %i from %s to %s: 200, the new status and updatedAt, nothing else changed',
      async (id, expectedStatus, status, score) => {
        const res = await patch(id, { status, expectedStatus });
        const body = res.body as Order;
        const changed = { ...inserted(id), status, updatedAt: NOW };

        expect(res.status).toBe(200);
        expect(res.type).toBe('application/json');
        expect(Object.keys(body).sort()).toStrictEqual(ORDER_FIELDS);
        expect(orderSchema.safeParse(body)).toMatchObject({ success: true });
        expect(body).toStrictEqual({ ...changed, priority: priority(changed, TODAY) });
        // The worked example of design Â§5.2, so the check does not rest on priority() alone.
        expect(body.priority).toBe(score);
        // Stored as returned, with no priority written (12.6).
        expect(patched.repo.findById(id)).toStrictEqual(changed);
      },
    );
  });

  describe('a step that is not one forward step answers 409 INVALID_TRANSITION (11.6, 14.6)', () => {
    // Each order's stored status equals expectedStatus, so only the transition rule applies.
    it.each([
      ['PENDING to COMPLETED', 4, 'PENDING', 'COMPLETED'],
      ['PENDING to PENDING', 4, 'PENDING', 'PENDING'],
      ['IN_PROGRESS to PENDING', 5, 'IN_PROGRESS', 'PENDING'],
      ['IN_PROGRESS to IN_PROGRESS', 5, 'IN_PROGRESS', 'IN_PROGRESS'],
      ['COMPLETED to IN_PROGRESS', 6, 'COMPLETED', 'IN_PROGRESS'],
      ['COMPLETED to PENDING', 6, 'COMPLETED', 'PENDING'],
      ['COMPLETED to COMPLETED', 6, 'COMPLETED', 'COMPLETED'],
    ] as const)('refuses %s and changes nothing', async (_label, id, expectedStatus, status) => {
      const res = await patch(id, { status, expectedStatus });

      expectError(res, 409, INVALID_TRANSITION);
      expect(patched.repo.findById(id)).toStrictEqual(inserted(id));
    });
  });

  describe('a stale expectedStatus answers 409 STALE_STATUS (11.2, 11.7, 14.6, 23.2)', () => {
    it('gives the first of two changes from the same status 200 and the second 409', async () => {
      const change = { status: 'IN_PROGRESS', expectedStatus: 'PENDING' };

      const first = await patch(3, change);
      const second = await patch(3, change);

      expect(first.status).toBe(200);
      expect((first.body as Order).status).toBe('IN_PROGRESS');
      expectError(second, 409, STALE_STATUS);
      // The second request changed nothing: the row is as the first one left it.
      expect(patched.repo.findById(3)).toStrictEqual({
        ...inserted(3),
        status: 'IN_PROGRESS',
        updatedAt: NOW,
      });
    });

    it('lets exactly one of two changes sent at the same time through', async () => {
      const change = { status: 'IN_PROGRESS', expectedStatus: 'PENDING' };

      const replies = await Promise.all([patch(9, change), patch(9, change)]);

      expect(replies.map((r) => r.status).sort()).toStrictEqual([200, 409]);
      const refused = replies.find((r) => r.status === 409);
      expect(refused?.body).toStrictEqual({ error: STALE_STATUS });
      expect(patched.repo.findById(9)?.status).toBe('IN_PROGRESS');
    });
  });

  describe('an invalid id or body answers 400 VALIDATION_ERROR and changes nothing (11.4, 14.2)', () => {
    const VALID_CHANGE = { status: 'IN_PROGRESS', expectedStatus: 'PENDING' };

    it.each([
      ['abc', 'a non-numeric id'],
      ['0', 'id 0'],
      ['-7', 'a negative id'],
      ['7.5', 'a fractional id'],
    ])('answers id %s (%s) with the id in details', async (id) => {
      const before = allStored();

      const res = await patch(id, VALID_CHANGE);

      expectError(
        res,
        400,
        invalid([{ field: 'id', message: 'Order id must be a positive whole number' }]),
      );
      expect(allStored()).toStrictEqual(before);
    });

    it.each([
      ['a missing status', { expectedStatus: 'PENDING' }, 'status', STATUS],
      ['an unknown status', { ...VALID_CHANGE, status: 'DONE' }, 'status', STATUS],
      ['a lower-case status', { ...VALID_CHANGE, status: 'in_progress' }, 'status', STATUS],
      ['a missing expectedStatus', { status: 'IN_PROGRESS' }, 'expectedStatus', EXPECTED_STATUS],
      [
        'an unknown expectedStatus',
        { ...VALID_CHANGE, expectedStatus: 'NEW' },
        'expectedStatus',
        EXPECTED_STATUS,
      ],
      [
        'an extra field',
        { ...VALID_CHANGE, productName: 'Gearbox output shaft' },
        'productName',
        'Unknown field',
      ],
    ])('answers %s with the field in details', async (_label, body, field, message) => {
      const before = allStored();

      const res = await patch(7, body);

      expectError(res, 400, invalid([{ field, message }]));
      expect(allStored()).toStrictEqual(before);
      expect(patched.repo.findById(7)).toStrictEqual(inserted(7));
    });

    it('names both fields of an empty body', async () => {
      const res = await patch(7, {});

      expectError(
        res,
        400,
        invalid([
          { field: 'status', message: STATUS },
          { field: 'expectedStatus', message: EXPECTED_STATUS },
        ]),
      );
      expect(patched.repo.findById(7)).toStrictEqual(inserted(7));
    });
  });

  it('answers an id with no order with 404 ORDER_NOT_FOUND (11.5, 14.4, 23.2)', async () => {
    const before = allStored();

    const res = await patch(999, { status: 'IN_PROGRESS', expectedStatus: 'PENDING' });

    expectError(res, 404, { code: 'ORDER_NOT_FOUND', message: 'No order with id 999' });
    expect(allStored()).toStrictEqual(before);
  });

  describe('a request that breaks several rules gets the first of them (11.8, 14.10)', () => {
    it('answers no token and an invalid body with 401', async () => {
      const before = allStored();

      const res = await request(patched.app)
        .patch('/api/orders/7')
        .send({ status: 'DONE', expectedStatus: 'PENDING' });

      expectError(res, 401, UNAUTHORIZED);
      expect(allStored()).toStrictEqual(before);
    });

    it('answers no token and an invalid id with 401', async () => {
      const res = await request(patched.app)
        .patch('/api/orders/abc')
        .send({ status: 'IN_PROGRESS', expectedStatus: 'PENDING' });

      expectError(res, 401, UNAUTHORIZED);
    });

    it('answers an invalid body and an unknown id with 400', async () => {
      const res = await patch(999, { status: 'DONE', expectedStatus: 'PENDING' });

      expectError(res, 400, invalid([{ field: 'status', message: STATUS }]));
    });

    it('answers an unknown id and an invalid transition with 404', async () => {
      const res = await patch(999, { status: 'COMPLETED', expectedStatus: 'PENDING' });

      expectError(res, 404, { code: 'ORDER_NOT_FOUND', message: 'No order with id 999' });
    });

    it('answers an invalid transition on an order that is also stale with INVALID_TRANSITION', async () => {
      // Order 8 is IN_PROGRESS, so expectedStatus PENDING is stale as well as a skipped step.
      const res = await patch(8, { status: 'COMPLETED', expectedStatus: 'PENDING' });

      expectError(res, 409, INVALID_TRANSITION);
      expect(patched.repo.findById(8)).toStrictEqual(inserted(8));
    });
  });

  it('answers an authenticated DELETE /api/orders/1 with 404 NOT_FOUND (14.5)', async () => {
    const before = allStored();

    const res = await request(patched.app)
      .delete('/api/orders/1')
      .set('Authorization', `Bearer ${patched.token}`);

    expectError(res, 404, { code: 'NOT_FOUND', message: 'This endpoint does not exist' });
    expect(allStored()).toStrictEqual(before);
  });
});
