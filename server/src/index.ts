// Production entry, run by `npm start` (design §6.1; requirements 15.1, 15.4–15.6, 16.9). It reads
// only the real environment, never an env file. The boot steps run in order, and the server listens
// only after every one succeeds, so no request reaches an unmigrated or unseeded database.
// Log lines name a variable or an error code, never a value, so no secret reaches the logs (16.10).
import { systemClock } from './clock.js';
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { runMigrations } from './db/migrate.js';
import { OrderRepository } from './db/order-repository.js';
import { UserRepository } from './db/user-repository.js';
import { seedOrdersIfEmpty } from './seed.js';
import { AuthService } from './services/auth-service.js';
import { OrderService } from './services/order-service.js';

// A fixed identifier such as EADDRINUSE or SQLITE_CANTOPEN. The message and the stack are left out,
// since they can hold a file path or an input value.
const ERROR_CODE = /^[A-Z0-9_]+$/;

function failureLine(err: unknown): string {
  const code = err instanceof Error && 'code' in err ? err.code : undefined;
  return typeof code === 'string' && ERROR_CODE.test(code)
    ? `Server failed to start (${code})`
    : 'Server failed to start';
}

function fail(line: string): void {
  console.error(line);
  process.exitCode = 1;
}

async function main(): Promise<void> {
  try {
    const config = loadConfig(process.env);

    const db = openDatabase(config.databasePath);
    runMigrations(db); // 15.1
    const orders = new OrderRepository(db);
    const users = new UserRepository(db);
    seedOrdersIfEmpty(orders, systemClock.snapshot()); // 15.4, 15.5

    const authService = new AuthService(users, config.jwtSecret);
    await authService.ensureManager(config.managerUsername, config.managerPassword); // 15.6

    const app = createApp({
      config,
      authService,
      orderService: new OrderService(orders),
      clock: systemClock,
    });
    // Express 5 passes a listen error, such as a port in use, to this callback.
    app.listen(config.port, (err?: Error) => {
      if (err) fail(failureLine(err));
      else console.log(`API listening on port ${config.port}`);
    });
  } catch (err) {
    // A ConfigError message names the variable and never holds its value (16.9).
    fail(err instanceof ConfigError ? err.message : failureLine(err));
  }
}

// Top-level await, so dev.ts's import resolves only after the boot steps have run.
await main();
