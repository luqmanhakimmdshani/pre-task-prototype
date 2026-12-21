// POST /api/auth/login and its rate limit, through the real app on an in-memory database (design
// §6.1, §6.2 step 5, §8, §13.3, §14.1; requirements 1.3-1.6, 2.3, 14.2, 14.3, 14.7, 16.4, 16.5).
import { errorEnvelopeSchema, loginResponseSchema } from '@sudu/shared';
import type { ErrorEnvelope } from '@sudu/shared';
import type Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { fixedClock } from '../clock.js';
import type { Config } from '../config.js';
import { openDatabase } from '../db/database.js';
import { runMigrations } from '../db/migrate.js';
import { OrderRepository } from '../db/order-repository.js';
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

const MANAGER = { username: testConfig.managerUsername, password: testConfig.managerPassword };
const WRONG_PASSWORD = { username: MANAGER.username, password: 'not-the-password' };

const INVALID_CREDENTIALS = {
  code: 'INVALID_CREDENTIALS',
  message: 'Username or password is incorrect',
};
const RATE_LIMITED = {
  code: 'RATE_LIMITED',
  message: 'Too many failed sign-in attempts, try again in 15 minutes',
};

let db: Database.Database;
let authService: AuthService;
let orderService: OrderService;
let managerId: number;

// One database and Manager for the file, built the way index.ts builds them (design §14.1).
beforeAll(async () => {
  db = openDatabase(':memory:');
  runMigrations(db);
  const users = new UserRepository(db);
  authService = new AuthService(users, testConfig.jwtSecret);
  orderService = new OrderService(new OrderRepository(db));
  await authService.ensureManager(testConfig.managerUsername, testConfig.managerPassword);
  const manager = users.findByUsername(testConfig.managerUsername);
  if (manager === undefined) throw new Error('ensureManager stored no Manager');
  managerId = manager.id;
});

afterAll(() => {
  db.close();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// A new app, so each test starts with a fresh sign-in limiter.
function appWith(overrides: Partial<Config> = {}) {
  return createApp({
    config: { ...testConfig, ...overrides },
    authService,
    orderService,
    clock: fixedClock('2026-12-18T09:00:00.000Z'),
  });
}

type App = ReturnType<typeof appWith>;

function login(app: App, body: object, forwardedFor?: string) {
  const req = request(app).post('/api/auth/login');
  if (forwardedFor !== undefined) req.set('X-Forwarded-For', forwardedFor);
  return req.send(body);
}

// `count` failed sign-ins with a wrong password, each answered 401 as it should be. They run at
// once: each is counted when it arrives, and scrypt runs on several threads, so this is faster.
async function failSignIns(app: App, count: number, forwardedFor?: string): Promise<void> {
  const replies = await Promise.all(
    Array.from({ length: count }, () => login(app, WRONG_PASSWORD, forwardedFor)),
  );
  expect(replies.map((res) => res.status)).toStrictEqual(Array<number>(count).fill(401));
}

interface Reply {
  status: number;
  type: string;
  body: unknown;
}

// One error response in the 14.1 envelope and nothing else.
function expectError(res: Reply, status: number, error: ErrorEnvelope['error']): void {
  expect(res.status).toBe(status);
  expect(res.type).toBe('application/json');
  expect(errorEnvelopeSchema.safeParse(res.body)).toMatchObject({ success: true });
  expect(res.body).toStrictEqual({ error });
}

describe('POST /api/auth/login', { timeout: 30_000 }, () => {
  describe('valid credentials', () => {
    it('returns 200 { token } to a request without an Authorization header (1.3, 2.3)', async () => {
      const res = await request(appWith()).post('/api/auth/login').send(MANAGER);

      expect(res.status).toBe(200);
      expect(res.type).toBe('application/json');
      expect(loginResponseSchema.safeParse(res.body)).toMatchObject({ success: true });
      expect(Object.keys(res.body as object)).toStrictEqual(['token']);
    });

    it('issues an HS256 token for the Manager that expires 8 hours after it was issued (1.3)', async () => {
      const res = await login(appWith(), MANAGER);
      const { token } = loginResponseSchema.parse(res.body);

      const decoded = jwt.decode(token, { complete: true });
      expect(decoded?.header.alg).toBe('HS256');
      const payload = decoded?.payload;
      if (typeof payload !== 'object' || payload === undefined) throw new Error('no payload');
      expect(payload.sub).toBe(String(managerId));
      expect(Number(payload.exp) - Number(payload.iat)).toBe(8 * 60 * 60);
      expect(() =>
        jwt.verify(token, testConfig.jwtSecret, { algorithms: ['HS256'] }),
      ).not.toThrow();
    });

    it('puts only sub, iat and exp in the token, so no password or hash travels in it (1.4)', async () => {
      const res = await login(appWith(), MANAGER);
      const { token } = loginResponseSchema.parse(res.body);

      const payload = jwt.decode(token);
      expect(payload).toBeTypeOf('object');
      expect(Object.keys(payload as object).sort()).toStrictEqual(['exp', 'iat', 'sub']);
    });
  });

  describe('invalid bodies (1.5, 14.2)', () => {
    const BOTH_MISSING = [
      { field: 'username', message: 'Enter your username' },
      { field: 'password', message: 'Enter your password' },
    ];

    it('answers a request with no body with 400 VALIDATION_ERROR naming both fields', async () => {
      const res = await request(appWith()).post('/api/auth/login');

      expectError(res, 400, {
        code: 'VALIDATION_ERROR',
        message: 'Some fields are invalid, see details',
        details: BOTH_MISSING,
      });
    });

    it.each([
      ['an empty object', {}, BOTH_MISSING],
      [
        'an empty username',
        { username: '', password: MANAGER.password },
        [{ field: 'username', message: 'Enter your username' }],
      ],
      [
        'an empty password',
        { username: MANAGER.username, password: '' },
        [{ field: 'password', message: 'Enter your password' }],
      ],
      [
        'a username that is not a string',
        { username: 42, password: MANAGER.password },
        [{ field: 'username', message: 'Enter your username' }],
      ],
      [
        'a password that is not a string',
        { username: MANAGER.username, password: ['x'] },
        [{ field: 'password', message: 'Enter your password' }],
      ],
      [
        'an unknown field',
        { ...MANAGER, role: 'admin' },
        [{ field: 'role', message: 'Unknown field' }],
      ],
    ])(
      'answers %s with 400 VALIDATION_ERROR and the field details',
      async (_name, body, details) => {
        const res = await login(appWith(), body);

        expectError(res, 400, {
          code: 'VALIDATION_ERROR',
          message: 'Some fields are invalid, see details',
          details,
        });
      },
    );

    it('answers malformed JSON with 400 VALIDATION_ERROR (design §8 parse-error row)', async () => {
      const res = await request(appWith())
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"username":');

      expectError(res, 400, {
        code: 'VALIDATION_ERROR',
        message: 'The request body is not valid JSON',
        details: [{ field: 'body', message: 'Body must be valid JSON' }],
      });
    });
  });

  describe('wrong credentials (1.6, 14.3)', () => {
    it('answers an unknown username with 401 INVALID_CREDENTIALS', async () => {
      const res = await login(appWith(), { username: 'nobody', password: MANAGER.password });

      expectError(res, 401, INVALID_CREDENTIALS);
    });

    it('answers a wrong password with the same 401 body as an unknown username', async () => {
      const app = appWith();
      const unknownUser = await login(app, { username: 'nobody', password: 'not-the-password' });
      const wrongPassword = await login(app, WRONG_PASSWORD);

      expectError(wrongPassword, 401, INVALID_CREDENTIALS);
      expect(wrongPassword.body).toStrictEqual(unknownUser.body);
    });
  });

  describe('rate limit (14.7, 16.4)', () => {
    it('answers the 11th attempt after 10 failures with 429 RATE_LIMITED, even with the right password', async () => {
      const app = appWith();
      await failSignIns(app, 10);

      const res = await login(app, MANAGER);

      expectError(res, 429, RATE_LIMITED);
      expect(res.headers['ratelimit']).toMatch(/r=0/);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('lets the 10th failed attempt through', async () => {
      const app = appWith();
      await failSignIns(app, 9);

      const res = await login(app, WRONG_PASSWORD);

      expectError(res, 401, INVALID_CREDENTIALS);
    });

    it('counts malformed and invalid bodies as failed attempts', async () => {
      const app = appWith();
      for (let i = 0; i < 5; i++) {
        const malformed = await request(app)
          .post('/api/auth/login')
          .set('Content-Type', 'application/json')
          .send('{');
        expect(malformed.status).toBe(400);
        const invalid = await login(app, {});
        expect(invalid.status).toBe(400);
      }

      const res = await login(app, MANAGER);

      expectError(res, 429, RATE_LIMITED);
    });

    it('does not count successful sign-ins against the limit', async () => {
      const app = appWith();
      // 18 attempts in all, so the 11th would get 429 if the 9 successes counted.
      for (let i = 0; i < 9; i++) {
        const failed = await login(app, WRONG_PASSWORD);
        expect(failed.status, `failed attempt ${i + 1}`).toBe(401);
        const succeeded = await login(app, MANAGER);
        expect(succeeded.status, `sign-in after failure ${i + 1}`).toBe(200);
      }
      const tenthFailure = await login(app, WRONG_PASSWORD);
      expectError(tenthFailure, 401, INVALID_CREDENTIALS);

      const res = await login(app, MANAGER);

      expectError(res, 429, RATE_LIMITED);
    });

    it('counts down the minutes left and lets attempts through once the window ends', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-18T09:00:00.000Z'));
      const app = appWith();
      await failSignIns(app, 10);

      vi.setSystemTime(new Date('2026-12-18T09:10:30.000Z'));
      const blocked = await login(app, MANAGER);
      expectError(blocked, 429, {
        code: 'RATE_LIMITED',
        message: 'Too many failed sign-in attempts, try again in 5 minutes',
      });

      vi.setSystemTime(new Date('2026-12-18T09:14:59.000Z'));
      const lastSecond = await login(app, MANAGER);
      expectError(lastSecond, 429, {
        code: 'RATE_LIMITED',
        message: 'Too many failed sign-in attempts, try again in 1 minute',
      });

      vi.setSystemTime(new Date('2026-12-18T09:15:00.000Z'));
      const allowed = await login(app, MANAGER);
      expect(allowed.status).toBe(200);
    });

    it('gives each app its own limiter', async () => {
      const first = appWith();
      await failSignIns(first, 10);

      const res = await login(appWith(), MANAGER);

      expect(res.status).toBe(200);
    });
  });

  describe('client address behind a proxy (16.5, design §13.3)', () => {
    it('with TRUST_PROXY_HOPS=1, gives two X-Forwarded-For addresses 10 attempts each', async () => {
      const app = appWith({ trustProxyHops: 1 });
      await failSignIns(app, 10, '203.0.113.10');
      await failSignIns(app, 10, '203.0.113.20');

      const first = await login(app, MANAGER, '203.0.113.10');
      const second = await login(app, MANAGER, '203.0.113.20');

      expectError(first, 429, RATE_LIMITED);
      expectError(second, 429, RATE_LIMITED);
    });

    it('with TRUST_PROXY_HOPS=0, ignores X-Forwarded-For, so a spoofed address is still blocked', async () => {
      // express-rate-limit warns once that the header is set while no proxy is trusted.
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const app = appWith({ trustProxyHops: 0 });
      await failSignIns(app, 10, '203.0.113.10');

      const res = await login(app, MANAGER, '198.51.100.99');

      expectError(res, 429, RATE_LIMITED);
    });
  });
});
