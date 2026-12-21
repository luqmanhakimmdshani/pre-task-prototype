// The Manager account and sign-in (design §6.1; requirements 1.3, 1.6, 15.6, 16.7). Only a scrypt
// hash with a fresh salt is stored. The password and its hash are never logged, returned or put in
// an error.
import { hashPassword, verifyPassword } from '../auth/password.js';
import { signToken } from '../auth/token.js';
import type { UserRepository } from '../db/user-repository.js';
import { invalidCredentials } from '../http/errors.js';

// A hash of a fixed throwaway password, made once on the first sign-in for an unknown username.
// Checking against it costs the same scrypt work as checking a real hash, so an unknown username
// takes as long to refuse as a wrong password (1.6, design §13.1).
let dummyHash: Promise<string> | undefined;

function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword('no-user-has-this-password');
  return dummyHash;
}

export class AuthService {
  private readonly users: UserRepository;
  private readonly jwtSecret: string;

  /** `jwtSecret` signs every token `login` issues; it comes from `JWT_SECRET` (16.8). */
  constructor(users: UserRepository, jwtSecret: string) {
    this.users = users;
    this.jwtSecret = jwtSecret;
  }

  /**
   * A signed token for the user with `username` when `password` matches its stored hash (1.3).
   * An unknown username and a wrong password both throw the same `INVALID_CREDENTIALS` error after
   * the same scrypt work, so neither the answer nor its timing tells them apart (1.6).
   */
  async login(username: string, password: string): Promise<string> {
    const user = this.users.findByUsername(username);
    if (user === undefined) {
      await verifyPassword(password, await getDummyHash());
      throw invalidCredentials();
    }
    if (!(await verifyPassword(password, user.passwordHash))) throw invalidCredentials();
    return signToken(user.id, this.jwtSecret);
  }

  /**
   * Makes `username` with `password` the only user: creates it, or gives the existing row a new
   * hash, and deletes any other user. Runs on every boot with the credentials from the
   * environment, so the environment always decides who can sign in (15.6, A3).
   */
  async ensureManager(username: string, password: string): Promise<void> {
    const passwordHash = await hashPassword(password);
    this.users.replaceManager(username, passwordHash);
  }
}
