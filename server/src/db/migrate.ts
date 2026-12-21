// Forward-only schema migrations (design §7.2; requirements 15.1, 15.2). Each file in
// server/migrations/ runs once, in version order, in one transaction with the row that records it,
// so a failed migration leaves neither its changes nor its row. A file must not hold BEGIN or
// COMMIT, because the runner already wraps it in a transaction.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';

// server/migrations/. This file runs as server/src/db/migrate.ts in dev and tests and as
// server/dist/db/migrate.js in production, two levels below server/ either way.
const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));

// A four-digit version, an underscore, then a lowercase name, such as 0001_init.sql.
const FILE_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

interface MigrationFile {
  version: number;
  name: string;
}

// The migration files in `dir`, in version order. Throws on a name that does not match FILE_NAME
// and on two files with the same version. Every version has four digits, so sorted names are in
// version order and files with the same version sit next to each other. Sorting also makes a
// folder give the same error on every file system.
function readMigrationFiles(dir: string): MigrationFile[] {
  const files: MigrationFile[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!FILE_NAME.test(name)) {
      throw new Error(
        `Migration file name ${JSON.stringify(name)} must match ${FILE_NAME}, such as 0002_add_index.sql`,
      );
    }
    const version = Number(name.slice(0, 4));
    const previous = files.at(-1);
    if (previous?.version === version) {
      throw new Error(
        `Migration files ${JSON.stringify(previous.name)} and ${JSON.stringify(name)} both have version ${version}`,
      );
    }
    files.push({ version, name });
  }
  return files;
}

/**
 * Applies, in version order, every migration in `dir` that `schema_migrations` does not list yet,
 * and never changes a row already there. `dir` is server/migrations/ unless a test passes its own.
 */
export function runMigrations(db: Database.Database, dir: string = MIGRATIONS_DIR): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT    NOT NULL,
      applied_at TEXT    NOT NULL
    ) STRICT
  `);
  // Every file is checked before the first one runs.
  const files = readMigrationFiles(dir);
  const applied = new Set(
    db.prepare<[], number>('SELECT version FROM schema_migrations').pluck().all(),
  );
  const record = db.prepare<MigrationFile & { appliedAt: string }>(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (@version, @name, @appliedAt)',
  );
  const apply = db.transaction((file: MigrationFile, sql: string) => {
    db.exec(sql);
    record.run({ ...file, appliedAt: new Date().toISOString() });
  });
  for (const file of files) {
    if (!applied.has(file.version)) apply(file, readFileSync(join(dir, file.name), 'utf8'));
  }
}
