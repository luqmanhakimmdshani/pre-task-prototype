import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type {
  CreateOrderInput,
  ErrorEnvelope,
  ListOrdersQuery,
  Order,
  OrderListResponse,
  StatusChange,
} from '@sudu/shared';
import {
  ApiError,
  changeStatus,
  configureApi,
  createOrder,
  getOrder,
  listOrders,
  login,
} from './client.js';

type FetchMock = Mock<typeof fetch>;

// A token as the session store holds it. The client sends it as given and never reads it.
const TOKEN = 'header.payload.signature';

// An Order as the API returns it (4.1).
const ORDER: Order = {
  id: 42,
  productName: 'Hydraulic pump housing',
  quantity: 1_200,
  status: 'PENDING',
  dueDate: '2026-12-28',
  createdAt: '2026-12-18T09:00:00.000Z',
  updatedAt: '2026-12-18T09:00:00.000Z',
  priority: 71,
};

// The first page the orders store asks for: every status, highest priority first, 20 a page.
const FIRST_PAGE: ListOrdersQuery = { sort: 'priority', order: 'desc', page: 1, limit: 20 };
const EMPTY_PAGE: OrderListResponse = { data: [], page: 1, limit: 20, total: 0 };

const NEW_ORDER: CreateOrderInput = {
  productName: 'Hydraulic pump housing',
  quantity: 1_200,
  dueDate: '2026-12-28',
};
const START: StatusChange = { status: 'IN_PROGRESS', expectedStatus: 'PENDING' };

// The API's answer to an order request without a valid token (design §8).
const UNAUTHORIZED: ErrorEnvelope = {
  error: { code: 'UNAUTHORIZED', message: 'Sign in to continue' },
};

// A response as the API sends it: `body` as JSON, with `status`.
function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// What the fake fetch does with a request: answer it, fail the way fetch fails when the server
// cannot be reached, or never answer.
type FakeOutcome = { respond: () => Response } | { fail: unknown } | 'never';

// Replaces fetch with a fake that settles each call with `outcome` after `delayMs` of fake time
// (0: at once). Like fetch, it rejects with the abort reason when the request is aborted first.
function stubFetch(outcome: FakeOutcome, delayMs = 0): FetchMock {
  const fake = vi.fn<typeof fetch>(
    (_input, init) =>
      new Promise<Response>((resolve, reject) => {
        const signal = init?.signal;
        if (signal) signal.addEventListener('abort', () => reject(signal.reason));
        if (outcome === 'never') return;
        const settle = () =>
          'fail' in outcome ? reject(outcome.fail) : resolve(outcome.respond());
        if (delayMs === 0) settle();
        else setTimeout(settle, delayMs);
      }),
  );
  vi.stubGlobal('fetch', fake);
  return fake;
}

// Call `n` (from 0) that the client made through `fake`, read the way the server would read it.
function sentRequest(fake: FetchMock, n = 0) {
  const call = fake.mock.calls[n];
  if (!call) throw new Error(`fetch was called ${fake.mock.calls.length} times`);
  const [input, init] = call;
  return {
    url: input,
    method: init?.method,
    headers: new Headers(init?.headers),
    body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : init?.body,
    signal: init?.signal,
  };
}

// The ApiError that `promise` rejects with. The handler is attached at once, so a rejection that
// happens while the fake clock runs is never reported as unhandled.
async function apiErrorFrom(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('Expected the request to fail, but it succeeded');
}

// Every field of an ApiError, so one assertion shows all of it.
function fieldsOf(error: ApiError) {
  return {
    kind: error.kind,
    status: error.status,
    code: error.code,
    message: error.message,
    details: error.details,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  // A root .env may set VITE_API_URL. Each test starts on the same origin unless it sets one.
  vi.stubEnv('VITE_API_URL', '');
  // The client keeps its configuration between calls; each test starts from the defaults.
  configureApi({});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('login', () => {
  it('posts the credentials as JSON to /api/auth/login and returns the parsed { token }', async () => {
    const fake = stubFetch({ respond: () => jsonResponse(200, { token: TOKEN }) });

    const result = await login({ username: 'manager', password: 'correct horse' });

    expect(result).toStrictEqual({ token: TOKEN });
    const sent = sentRequest(fake);
    expect(fake).toHaveBeenCalledTimes(1);
    expect(sent.url).toBe('/api/auth/login');
    expect(sent.method).toBe('POST');
    expect(sent.headers.get('Content-Type')).toBe('application/json');
    expect(sent.body).toStrictEqual({ username: 'manager', password: 'correct horse' });
  });

  it('sends no token, even when the session still holds one', async () => {
    configureApi({ getToken: () => TOKEN });
    const fake = stubFetch({ respond: () => jsonResponse(200, { token: 'a-new-token' }) });

    await login({ username: 'manager', password: 'correct horse' });

    expect(sentRequest(fake).headers.has('Authorization')).toBe(false);
  });

  it('sends only the username and password, whatever else the object holds', async () => {
    const fake = stubFetch({ respond: () => jsonResponse(200, { token: TOKEN }) });
    const form = { username: 'manager', password: 'correct horse', rememberMe: true };

    await login(form);

    expect(sentRequest(fake).body).toStrictEqual({
      username: 'manager',
      password: 'correct horse',
    });
  });
});

describe('listOrders', () => {
  it('gets /api/orders with every query field in the URL and the bearer token', async () => {
    configureApi({ getToken: () => TOKEN });
    const page: OrderListResponse = { data: [ORDER], page: 2, limit: 50, total: 51 };
    const fake = stubFetch({ respond: () => jsonResponse(200, page) });

    const result = await listOrders({
      status: 'IN_PROGRESS',
      sort: 'dueDate',
      order: 'asc',
      page: 2,
      limit: 50,
    });

    expect(result).toStrictEqual(page);
    const sent = sentRequest(fake);
    expect(sent.url).toBe('/api/orders?status=IN_PROGRESS&sort=dueDate&order=asc&page=2&limit=50');
    expect(sent.method).toBe('GET');
    expect(sent.headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(sent.headers.has('Content-Type')).toBe(false);
    expect(sent.body).toBeUndefined();
  });

  it('leaves status out of the URL when no status filter is set', async () => {
    const fake = stubFetch({ respond: () => jsonResponse(200, EMPTY_PAGE) });

    await listOrders(FIRST_PAGE);

    expect(sentRequest(fake).url).toBe('/api/orders?sort=priority&order=desc&page=1&limit=20');
  });

  it('builds the URL from the query fields only, whatever else the object holds', async () => {
    const fake = stubFetch({ respond: () => jsonResponse(200, EMPTY_PAGE) });
    const query = { ...FIRST_PAGE, search: 'pump&limit=100' };

    await listOrders(query);

    expect(sentRequest(fake).url).toBe('/api/orders?sort=priority&order=desc&page=1&limit=20');
  });
});

describe('getOrder', () => {
  it('gets /api/orders/:id with the bearer token and returns the parsed order', async () => {
    configureApi({ getToken: () => TOKEN });
    const fake = stubFetch({ respond: () => jsonResponse(200, ORDER) });

    const result = await getOrder(42);

    expect(result).toStrictEqual(ORDER);
    const sent = sentRequest(fake);
    expect(sent.url).toBe('/api/orders/42');
    expect(sent.method).toBe('GET');
    expect(sent.headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(sent.body).toBeUndefined();
  });
});

describe('createOrder', () => {
  it('posts the order as JSON to /api/orders with the bearer token and returns the created order', async () => {
    configureApi({ getToken: () => TOKEN });
    const fake = stubFetch({ respond: () => jsonResponse(201, ORDER) });

    const result = await createOrder(NEW_ORDER);

    expect(result).toStrictEqual(ORDER);
    const sent = sentRequest(fake);
    expect(sent.url).toBe('/api/orders');
    expect(sent.method).toBe('POST');
    expect(sent.headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(sent.headers.get('Content-Type')).toBe('application/json');
    expect(sent.body).toStrictEqual(NEW_ORDER);
  });

  it('sends only the three order fields, whatever else the object holds', async () => {
    const fake = stubFetch({ respond: () => jsonResponse(201, ORDER) });
    const form = { ...NEW_ORDER, status: 'COMPLETED', priority: 100 };

    await createOrder(form);

    expect(sentRequest(fake).body).toStrictEqual(NEW_ORDER);
  });
});

describe('changeStatus', () => {
  it('patches /api/orders/:id with the change as JSON and the bearer token and returns the updated order', async () => {
    configureApi({ getToken: () => TOKEN });
    const started: Order = {
      ...ORDER,
      status: 'IN_PROGRESS',
      updatedAt: '2026-12-18T10:30:00.000Z',
    };
    const fake = stubFetch({ respond: () => jsonResponse(200, started) });

    const result = await changeStatus(42, START);

    expect(result).toStrictEqual(started);
    const sent = sentRequest(fake);
    expect(sent.url).toBe('/api/orders/42');
    expect(sent.method).toBe('PATCH');
    expect(sent.headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(sent.headers.get('Content-Type')).toBe('application/json');
    expect(sent.body).toStrictEqual({ status: 'IN_PROGRESS', expectedStatus: 'PENDING' });
  });

  it('sends only status and expectedStatus, whatever else the object holds', async () => {
    const fake = stubFetch({ respond: () => jsonResponse(200, ORDER) });
    const change = { ...START, quantity: 5 };

    await changeStatus(42, change);

    expect(sentRequest(fake).body).toStrictEqual({
      status: 'IN_PROGRESS',
      expectedStatus: 'PENDING',
    });
  });
});

describe('the bearer token', () => {
  it.each([null, ''])('is not sent when the session holds %j', async (token) => {
    configureApi({ getToken: () => token });
    const fake = stubFetch({ respond: () => jsonResponse(200, ORDER) });

    await getOrder(42);

    expect(sentRequest(fake).headers.has('Authorization')).toBe(false);
  });

  it('is read for each request, so a sign-in after configureApi is used', async () => {
    let token: string | null = null;
    configureApi({ getToken: () => token });
    const fake = stubFetch({ respond: () => jsonResponse(200, ORDER) });

    await getOrder(42);
    token = TOKEN;
    await getOrder(42);

    expect(sentRequest(fake, 0).headers.has('Authorization')).toBe(false);
    expect(sentRequest(fake, 1).headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
  });
});

describe('a 401 answer (2.4)', () => {
  it.each([
    ['listOrders', () => listOrders(FIRST_PAGE)],
    ['getOrder', () => getOrder(42)],
    ['createOrder', () => createOrder(NEW_ORDER)],
    ['changeStatus', () => changeStatus(42, START)],
  ])('to %s calls onUnauthorized once, before it throws the http error', async (_name, call) => {
    const events: string[] = [];
    configureApi({ getToken: () => TOKEN, onUnauthorized: () => events.push('onUnauthorized') });
    stubFetch({ respond: () => jsonResponse(401, UNAUTHORIZED) });

    const error = await apiErrorFrom(call().finally(() => events.push('settled')));

    expect(events).toEqual(['onUnauthorized', 'settled']);
    expect(error).toBeInstanceOf(ApiError);
    expect(fieldsOf(error)).toStrictEqual({
      kind: 'http',
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Sign in to continue',
      details: undefined,
    });
  });

  it('to login does not call onUnauthorized, and the error carries the API message (1.9)', async () => {
    const onUnauthorized = vi.fn();
    configureApi({ getToken: () => TOKEN, onUnauthorized });
    stubFetch({
      respond: () =>
        jsonResponse(401, {
          error: { code: 'INVALID_CREDENTIALS', message: 'Username or password is incorrect' },
        }),
    });

    const error = await apiErrorFrom(login({ username: 'manager', password: 'wrong' }));

    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(fieldsOf(error)).toStrictEqual({
      kind: 'http',
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Username or password is incorrect',
      details: undefined,
    });
  });

  it('calls onUnauthorized even when the body is not an error envelope', async () => {
    const onUnauthorized = vi.fn();
    configureApi({ getToken: () => TOKEN, onUnauthorized });
    stubFetch({ respond: () => new Response('Unauthorized', { status: 401 }) });

    const error = await apiErrorFrom(getOrder(42));

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(error.kind).toBe('bad-response');
  });

  it('is the only status that calls onUnauthorized: a 409 does not', async () => {
    const onUnauthorized = vi.fn();
    configureApi({ getToken: () => TOKEN, onUnauthorized });
    stubFetch({
      respond: () =>
        jsonResponse(409, {
          error: {
            code: 'STALE_STATUS',
            message: 'The order changed since it was loaded, reload it and try again',
          },
        }),
    });

    await apiErrorFrom(changeStatus(42, START));

    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});

describe('an error envelope', () => {
  it('becomes an http error with the status, code, message and details (14.2)', async () => {
    const details = [
      { field: 'quantity', message: 'Quantity must be a whole number from 1 to 1,000,000' },
    ];
    stubFetch({
      respond: () =>
        jsonResponse(400, {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Some fields are invalid, see details',
            details,
          },
        }),
    });

    const error = await apiErrorFrom(createOrder({ ...NEW_ORDER, quantity: 0 }));

    expect(fieldsOf(error)).toStrictEqual({
      kind: 'http',
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Some fields are invalid, see details',
      details,
    });
  });

  it('keeps the code that tells a stale status from other conflicts, with no details (10.9)', async () => {
    stubFetch({
      respond: () =>
        jsonResponse(409, {
          error: {
            code: 'STALE_STATUS',
            message: 'The order changed since it was loaded, reload it and try again',
          },
        }),
    });

    const error = await apiErrorFrom(changeStatus(42, START));

    expect(fieldsOf(error)).toStrictEqual({
      kind: 'http',
      status: 409,
      code: 'STALE_STATUS',
      message: 'The order changed since it was loaded, reload it and try again',
      details: undefined,
    });
  });

  it.each([
    [409, 'BAD_REQUEST'],
    [503, 'INTERNAL_ERROR'],
  ])(
    'with a code this build does not know, answered %i, reads as the API catch-all %s',
    async (status, code) => {
      stubFetch({
        respond: () =>
          jsonResponse(status, { error: { code: 'SOMETHING_NEW', message: 'Something new' } }),
      });

      const error = await apiErrorFrom(getOrder(42));

      expect(fieldsOf(error)).toStrictEqual({
        kind: 'http',
        status,
        code,
        message: 'Something new',
        details: undefined,
      });
    },
  );
});

describe('a response body that cannot be used (7.4)', () => {
  it('has keys the client does not know stripped when it is otherwise valid', async () => {
    stubFetch({
      respond: () =>
        jsonResponse(200, {
          data: [{ ...ORDER, plant: 'North hall' }],
          page: 1,
          limit: 20,
          total: 1,
          cursor: 'next',
        }),
    });

    const result = await listOrders(FIRST_PAGE);

    expect(result).toStrictEqual({ data: [ORDER], page: 1, limit: 20, total: 1 });
  });

  it.each([
    ['an order with a priority above 100', { ...ORDER, priority: 101 }],
    ['an order without its status', { ...ORDER, status: undefined }],
    ['a list where one order was expected', [ORDER]],
  ])('fails as bad-response for a success body that is %s', async (_what, body) => {
    stubFetch({ respond: () => jsonResponse(200, body) });

    const error = await apiErrorFrom(getOrder(42));

    expect(error.kind).toBe('bad-response');
    expect(error.status).toBeUndefined();
  });

  it('fails as bad-response for a login answer without a string token', async () => {
    stubFetch({ respond: () => jsonResponse(200, { token: 42 }) });

    const error = await apiErrorFrom(login({ username: 'manager', password: 'correct horse' }));

    expect(error.kind).toBe('bad-response');
  });

  it.each([
    ['an HTML page', () => new Response('<!doctype html><title>Login</title>', { status: 200 })],
    ['empty', () => new Response(null, { status: 204 })],
  ])('fails as bad-response for a success body that is not JSON: %s', async (_what, respond) => {
    stubFetch({ respond });

    const error = await apiErrorFrom(getOrder(42));

    expect(error.kind).toBe('bad-response');
  });

  it.each([
    [
      'an HTML error page from a proxy',
      () => new Response('<h1>Bad gateway</h1>', { status: 502 }),
    ],
    ['JSON without the error key', () => jsonResponse(404, { message: 'Not found' })],
    [
      'an envelope without a message',
      () => jsonResponse(500, { error: { code: 'INTERNAL_ERROR' } }),
    ],
  ])('fails as bad-response for an error body that is %s', async (_what, respond) => {
    stubFetch({ respond });

    const error = await apiErrorFrom(getOrder(42));

    expect(error.kind).toBe('bad-response');
    expect(error.status).toBeUndefined();
    expect(error.code).toBeUndefined();
  });
});

describe('a request that gets no response', () => {
  it('fails as network when fetch rejects, keeping the fetch error as the cause', async () => {
    const failure = new TypeError('Failed to fetch');
    stubFetch({ fail: failure });

    const error = await apiErrorFrom(getOrder(42));

    expect(error.kind).toBe('network');
    expect(error.cause).toBe(failure);
  });

  it('fails as network, not timeout, when something other than the 90-second timer aborts it', async () => {
    stubFetch({ fail: new DOMException('The operation was aborted', 'AbortError') });

    const error = await apiErrorFrom(getOrder(42));

    expect(error.kind).toBe('network');
  });

  it('is aborted at 90 seconds and fails as timeout (7.3)', async () => {
    const fake = stubFetch('never');
    let settled = false;
    const failure = apiErrorFrom(
      getOrder(42).finally(() => {
        settled = true;
      }),
    );

    await vi.advanceTimersByTimeAsync(89_999);
    expect(settled).toBe(false);
    expect(sentRequest(fake).signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const error = await failure;
    expect(error.kind).toBe('timeout');
    expect(sentRequest(fake).signal?.aborted).toBe(true);
  });

  it.each([
    ['an answer', { respond: () => jsonResponse(200, ORDER) }],
    ['a network failure', { fail: new TypeError('Failed to fetch') }],
  ])('leaves no timer running once it has settled with %s', async (_what, outcome) => {
    stubFetch(outcome);

    await getOrder(42).catch(() => undefined);

    // Neither the 90-second timer nor the 3-second one outlives the request.
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the waking notice (7.2)', () => {
  it('is never started for a request answered at 2 seconds', async () => {
    const onSlowStart = vi.fn();
    const onSlowEnd = vi.fn();
    configureApi({ onSlowStart, onSlowEnd });
    stubFetch({ respond: () => jsonResponse(200, ORDER) }, 2_000);

    const result = getOrder(42);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(result).resolves.toStrictEqual(ORDER);
    await vi.advanceTimersByTimeAsync(120_000);

    expect(onSlowStart).not.toHaveBeenCalled();
    expect(onSlowEnd).not.toHaveBeenCalled();
  });

  it('starts once when a request is still waiting at 3 seconds, and ends once when it succeeds', async () => {
    const onSlowStart = vi.fn();
    const onSlowEnd = vi.fn();
    configureApi({ onSlowStart, onSlowEnd });
    stubFetch({ respond: () => jsonResponse(200, ORDER) }, 5_000);

    const result = getOrder(42);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(onSlowStart).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onSlowStart).toHaveBeenCalledTimes(1);
    expect(onSlowEnd).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2_000);
    await expect(result).resolves.toStrictEqual(ORDER);
    expect(onSlowStart).toHaveBeenCalledTimes(1);
    expect(onSlowEnd).toHaveBeenCalledTimes(1);
  });

  it('ends once when a slow request fails with an error answer', async () => {
    const onSlowStart = vi.fn();
    const onSlowEnd = vi.fn();
    configureApi({ onSlowStart, onSlowEnd });
    stubFetch(
      {
        respond: () =>
          jsonResponse(500, {
            error: {
              code: 'INTERNAL_ERROR',
              message: 'Something went wrong on the server, try again',
            },
          }),
      },
      5_000,
    );

    const failure = apiErrorFrom(getOrder(42));
    await vi.advanceTimersByTimeAsync(5_000);
    const error = await failure;

    expect(error.kind).toBe('http');
    expect(onSlowStart).toHaveBeenCalledTimes(1);
    expect(onSlowEnd).toHaveBeenCalledTimes(1);
  });

  it('ends once when a slow request times out', async () => {
    const onSlowStart = vi.fn();
    const onSlowEnd = vi.fn();
    configureApi({ onSlowStart, onSlowEnd });
    stubFetch('never');

    const failure = apiErrorFrom(getOrder(42));
    await vi.advanceTimersByTimeAsync(90_000);
    const error = await failure;

    expect(error.kind).toBe('timeout');
    expect(onSlowStart).toHaveBeenCalledTimes(1);
    expect(onSlowEnd).toHaveBeenCalledTimes(1);
  });

  it('is never started or ended for a request that fails at 1 second', async () => {
    const onSlowStart = vi.fn();
    const onSlowEnd = vi.fn();
    configureApi({ onSlowStart, onSlowEnd });
    stubFetch({ fail: new TypeError('Failed to fetch') }, 1_000);

    const failure = apiErrorFrom(getOrder(42));
    await vi.advanceTimersByTimeAsync(1_000);
    const error = await failure;
    await vi.advanceTimersByTimeAsync(120_000);

    expect(error.kind).toBe('network');
    expect(onSlowStart).not.toHaveBeenCalled();
    expect(onSlowEnd).not.toHaveBeenCalled();
  });

  it('is tracked for each request on its own', async () => {
    const onSlowStart = vi.fn();
    const onSlowEnd = vi.fn();
    configureApi({ onSlowStart, onSlowEnd });
    const answerAfter = (ms: number, response: Response) =>
      new Promise<Response>((resolve) => {
        setTimeout(() => resolve(response), ms);
      });
    // The first request answers at 5 s. The second is sent at 3.5 s, while the first is slow,
    // and answers half a second later, before it is slow itself.
    const fake = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => answerAfter(5_000, jsonResponse(200, EMPTY_PAGE)))
      .mockImplementationOnce(() => answerAfter(500, jsonResponse(200, ORDER)));
    vi.stubGlobal('fetch', fake);

    const slowResult = listOrders(FIRST_PAGE);
    await vi.advanceTimersByTimeAsync(3_500);
    expect(onSlowStart).toHaveBeenCalledTimes(1);
    const fastResult = getOrder(42);
    await vi.advanceTimersByTimeAsync(500);
    await expect(fastResult).resolves.toStrictEqual(ORDER);
    expect(onSlowEnd).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_000);
    await expect(slowResult).resolves.toStrictEqual(EMPTY_PAGE);
    expect(onSlowStart).toHaveBeenCalledTimes(1);
    expect(onSlowEnd).toHaveBeenCalledTimes(1);
  });
});

describe('configureApi', () => {
  it('replaces every option an earlier call set', async () => {
    configureApi({ baseUrl: 'https://api.example.com', getToken: () => TOKEN });
    configureApi({});
    const fake = stubFetch({ respond: () => jsonResponse(200, ORDER) });

    await getOrder(42);

    const sent = sentRequest(fake);
    expect(sent.url).toBe('/api/orders/42');
    expect(sent.headers.has('Authorization')).toBe(false);
  });
});

describe('the base URL (22.2)', () => {
  it.each([undefined, ''])(
    'is the same origin when VITE_API_URL is %j and configureApi sets none',
    async (value) => {
      vi.stubEnv('VITE_API_URL', value);
      const fake = stubFetch({ respond: () => jsonResponse(200, ORDER) });

      await getOrder(42);

      expect(sentRequest(fake).url).toBe('/api/orders/42');
    },
  );

  it('is VITE_API_URL without its trailing slash, read when the request is sent', async () => {
    configureApi({});
    vi.stubEnv('VITE_API_URL', 'https://api.example.com/');
    const fake = stubFetch({ respond: () => jsonResponse(200, ORDER) });

    await getOrder(42);

    expect(sentRequest(fake).url).toBe('https://api.example.com/api/orders/42');
  });

  it('is the configured baseUrl without a double slash', async () => {
    configureApi({ baseUrl: 'https://api.example.com/' });
    const fake = stubFetch({ respond: () => jsonResponse(200, ORDER) });

    await getOrder(42);

    expect(sentRequest(fake).url).toBe('https://api.example.com/api/orders/42');
  });

  it('is the configured baseUrl rather than VITE_API_URL when both are set', async () => {
    vi.stubEnv('VITE_API_URL', 'https://env.example.com');
    configureApi({ baseUrl: 'https://api.example.com' });
    const fake = stubFetch({ respond: () => jsonResponse(200, ORDER) });

    await getOrder(42);

    expect(sentRequest(fake).url).toBe('https://api.example.com/api/orders/42');
  });
});
