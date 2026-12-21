import { inspect } from 'node:util';
import { errorEnvelopeSchema } from '@sudu/shared';
import type { ErrorEnvelope } from '@sudu/shared';
import express from 'express';
import type { Request, Response } from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { signToken } from '../auth/token.js';
import { fixedClock } from '../clock.js';
import type { Config } from '../config.js';
import { openDatabase } from '../db/database.js';
import { runMigrations } from '../db/migrate.js';
import { OrderRepository } from '../db/order-repository.js';
import { UserRepository } from '../db/user-repository.js';
import { AuthService } from '../services/auth-service.js';
import { OrderService } from '../services/order-service.js';
import { errorHandler } from './error-handler.js';
import {
  AppError,
  internalError,
  invalidCredentials,
  invalidTransition,
  notFound,
  orderNotFound,
  rateLimited,
  staleStatus,
  unauthorized,
  validationError,
} from './errors.js';

const ORIGIN = 'https://orders.example.com';

// Placeholder settings. Of these, only corsOrigin and trustProxyHops shape the app so far.
const testConfig: Config = {
  jwtSecret: 'test-only-jwt-secret-0123456789abcdef',
  managerUsername: 'manager',
  managerPassword: 'test-password',
  corsOrigin: ORIGIN,
  databasePath: ':memory:',
  port: 3000,
  trustProxyHops: 0,
};

// An empty users table: no test signs in against it (auth.test.ts covers that), so no scrypt runs.
const db = openDatabase(':memory:');
runMigrations(db);
const authService = new AuthService(new UserRepository(db), testConfig.jwtSecret);
const orderService = new OrderService(new OrderRepository(db));

afterAll(() => {
  db.close();
});

// The API app with testConfig plus one test's overrides, at the design §14.1 test instant.
function appWith(overrides: Partial<Config> = {}) {
  return createApp({
    config: { ...testConfig, ...overrides },
    authService,
    orderService,
    clock: fixedClock('2026-12-18T09:00:00.000Z'),
  });
}

// The parts of a Supertest response that expectError reads.
interface Reply {
  status: number;
  type: string;
  body: unknown;
}

// One error response (14.1): the status, a JSON body that matches errorEnvelopeSchema, and a body
// of exactly `{ error }`, so nothing else, such as a stack or SQL, travels with it (14.11).
function expectError(res: Reply, status: number, error: ErrorEnvelope['error']): void {
  expect(res.status).toBe(status);
  expect(res.type).toBe('application/json');
  expect(errorEnvelopeSchema.safeParse(res.body)).toMatchObject({ success: true });
  expect(res.body).toStrictEqual({ error });
}

// An app whose every request fails with `err`, answered by errorHandler alone.
function appThrowing(err: unknown) {
  const app = express();
  app.use(() => {
    throw err;
  });
  app.use(errorHandler);
  return app;
}

// An app that parses JSON bodies the way the API routers will (design §6.2 steps 5 and 6), with
// errorHandler behind it. It lives only in this file, so createApp gains no test-only route.
function jsonApp() {
  const app = express();
  app.post('/echo', express.json({ limit: '10kb' }), (_req, res) => {
    res.status(204).end();
  });
  app.get('/items/:id', (_req, res) => {
    res.status(204).end();
  });
  app.use(errorHandler);
  return app;
}

const NOT_FOUND = { code: 'NOT_FOUND', message: 'This endpoint does not exist' };
const BAD_REQUEST = { code: 'BAD_REQUEST', message: 'The request could not be processed' };
const UNSUPPORTED = {
  code: 'UNSUPPORTED_MEDIA_TYPE',
  message: 'The request body encoding is not supported',
};
const INTERNAL = {
  code: 'INTERNAL_ERROR',
  message: 'Something went wrong on the server, try again',
};

describe('GET /api/health', () => {
  it('returns 200 { ok: true } to a request without a token (2.3, 22.1)', async () => {
    const res = await request(appWith()).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.type).toBe('application/json');
    expect(res.body).toStrictEqual({ ok: true });
  });
});

describe('paths and methods the API does not serve (14.5)', () => {
  it('answer GET /api/nope with 404 NOT_FOUND in the envelope', async () => {
    const res = await request(appWith()).get('/api/nope');

    expectError(res, 404, { code: 'NOT_FOUND', message: 'This endpoint does not exist' });
  });

  it.each([
    ['get', '/'],
    ['post', '/api/health'],
    ['delete', '/api/health'],
  ] as const)('answer %s %s with 404 NOT_FOUND', async (method, path) => {
    const res = await request(appWith())[method](path);

    expectError(res, 404, NOT_FOUND);
  });
});

describe('security headers (16.1)', () => {
  it.each([
    ['/api/health', 200],
    ['/api/nope', 404],
  ])('come from helmet on GET %s, answered %i', async (path, status) => {
    const res = await request(appWith()).get(path);

    expect(res.status).toBe(status);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('CORS with CORS_ORIGIN set (16.2)', () => {
  it('allows the configured origin', async () => {
    const res = await request(appWith()).get('/api/health').set('Origin', ORIGIN);

    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(res.headers['vary']).toContain('Origin');
  });

  it('lets the configured origin read an error response too', async () => {
    const res = await request(appWith()).get('/api/nope').set('Origin', ORIGIN);

    expect(res.status).toBe(404);
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
  });

  it.each([
    'https://evil.example',
    'http://orders.example.com',
    'https://orders.example.com:8443',
    'https://orders.example.com.evil.example',
    'null',
  ])('sends no Access-Control-Allow-Origin to the origin %s', async (origin) => {
    const res = await request(appWith()).get('/api/health').set('Origin', origin);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('sends no Access-Control-Allow-Origin to a request without an Origin header', async () => {
    const res = await request(appWith()).get('/api/health');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  // A preflight carries no token, so it must be answered before any route that checks one.
  it('answers a preflight from the configured origin with 204, before any route', async () => {
    const res = await request(appWith())
      .options('/api/orders/1')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'authorization,content-type');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(res.headers['access-control-allow-methods']).toContain('PATCH');
    expect(res.headers['access-control-allow-headers']).toBe('authorization,content-type');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('gives a preflight from another origin no Access-Control-Allow-Origin', async () => {
    const res = await request(appWith())
      .options('/api/orders/1')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'PATCH');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('CORS with CORS_ORIGIN unset (16.3)', () => {
  it('sends no Access-Control-Allow-Origin to a request without an Origin header', async () => {
    const res = await request(appWith({ corsOrigin: undefined })).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('sends none to the frontend origin either, so no origin is allowed', async () => {
    const res = await request(appWith({ corsOrigin: undefined }))
      .get('/api/health')
      .set('Origin', ORIGIN);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers no preflight', async () => {
    const res = await request(appWith({ corsOrigin: undefined }))
      .options('/api/health')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'GET');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-methods']).toBeUndefined();
  });
});

describe('trust proxy (16.5, design §13.3)', () => {
  it('trusts no proxy when TRUST_PROXY_HOPS is 0, so X-Forwarded-For changes nothing', () => {
    expect(appWith({ trustProxyHops: 0 }).get('trust proxy')).toBe(false);
  });

  it('trusts the configured number of proxy hops', () => {
    expect(appWith({ trustProxyHops: 1 }).get('trust proxy')).toBe(1);
  });
});

describe('errorHandler', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('AppError', () => {
    it('is answered with its status, code and message', async () => {
      const res = await request(appThrowing(orderNotFound(42))).get('/api/orders/42');

      expectError(res, 404, { code: 'ORDER_NOT_FOUND', message: 'No order with id 42' });
    });

    it('is answered with its details when it is a VALIDATION_ERROR (14.2)', async () => {
      const details = [
        { field: 'quantity', message: 'Quantity must be a whole number from 1 to 1,000,000' },
        { field: 'dueDate', message: 'Enter a due date' },
      ];

      const res = await request(appThrowing(validationError(details))).post('/api/orders');

      expectError(res, 400, {
        code: 'VALIDATION_ERROR',
        message: 'Some fields are invalid, see details',
        details,
      });
    });

    it('is answered without details for any other code', async () => {
      const err = new AppError(409, 'STALE_STATUS', 'Stale', [{ field: 'status', message: 'x' }]);

      const res = await request(appThrowing(err)).patch('/api/orders/1');

      expectError(res, 409, { code: 'STALE_STATUS', message: 'Stale' });
    });

    it('reaches the handler from a rejected async handler, with no wrapper', async () => {
      const app = express();
      app.use(async () => {
        throw staleStatus();
      });
      app.use(errorHandler);

      const res = await request(app).patch('/api/orders/1');

      expectError(res, 409, {
        code: 'STALE_STATUS',
        message: 'The order changed since it was loaded, reload it and try again',
      });
    });

    it('is not logged', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await request(appThrowing(unauthorized())).get('/api/orders');

      expect(log).not.toHaveBeenCalled();
    });
  });

  describe('body-parser errors', () => {
    it('lets valid JSON through, so the cases below test the handler and not the parser', async () => {
      const res = await request(jsonApp()).post('/echo').send({ productName: 'Gearbox shaft' });

      expect(res.status).toBe(204);
    });

    it('answers malformed JSON with 400 VALIDATION_ERROR and a body detail (14.2)', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const res = await request(jsonApp())
        .post('/echo')
        .set('Content-Type', 'application/json')
        .send('{"username":"manager","password":"planted-password"');

      expectError(res, 400, {
        code: 'VALIDATION_ERROR',
        message: 'The request body is not valid JSON',
        details: [{ field: 'body', message: 'Body must be valid JSON' }],
      });
      // body-parser keeps the raw body on its error: none of it is echoed back or logged (16.10).
      expect(res.text).not.toContain('planted-password');
      expect(log).not.toHaveBeenCalled();
    });

    it('answers a body over 10 kB with 413 PAYLOAD_TOO_LARGE (14.9)', async () => {
      const res = await request(jsonApp())
        .post('/echo')
        .send({ productName: 'x'.repeat(10 * 1024) });

      expectError(res, 413, {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'The request body is larger than 10 kB',
      });
    });

    it('answers an unsupported charset with 415 UNSUPPORTED_MEDIA_TYPE (14.9)', async () => {
      const res = await request(jsonApp())
        .post('/echo')
        .set('Content-Type', 'application/json; charset=latin1')
        .send('{}');

      expectError(res, 415, UNSUPPORTED);
    });

    it('answers an unsupported content encoding with 415 UNSUPPORTED_MEDIA_TYPE', async () => {
      const res = await request(jsonApp())
        .post('/echo')
        .set('Content-Type', 'application/json')
        .set('Content-Encoding', 'compress')
        .send('{}');

      expectError(res, 415, UNSUPPORTED);
    });
  });

  describe('other errors that carry a 4xx status (14.9)', () => {
    it('answers a path parameter Express cannot decode with 400 BAD_REQUEST', async () => {
      const res = await request(jsonApp()).get('/items/%E0%A4%A');

      expectError(res, 400, BAD_REQUEST);
      expect(res.text).not.toContain('decode');
    });

    it('keeps the status of any other 4xx error, but not its message', async () => {
      const err = Object.assign(new Error('teapot internals'), { status: 418 });

      const res = await request(appThrowing(err)).get('/');

      expectError(res, 418, BAD_REQUEST);
    });

    it('answers any error with status 415 with UNSUPPORTED_MEDIA_TYPE', async () => {
      const err = Object.assign(new Error('media internals'), { status: 415 });

      const res = await request(appThrowing(err)).get('/');

      expectError(res, 415, UNSUPPORTED);
    });

    it('does not log them', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await request(jsonApp()).get('/items/%E0%A4%A');

      expect(log).not.toHaveBeenCalled();
    });
  });

  describe('unexpected errors (14.8)', () => {
    it('are answered with 500 INTERNAL_ERROR and the generic message only (14.11)', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const failure = new Error('SQLITE_ERROR: no such table: orders in D:\\srv\\data\\orders.db');

      const res = await request(appThrowing(failure)).get('/api/orders');

      expectError(res, 500, INTERNAL);
      expect(res.text).not.toContain('SQLITE_ERROR');
      expect(res.text).not.toContain('orders.db');
      expect(res.text).not.toMatch(/\bat .+:\d+:\d+/);
    });

    it('are logged once with the method, the path and the error with its stack', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const failure = new Error('database is locked');

      await request(appThrowing(failure)).get('/api/orders?page=2');

      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith('Unhandled error', {
        method: 'GET',
        path: '/api/orders',
        error: failure,
      });
      // console.error prints its arguments with util.inspect, which shows an Error's stack.
      expect(inspect(log.mock.calls[0])).toMatch(/Error: database is locked\n\s+at /);
    });

    it('are logged without the body, headers, query string, token or password (16.10)', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const failure = new Error('database is locked');
      const app = express();
      app.post('/api/auth/login', express.json({ limit: '10kb' }), () => {
        throw failure;
      });
      app.use(errorHandler);

      const res = await request(app)
        .post('/api/auth/login?session=planted-query-value')
        .set('Authorization', 'Bearer planted.bearer.token')
        .set('Cookie', 'sid=planted-cookie')
        .send({ username: 'planted-username', password: 'planted-password' });

      expectError(res, 500, INTERNAL);
      expect(log).toHaveBeenCalledWith('Unhandled error', {
        method: 'POST',
        path: '/api/auth/login',
        error: failure,
      });
      const logged = inspect(log.mock.calls, { depth: null });
      for (const planted of [
        'planted-query-value',
        'planted.bearer.token',
        'planted-cookie',
        'planted-username',
        'planted-password',
      ]) {
        expect(logged).not.toContain(planted);
      }
    });

    it.each([
      ['a 5xx status', Object.assign(new Error('upstream down'), { status: 503 })],
      ['a status that is not a whole number', Object.assign(new Error('odd'), { status: 404.5 })],
      ['a status written as a string', Object.assign(new Error('odd'), { status: '404' })],
      ['nothing but a thrown string', 'plain string failure'],
    ])('include an error with %s: 500, and logged', async (_label, err) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const res = await request(appThrowing(err)).get('/');

      expectError(res, 500, INTERNAL);
      expect(log).toHaveBeenCalledWith('Unhandled error', { method: 'GET', path: '/', error: err });
    });
  });

  it('hands the error to Express when the response has already started', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const err = new Error('failed after the headers were sent');
    const next = vi.fn();
    // A started response: if the handler tried to answer, calling status() on it would throw.
    const res = { headersSent: true } as Response;

    errorHandler(err, {} as Request, res, next);

    expect(next).toHaveBeenCalledWith(err);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('a closed database, through the real stack (14.1, 14.8, 14.11, 16.10, design §14.1)', () => {
  // A private stack, so closing its database leaves the shared `db` above open for other tests.
  const closedDb = openDatabase(':memory:');
  runMigrations(closedDb);
  const users = new UserRepository(closedDb);
  const failingAuth = new AuthService(users, testConfig.jwtSecret);
  const app = createApp({
    config: testConfig,
    authService: failingAuth,
    orderService: new OrderService(new OrderRepository(closedDb)),
    clock: fixedClock('2026-12-18T09:00:00.000Z'),
  });
  const loginBody = { username: testConfig.managerUsername, password: testConfig.managerPassword };
  let token = '';

  beforeAll(async () => {
    // A real manager, so both requests below would succeed if the database were open.
    await failingAuth.ensureManager(testConfig.managerUsername, testConfig.managerPassword);
    const manager = users.findByUsername(testConfig.managerUsername);
    token = signToken(manager?.id ?? 0, testConfig.jwtSecret);
    closedDb.close();
  });

  afterAll(() => {
    if (closedDb.open) closedDb.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // The response is the generic envelope and holds nothing about the failure (14.8, 14.11).
  function expectGeneric500(res: Reply & { text: string }, internalMessage: string): void {
    expectError(res, 500, INTERNAL);
    for (const leak of [
      'SQL',
      'at ',
      '.ts:',
      'node_modules',
      'SqliteError',
      'closed',
      'stack',
      testConfig.databasePath,
      internalMessage,
    ]) {
      expect(res.text).not.toContain(leak);
    }
  }

  // One log entry: the label, then method, path and the error with its stack, and no other
  // request data (14.8). Every argument, hidden properties included, is free of secrets (16.10).
  function expectOneCleanLog(calls: unknown[][], method: string, path: string): Error {
    expect(calls).toHaveLength(1);
    expect(calls[0]).toStrictEqual(['Unhandled error', { method, path, error: expect.any(Error) }]);
    const { error } = calls[0]?.[1] as { error: Error };
    expect(error.stack).toEqual(expect.any(String));
    expect(error.stack).toMatch(/\n\s+at /);
    const logged = inspect(calls, { depth: null, showHidden: true });
    for (const secret of [
      token,
      testConfig.managerPassword,
      JSON.stringify(loginBody),
      'Authorization',
      'authorization',
      'Bearer',
      testConfig.jwtSecret,
      `'${testConfig.managerUsername}'`,
      'username',
    ]) {
      expect(logged).not.toContain(secret);
    }
    return error;
  }

  it('answers an authenticated GET /api/orders with 500 and logs it cleanly', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const res = await request(app).get('/api/orders').set('Authorization', `Bearer ${token}`);

    const error = expectOneCleanLog(log.mock.calls, 'GET', '/api/orders');
    expectGeneric500(res, error.message);
  });

  it('answers POST /api/auth/login with the test password with 500 and logs it cleanly', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const res = await request(app).post('/api/auth/login').send(loginBody);

    const error = expectOneCleanLog(log.mock.calls, 'POST', '/api/auth/login');
    expectGeneric500(res, error.message);
  });
});

describe('error constructors (design §8)', () => {
  it.each([
    {
      name: 'validationError',
      err: validationError([{ field: 'quantity', message: 'Quantity must be a whole number' }]),
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Some fields are invalid, see details',
    },
    {
      name: 'unauthorized',
      err: unauthorized(),
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Sign in to continue',
    },
    {
      name: 'invalidCredentials',
      err: invalidCredentials(),
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Username or password is incorrect',
    },
    {
      name: 'orderNotFound',
      err: orderNotFound(42),
      status: 404,
      code: 'ORDER_NOT_FOUND',
      message: 'No order with id 42',
    },
    {
      name: 'notFound',
      err: notFound(),
      status: 404,
      code: 'NOT_FOUND',
      message: 'This endpoint does not exist',
    },
    {
      name: 'invalidTransition',
      err: invalidTransition(),
      status: 409,
      code: 'INVALID_TRANSITION',
      message: 'Orders only move forward: PENDING to IN_PROGRESS to COMPLETED',
    },
    {
      name: 'staleStatus',
      err: staleStatus(),
      status: 409,
      code: 'STALE_STATUS',
      message: 'The order changed since it was loaded, reload it and try again',
    },
    {
      name: 'rateLimited',
      err: rateLimited(15),
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Too many failed sign-in attempts, try again in 15 minutes',
    },
    {
      name: 'internalError',
      err: internalError(),
      status: 500,
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong on the server, try again',
    },
  ])('$name gives $status $code', ({ err, status, code, message }) => {
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ status, code, message });
  });

  it('validationError keeps the field errors as its details', () => {
    const details = [{ field: 'dueDate', message: 'Enter a due date' }];

    expect(validationError(details).details).toStrictEqual(details);
  });

  it.each([
    [1, 'try again in 1 minute'],
    [2, 'try again in 2 minutes'],
    [14.2, 'try again in 15 minutes'],
    [0.4, 'try again in 1 minute'],
    [0, 'try again in 1 minute'],
    [Number.NaN, 'try again in 1 minute'],
  ])('rateLimited(%d) rounds up to whole minutes, at least 1: %s', (minutes, tail) => {
    expect(rateLimited(minutes).message).toBe(`Too many failed sign-in attempts, ${tail}`);
  });

  it('AppError is an Error named AppError, with no details unless given', () => {
    const err = new AppError(404, 'NOT_FOUND', 'This endpoint does not exist');

    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('AppError');
    expect(err.details).toBeUndefined();
  });
});
