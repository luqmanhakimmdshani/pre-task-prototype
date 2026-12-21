// Opens the SQLite database (design §6.1). A file database gets its folders created and WAL
// journaling; ':memory:' opens a new private database, which the tests use.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

/** Opens the SQLite file at `path`, creating missing folders, or a new in-memory database for `':memory:'`. */
export function openDatabase(path: string): Database.Database {
  if (path === ':memory:') return new Database(path);
  // better-sqlite3 refuses a path whose folder does not exist, such as data/ in a fresh clone.
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  // The better-sqlite3 docs recommend WAL for performance. It needs a file, so ':memory:' skips it.
  db.pragma('journal_mode = WAL');
  return db;
}
