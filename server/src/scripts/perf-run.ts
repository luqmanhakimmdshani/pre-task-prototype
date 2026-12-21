// Performance run, started by `npm run perf:run` after `npm run perf:seed` (design §11;
// requirements 19.1-19.3). It serves server/data/perf.db with the production app on an ephemeral
// port bound to 127.0.0.1, signs in over HTTP, warms up for 5 s, then measures GET /api/orders
// with default parameters for 20 s. autocannon reports p97.5 but not p95, so p97.5 is the bound:
// the run passes when p97.5 is under 100 ms (19.3), and exits 1 otherwise.
// The token and the password never reach the output: the autocannon options, which hold the
// token in a header, are never printed, and error lines name only a variable or an error code.
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import autocannon from 'autocannon';
import { createApp } from '../app.js';
import { systemClock } from '../clock.js';
import { ConfigError, loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';
import { runMigrations } from '../db/migrate.js';
import { OrderRepository } from '../db/order-repository.js';
import { UserRepository } from '../db/user-repository.js';
import { loadDevEnv } from '../dev-env.js';
import { AuthService } from '../services/auth-service.js';
import { OrderService } from '../services/order-service.js';

// The database perf-seed.ts writes, two levels up from server/src/scripts/. Fixed, never input.
const PERF_DB_PATH = fileURLToPath(new URL('../../data/perf.db', import.meta.url));

const HOST = '127.0.0.1';
const EXPECTED_ORDERS = 10_000;
const CONNECTIONS = 10;
const WARMUP_SECONDS = 5;
const MEASURE_SECONDS = 20;
const P97_5_BOUND_MS = 100; // 19.1, read against p97.5 per 19.3

const ERROR_CODE = /^[A-Z0-9_]+$/;

/** A failure whose message is fixed text written here, safe to print as it is. */
class PerfError extends Error {}

function failureLine(err: unknown): string {
  if (err instanceof PerfError || err instanceof ConfigError) return err.message;
  const code = err instanceof Error && 'code' in err ? err.code : undefined;
  return typeof code === 'string' && ERROR_CODE.test(code)
    ? `Performance run failed (${code})`
    : 'Performance run failed';
}

// Whether every response autocannon received was a 200, with no connection error or timeout.
function allOk(result: autocannon.Result): boolean {
  const codes = Object.keys(result.statusCodeStats ?? {});
  return (
    result.errors === 0 &&
    result.timeouts === 0 &&
    result.non2xx === 0 &&
    result['2xx'] > 0 &&
    codes.every((code) => code === '200')
  );
}

async function signIn(baseUrl: string, username: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (res.status !== 200) throw new PerfError(`Sign-in failed with status ${res.status}`);
  const body: unknown = await res.json();
  if (typeof body !== 'object' || body === null || !('token' in body)) {
    throw new PerfError('Sign-in response has no token');
  }
  const { token } = body;
  if (typeof token !== 'string') throw new PerfError('Sign-in response has no token');
  return token;
}

function ms(value: number): string {
  return `${value.toFixed(1)} ms`;
}

async function main(): Promise<void> {
  loadDevEnv(fileURLToPath(new URL('../../../', import.meta.url)));
  // A copy, so the process environment is left as it was. config.port is unused: the app listens
  // on port 0 below, which loadConfig would reject.
  const config = loadConfig({ ...process.env, DATABASE_PATH: PERF_DB_PATH });

  // openDatabase would create an empty file, and an empty table would measure nothing.
  if (!existsSync(config.databasePath)) {
    throw new PerfError('server/data/perf.db is missing; run npm run perf:seed first');
  }

  const db = openDatabase(config.databasePath);
  try {
    runMigrations(db);
    const orders = new OrderRepository(db);
    if (orders.count() < EXPECTED_ORDERS) {
      throw new PerfError('perf.db holds fewer than 10,000 orders; run npm run perf:seed first');
    }
    const app = createApp({
      config,
      authService: new AuthService(new UserRepository(db), config.jwtSecret),
      orderService: new OrderService(orders),
      clock: systemClock,
    });

    // Loopback only, on a port the OS picks. once() rejects if the server emits 'error' first.
    const server = app.listen(0, HOST);
    await once(server, 'listening');
    try {
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://${HOST}:${port}`;
      const token = await signIn(baseUrl, config.managerUsername, config.managerPassword);

      // Default list parameters: priority descending, page 1, limit 20 (19.1).
      const target = {
        url: `${baseUrl}/api/orders`,
        connections: CONNECTIONS,
        headers: { Authorization: `Bearer ${token}` },
      };

      console.log(
        `Warm-up: GET /api/orders, ${CONNECTIONS} connections, ${WARMUP_SECONDS} s (not measured)`,
      );
      const warmup = await autocannon({ ...target, duration: WARMUP_SECONDS });
      if (!allOk(warmup)) {
        throw new PerfError(
          `Warm-up got ${warmup.non2xx} non-2xx responses and ${warmup.errors} errors; expected only 200`,
        );
      }

      console.log(`Run: GET /api/orders, ${CONNECTIONS} connections, ${MEASURE_SECONDS} s`);
      const result = await autocannon({ ...target, duration: MEASURE_SECONDS });
      if (!allOk(result)) {
        throw new PerfError(
          `Run got ${result.non2xx} non-2xx responses and ${result.errors} errors; expected only 200`,
        );
      }

      const { latency } = result;
      console.log(`p50     ${ms(latency.p50)}`);
      console.log(`p90     ${ms(latency.p90)}`);
      console.log(`p97.5   ${ms(latency.p97_5)}`);
      console.log(`p99     ${ms(latency.p99)}`);
      console.log(`Req/s   ${result.requests.average.toFixed(1)} (${result['2xx']} responses)`);

      if (latency.p97_5 < P97_5_BOUND_MS) {
        console.log(`PASS: p97.5 ${ms(latency.p97_5)} is under ${P97_5_BOUND_MS} ms`);
      } else {
        console.log(`FAIL: p97.5 ${ms(latency.p97_5)} is not under ${P97_5_BOUND_MS} ms`);
        process.exitCode = 1;
      }
    } finally {
      // Keep-alive sockets from autocannon would hold close() open, so they are dropped first.
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    }
  } finally {
    db.close();
  }
}

try {
  await main();
} catch (err) {
  console.error(failureLine(err));
  process.exitCode = 1;
}
