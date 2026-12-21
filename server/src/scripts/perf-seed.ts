// Performance seed, run by `npm run perf:seed` (design §11; requirements 19.1, 19.2). It rebuilds
// server/data/perf.db, a database used only by the performance check, with 10,000 orders and the
// Manager. The path is fixed here and never taken from argv or the environment, so the delete
// below can only ever remove that one file and its WAL siblings.
// Log lines name a variable or an error code, never a value, so no secret reaches the output.
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ORDER_STATUSES, todayUtc } from '@sudu/shared';
import type { IsoDate } from '@sudu/shared';
import { hashPassword } from '../auth/password.js';
import { ConfigError, loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';
import { runMigrations } from '../db/migrate.js';
import { OrderRepository } from '../db/order-repository.js';
import type { NewOrder } from '../db/order-repository.js';
import { UserRepository } from '../db/user-repository.js';
import { loadDevEnv } from '../dev-env.js';

/** The performance database, server/data/perf.db, two levels up from server/src/scripts/. */
const PERF_DB_PATH = fileURLToPath(new URL('../../data/perf.db', import.meta.url));

const ORDER_COUNT = 10_000;
// A fixed seed, so every run draws the same sequence and the same spread of orders.
const SEED = 0x5d_00_42;
const DAY_MS = 86_400_000;
const MAX_QUANTITY = 1_000_000;
const DUE_MIN_DAYS = -30;
const DUE_MAX_DAYS = 120;
const CREATED_MAX_DAYS_AGO = 180;

const PRODUCTS = [
  'Hex bolt M8 x 40',
  'Flange gasket DN50',
  'Bearing housing 6205',
  'Gear shaft 20 mm',
  'Hydraulic hose 3/8 in',
  'Aluminium bracket L-60',
  'Steel enclosure IP65',
  'Drive pulley 120 mm',
  'Control panel PCB rev C',
  'Pump impeller 150 mm',
  'Copper busbar 10 x 40',
  'Valve body 1 in',
] as const;

const ERROR_CODE = /^[A-Z0-9_]+$/;

// mulberry32: a small 32-bit PRNG, returning floats in [0, 1). Same seed, same sequence.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// A whole number from min to max, both included.
function intBetween(random: () => number, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

// The date `days` after `day`, in UTC, as seed.ts computes it.
function addDays(day: IsoDate, days: number): IsoDate {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const date = Number(day.slice(8, 10));
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/** The 10,000 orders: every status, quantities 1 to 1,000,000, due dates -30 to +120 days. */
function buildOrders(now: Date): NewOrder[] {
  const random = mulberry32(SEED);
  const today = todayUtc(now);
  const nowMs = now.getTime();
  const rows: NewOrder[] = [];
  for (let i = 0; i < ORDER_COUNT; i++) {
    // Cycling through the statuses gives each one about a third of the rows.
    const status = ORDER_STATUSES[i % ORDER_STATUSES.length] ?? 'PENDING';
    // Log-uniform, so small, medium and large runs all appear and the volume part varies.
    const quantity = Math.min(MAX_QUANTITY, Math.max(1, Math.floor(10 ** (random() * 6))));
    const product = PRODUCTS[intBetween(random, 0, PRODUCTS.length - 1)] ?? PRODUCTS[0];
    const createdMs = nowMs - Math.floor(random() * CREATED_MAX_DAYS_AGO * DAY_MS);
    // A pending order was never changed; a started or completed one changed between then and now.
    const updatedMs =
      status === 'PENDING' ? createdMs : createdMs + Math.floor(random() * (nowMs - createdMs));
    rows.push({
      productName: `${product} batch ${i + 1}`,
      quantity,
      status,
      dueDate: addDays(today, intBetween(random, DUE_MIN_DAYS, DUE_MAX_DAYS)),
      createdAt: new Date(createdMs).toISOString(),
      updatedAt: new Date(updatedMs).toISOString(),
    });
  }
  return rows;
}

function failureLine(err: unknown): string {
  if (err instanceof ConfigError) return err.message; // names the variable, never the value
  const code = err instanceof Error && 'code' in err ? err.code : undefined;
  return typeof code === 'string' && ERROR_CODE.test(code)
    ? `Performance seed failed (${code})`
    : 'Performance seed failed';
}

async function main(): Promise<void> {
  try {
    loadDevEnv(fileURLToPath(new URL('../../../', import.meta.url)));
    const config = loadConfig(process.env);

    // A fresh file every run. force: a missing file is not an error.
    for (const suffix of ['', '-wal', '-shm']) rmSync(PERF_DB_PATH + suffix, { force: true });

    const db = openDatabase(PERF_DB_PATH);
    try {
      runMigrations(db);
      const rows = buildOrders(new Date());
      new OrderRepository(db).insertMany(rows); // one transaction
      new UserRepository(db).replaceManager(
        config.managerUsername,
        await hashPassword(config.managerPassword),
      );
      console.log(`Seeded ${rows.length.toLocaleString('en-US')} orders into ${PERF_DB_PATH}`);
    } finally {
      db.close();
    }
  } catch (err) {
    console.error(failureLine(err));
    process.exitCode = 1;
  }
}

await main();
