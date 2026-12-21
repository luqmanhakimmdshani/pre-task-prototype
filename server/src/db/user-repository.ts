// User storage (design §6.4; requirements 15.6, 16.6, 20.3). Code in server/src/db/ is the only
// server code that holds SQL. Every value reaches SQLite as a bound parameter, and every statement
// is prepared once, in the constructor. The table holds password hashes only, never a password.
import type Database from 'better-sqlite3';

/** A stored user. `passwordHash` is the string `hashPassword` wrote, never the password. */
export interface StoredUser {
  id: number;
  username: string;
  passwordHash: string;
}

interface Credentials {
  username: string;
  passwordHash: string;
}

export class UserRepository {
  private readonly selectByUsername: Database.Statement<{ username: string }, StoredUser>;
  private readonly replaceAll: Database.Transaction<(credentials: Credentials) => void>;

  /** Prepares every statement once. `db` must already hold the migrated `users` table. */
  constructor(db: Database.Database) {
    this.selectByUsername = db.prepare<{ username: string }, StoredUser>(
      'SELECT id, username, password_hash AS passwordHash FROM users WHERE username = @username',
    );
    const deleteOthers = db.prepare<{ username: string }>(
      'DELETE FROM users WHERE username <> @username',
    );
    // An existing row keeps its id and gets the new hash; otherwise a new row is inserted.
    const upsert = db.prepare<Credentials>(
      `INSERT INTO users (username, password_hash) VALUES (@username, @passwordHash)
       ON CONFLICT (username) DO UPDATE SET password_hash = excluded.password_hash`,
    );
    // Both writes in one transaction, so a failure leaves the users as they were.
    this.replaceAll = db.transaction(({ username, passwordHash }: Credentials) => {
      deleteOthers.run({ username });
      upsert.run({ username, passwordHash });
    });
  }

  /** The user with exactly this username, or undefined when there is none. */
  findByUsername(username: string): StoredUser | undefined {
    return this.selectByUsername.get({ username });
  }

  /**
   * Leaves exactly one user: `username` with `passwordHash`. Every other user is deleted, so the
   * environment alone decides who can sign in (A3), and an existing row with this username keeps
   * its id.
   */
  replaceManager(username: string, passwordHash: string): void {
    this.replaceAll({ username, passwordHash });
  }
}
