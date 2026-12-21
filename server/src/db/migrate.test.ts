import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORDER_STATUSES } from '@sudu/shared';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { openDatabase } from './database.js';
import { runMigrations } from './migrate.js';

type Db = Database.Database;
type SqliteError = InstanceType<typeof Database.SqliteError>;

// The columns a test writes to orders. id, created_at and updated_at come from their defaults.
interface OrderRow {
  productName: string;
  quantity: number;
  status: string;
  dueDate: string;
}

interface MigrationRow {
  version: number;
  name: string;
  appliedAt: string;
}

const VALID_ORDER: OrderRow = {
  productName: 'Hydraulic pump housing',
  quantity: 1200,
  status: 'PENDING',
  dueDate: '2026-12-28',
};

// server/migrations/, found from this file's place in server/src/db/, as migrate.ts finds it.
const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));

// YYYY-MM-DDTHH:MM:SS.sssZ, the timestamp format the API returns (requirement 4.1).
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// A new in-memory database with no tables, closed when the test ends.
function newDatabase(): Db {
  const db = openDatabase(':memory:');
  onTestFinished(() => {
    db.close();
  });
  return db;
}

// A new in-memory database with every file in server/migrations/ applied.
function migratedDatabase(): Db {
  const db = newDatabase();
  runMigrations(db);
  return db;
}

// A new folder in the system temp folder, removed when the test ends.
function tempFolder(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

// A migrations folder holding `files`, a map from file name to SQL.
function migrationsFolder(files: Record<string, string>): string {
  const dir = tempFolder('sudu-migrations-');
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return dir;
}

function insertOrder(db: Db, row: OrderRow): void {
  db.prepare<OrderRow>(
    `INSERT INTO orders (product_name, quantity, status, due_date)
     VALUES (@productName, @quantity, @status, @dueDate)`,
  ).run(row);
}

function storedOrders(db: Db): OrderRow[] {
  return db
    .prepare<[], OrderRow>(
      `SELECT product_name AS productName, quantity, status, due_date AS dueDate
       FROM orders ORDER BY id`,
    )
    .all();
}

function countOrders(db: Db): number | undefined {
  return db.prepare<[], number>('SELECT COUNT(*) FROM orders').pluck().get();
}

function tableNames(db: Db): string[] {
  return db
    .prepare<[], string>(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    )
    .pluck()
    .all();
}

function columnNames(db: Db, table: string): string[] {
  return db
    .prepare<[string], string>('SELECT name FROM pragma_table_info(?) ORDER BY cid')
    .pluck()
    .all(table);
}

function indexColumns(db: Db, index: string): string[] {
  return db
    .prepare<[string], string>('SELECT name FROM pragma_index_info(?) ORDER BY seqno')
    .pluck()
    .all(index);
}

function migrationRows(db: Db): MigrationRow[] {
  return db
    .prepare<[], MigrationRow>(
      'SELECT version, name, applied_at AS appliedAt FROM schema_migrations ORDER BY version',
    )
    .all();
}

// The SqliteError that `fn` throws. Fails the test if it throws nothing.
function sqliteErrorFrom(fn: () => unknown): SqliteError {
  try {
    fn();
  } catch (err) {
    if (err instanceof Database.SqliteError) return err;
    throw err;
  }
  return expect.unreachable('SQLite accepted the write');
}

describe('openDatabase', () => {
  it('opens :memory: as a new in-memory database', () => {
    const db = newDatabase();

    expect(db.memory).toBe(true);
    expect(db.pragma('journal_mode', { simple: true })).toBe('memory');
  });

  it('creates the missing folders of a file path and turns on WAL', () => {
    const folder = join(tempFolder('sudu-db-'), 'nested', 'data');

    const db = openDatabase(join(folder, 'orders.db'));
    onTestFinished(() => {
      db.close();
    });

    expect(existsSync(folder)).toBe(true);
    expect(db.memory).toBe(false);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
  });
});

describe('the schema built by runMigrations', () => {
  it('creates the orders, users and schema_migrations tables', () => {
    const db = migratedDatabase();

    expect(tableNames(db)).toEqual(['orders', 'schema_migrations', 'users']);
  });

  it('makes all three tables STRICT', () => {
    const db = migratedDatabase();

    expect(
      db
        .prepare(
          `SELECT name, strict FROM pragma_table_list
           WHERE schema = 'main' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
        )
        .all(),
    ).toEqual([
      { name: 'orders', strict: 1 },
      { name: 'schema_migrations', strict: 1 },
      { name: 'users', strict: 1 },
    ]);
  });

  it('gives orders seven columns and no priority column', () => {
    const db = migratedDatabase();

    expect(db.pragma('table_info(orders)')).toMatchObject([
      { name: 'id', type: 'INTEGER', pk: 1 },
      { name: 'product_name', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'quantity', type: 'INTEGER', notnull: 1, pk: 0 },
      { name: 'status', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'due_date', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'created_at', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'updated_at', type: 'TEXT', notnull: 1, pk: 0 },
    ]);
    expect(columnNames(db, 'orders')).not.toContain('priority');
  });

  it('gives users an id, a username and a password_hash', () => {
    const db = migratedDatabase();

    expect(db.pragma('table_info(users)')).toMatchObject([
      { name: 'id', type: 'INTEGER', pk: 1 },
      { name: 'username', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'password_hash', type: 'TEXT', notnull: 1, pk: 0 },
    ]);
  });

  it('indexes orders on (status, due_date) and on (created_at)', () => {
    const db = migratedDatabase();
    const indexes = db
      .prepare<[], string>(
        `SELECT name FROM sqlite_master
         WHERE type = 'index' AND tbl_name = 'orders' ORDER BY name`,
      )
      .pluck()
      .all();

    expect(indexes).toEqual(['idx_orders_created', 'idx_orders_status_due']);
    expect(indexColumns(db, 'idx_orders_status_due')).toEqual(['status', 'due_date']);
    expect(indexColumns(db, 'idx_orders_created')).toEqual(['created_at']);
  });

  it('has one unique index on users, over username alone', () => {
    const db = migratedDatabase();
    const uniqueIndexes = db
      .prepare<[], string>(`SELECT name FROM pragma_index_list('users') WHERE "unique" = 1`)
      .pluck()
      .all();

    expect(uniqueIndexes.map((index) => indexColumns(db, index))).toEqual([['username']]);
  });

  it('defaults status to PENDING and both timestamps to ISO 8601 UTC ending in Z', () => {
    const db = migratedDatabase();
    db.prepare(
      `INSERT INTO orders (product_name, quantity, due_date)
       VALUES ('Gearbox output shaft', 40, '2027-01-05')`,
    ).run();

    expect(
      db
        .prepare('SELECT status, created_at AS createdAt, updated_at AS updatedAt FROM orders')
        .get(),
    ).toEqual({
      status: 'PENDING',
      createdAt: expect.stringMatching(ISO_TIMESTAMP),
      updatedAt: expect.stringMatching(ISO_TIMESTAMP),
    });
  });

  it('numbers orders from 1 and never reuses the id of a deleted row', () => {
    const db = migratedDatabase();
    insertOrder(db, VALID_ORDER);
    insertOrder(db, VALID_ORDER);
    db.prepare('DELETE FROM orders WHERE id = 2').run();

    insertOrder(db, VALID_ORDER);

    expect(db.prepare<[], number>('SELECT id FROM orders ORDER BY id').pluck().all()).toEqual([
      1, 3,
    ]);
  });
});

describe('the schema constraints, a second layer behind validation', () => {
  it.each<{ label: string; row: OrderRow }>([
    { label: 'a valid order', row: VALID_ORDER },
    { label: 'a product name of 1 character', row: { ...VALID_ORDER, productName: 'A' } },
    {
      label: 'a product name of 120 characters',
      row: { ...VALID_ORDER, productName: 'a'.repeat(120) },
    },
    { label: 'a quantity of 1', row: { ...VALID_ORDER, quantity: 1 } },
    {
      label: 'the leap day 2028-02-29 as due date',
      row: { ...VALID_ORDER, dueDate: '2028-02-29' },
    },
  ])('accepts $label and stores it unchanged', ({ row }) => {
    const db = migratedDatabase();

    insertOrder(db, row);

    expect(storedOrders(db)).toEqual([row]);
  });

  it.each(ORDER_STATUSES)('accepts the shared status %s', (status) => {
    const db = migratedDatabase();

    insertOrder(db, { ...VALID_ORDER, status });

    expect(storedOrders(db)).toEqual([{ ...VALID_ORDER, status }]);
  });

  it.each<{ label: string; row: OrderRow }>([
    { label: 'a product name of 0 characters', row: { ...VALID_ORDER, productName: '' } },
    {
      label: 'a product name of 121 characters',
      row: { ...VALID_ORDER, productName: 'a'.repeat(121) },
    },
    { label: 'a quantity of 0', row: { ...VALID_ORDER, quantity: 0 } },
    { label: 'the unknown status DONE', row: { ...VALID_ORDER, status: 'DONE' } },
    {
      label: 'the nonexistent due date 2026-02-30',
      row: { ...VALID_ORDER, dueDate: '2026-02-30' },
    },
    { label: 'a due date that is not a date', row: { ...VALID_ORDER, dueDate: 'next week' } },
  ])('rejects $label with a failed CHECK and writes no row', ({ row }) => {
    const db = migratedDatabase();

    expect(sqliteErrorFrom(() => insertOrder(db, row)).code).toBe('SQLITE_CONSTRAINT_CHECK');
    expect(countOrders(db)).toBe(0);
  });

  it('rejects a quantity of 12.5, which a STRICT INTEGER column cannot hold', () => {
    const db = migratedDatabase();

    expect(sqliteErrorFrom(() => insertOrder(db, { ...VALID_ORDER, quantity: 12.5 })).code).toBe(
      'SQLITE_CONSTRAINT_DATATYPE',
    );
    expect(countOrders(db)).toBe(0);
  });

  it('rejects a second user with the same username', () => {
    const db = migratedDatabase();
    const addManager = db.prepare(
      `INSERT INTO users (username, password_hash) VALUES ('manager', 'scrypt$hash')`,
    );
    addManager.run();

    expect(sqliteErrorFrom(() => addManager.run()).code).toBe('SQLITE_CONSTRAINT_UNIQUE');
    expect(db.prepare<[], number>('SELECT COUNT(*) FROM users').pluck().get()).toBe(1);
  });
});

describe('runMigrations', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('records 0001_init.sql as version 1, stamped with the time of the run', () => {
    vi.setSystemTime('2026-12-18T09:00:00.000Z');

    const db = migratedDatabase();

    expect(migrationRows(db)).toContainEqual({
      version: 1,
      name: '0001_init.sql',
      appliedAt: '2026-12-18T09:00:00.000Z',
    });
  });

  it('applies nothing on a second run: one row per file, every timestamp unchanged', () => {
    vi.setSystemTime('2026-12-18T09:00:00.000Z');
    const db = migratedDatabase();
    const firstRun = migrationRows(db);
    vi.setSystemTime('2026-12-19T09:00:00.000Z');

    runMigrations(db);

    expect(migrationRows(db)).toEqual(firstRun);
    expect(firstRun.map((row) => row.name)).toEqual(readdirSync(MIGRATIONS_DIR).sort());
  });

  it('applies a file added after an earlier run and leaves the earlier row as it was', () => {
    const db = newDatabase();
    const dir = migrationsFolder({ '0001_first.sql': 'CREATE TABLE first (x INTEGER) STRICT;' });
    vi.setSystemTime('2026-12-18T09:00:00.000Z');
    runMigrations(db, dir);
    writeFileSync(join(dir, '0002_second.sql'), 'CREATE TABLE second (x INTEGER) STRICT;');
    vi.setSystemTime('2026-12-19T09:00:00.000Z');

    runMigrations(db, dir);

    expect(migrationRows(db)).toEqual([
      { version: 1, name: '0001_first.sql', appliedAt: '2026-12-18T09:00:00.000Z' },
      { version: 2, name: '0002_second.sql', appliedAt: '2026-12-19T09:00:00.000Z' },
    ]);
    expect(tableNames(db)).toEqual(['first', 'schema_migrations', 'second']);
  });

  it('applies the files in version order', () => {
    const db = newDatabase();
    // Written neither in version order nor in its reverse, so a missing sort shows up on file
    // systems that list files in write order or in reverse write order.
    const dir = migrationsFolder({
      '0002_add_flange.sql': "INSERT INTO parts (name) VALUES ('flange');",
      '0010_add_bolt.sql': "INSERT INTO parts (name) VALUES ('bolt');",
      '0001_create_parts.sql': 'CREATE TABLE parts (name TEXT NOT NULL) STRICT;',
    });

    runMigrations(db, dir);

    expect(migrationRows(db).map((row) => row.version)).toEqual([1, 2, 10]);
    expect(db.prepare<[], string>('SELECT name FROM parts ORDER BY rowid').pluck().all()).toEqual([
      'flange',
      'bolt',
    ]);
  });

  it('rolls back a failing migration with its row and keeps the migrations before it', () => {
    const db = newDatabase();
    const dir = migrationsFolder({
      '0001_first.sql': 'CREATE TABLE first (x INTEGER) STRICT;',
      '0002_broken.sql': 'CREATE TABLE second (x INTEGER) STRICT; INSERT INTO missing VALUES (1);',
    });

    expect(() => runMigrations(db, dir)).toThrow('no such table: missing');
    expect(migrationRows(db).map((row) => row.name)).toEqual(['0001_first.sql']);
    expect(tableNames(db)).toEqual(['first', 'schema_migrations']);
  });

  it.each([
    '1_init.sql',
    '0002-add-index.sql',
    '0002_Add_index.sql',
    '0002_add_index.SQL',
    '0002_add_index.sql.bak',
    'README.md',
  ])('refuses the file name %j before applying any migration', (name) => {
    const db = newDatabase();
    const dir = migrationsFolder({
      '0001_first.sql': 'CREATE TABLE first (x INTEGER) STRICT;',
      [name]: 'SELECT 1;',
    });

    expect(() => runMigrations(db, dir)).toThrow(`Migration file name ${JSON.stringify(name)}`);
    expect(tableNames(db)).not.toContain('first');
  });

  it('refuses two files with the same version before applying any migration', () => {
    const db = newDatabase();
    const dir = migrationsFolder({
      '0001_first.sql': 'CREATE TABLE first (x INTEGER) STRICT;',
      '0002_add_index.sql': 'SELECT 1;',
      '0002_add_column.sql': 'SELECT 1;',
    });

    expect(() => runMigrations(db, dir)).toThrow(
      'Migration files "0002_add_column.sql" and "0002_add_index.sql" both have version 2',
    );
    expect(tableNames(db)).not.toContain('first');
  });
});
