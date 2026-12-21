// The Express app and its middleware order (design §6.2). The order is part of the security
// design: each step runs before the steps that depend on it. index.ts and the API tests both build
// the app here, so tests run the same stack as production.
import cors from 'cors';
import express from 'express';
import type { Express } from 'express';
import helmet from 'helmet';
import type { Clock } from './clock.js';
import type { Config } from './config.js';
import { createAuthRouter } from './http/auth-routes.js';
import { errorHandler } from './http/error-handler.js';
import { notFound } from './http/errors.js';
import { createLoginRateLimiter } from './http/login-rate-limit.js';
import { createOrderRouter } from './http/order-routes.js';
import { createRequireAuth } from './http/require-auth.js';
import type { AuthService } from './services/auth-service.js';
import type { OrderService } from './services/order-service.js';

/** What the app needs from outside. */
export interface AppDeps {
  config: Config;
  /** Signs the Manager in (design §6.1). */
  authService: AuthService;
  /** Reads and changes orders (design §6.1). */
  orderService: OrderService;
  /** The request clock. Each route reads it once per request (design §4.1). */
  clock: Clock;
}

/** Builds a new app. It shares no state with any other app, so each test file gets its own. */
export function createApp(deps: AppDeps): Express {
  const { config, authService, orderService, clock } = deps;
  const app = express();

  // 1. Behind Render's proxy, read the client address from X-Forwarded-For. Locally no proxy is
  //    trusted, so a spoofed header changes nothing (16.5, design §13.3).
  app.set('trust proxy', config.trustProxyHops > 0 ? config.trustProxyHops : false);

  // 2. Security headers on every response, errors and 404s included (16.1).
  app.use(helmet());

  // 3. Cross-origin calls only from the configured frontend, none when it is unset (16.2, 16.3).
  //    In a list, the origin is sent back only to a request whose Origin header matches it. A bare
  //    string would make cors send it to every caller, whatever its origin.
  app.use(cors({ origin: config.corsOrigin === undefined ? false : [config.corsOrigin] }));

  // 4. The health check, open without a token (2.3, 22.1).
  app.get('/api/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  // 5. Sign-in, open without a token (2.3). The limiter runs before the body parser, so a blocked
  //    address costs no parsing (16.4). A new limiter per app keeps each app's counters apart.
  app.use(
    '/api/auth',
    createLoginRateLimiter(),
    express.json({ limit: '10kb' }),
    createAuthRouter(authService),
  );

  // 6. Orders, only with a valid token (2.1, 2.2). The token check runs before the body parser, so
  //    a request with no token and a broken or oversized body still gets 401 (14.10).
  app.use(
    '/api/orders',
    createRequireAuth(config.jwtSecret),
    express.json({ limit: '10kb' }),
    createOrderRouter({ orders: orderService, clock }),
  );

  // 7. Any path or method not served above (14.5).
  app.use((_req, _res, next) => {
    next(notFound());
  });

  // 8. Every error becomes the FR-16 envelope (design §8).
  app.use(errorHandler);

  return app;
}
