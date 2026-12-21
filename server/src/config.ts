// Server settings, read once from the environment at start-up (design §6.1; requirements 16.2,
// 16.3, 16.5, 16.8, 16.9). Errors name the variable and never hold its value, so logs cannot leak it.
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>;

/** The environment variables the server reads. Every other variable is ignored. */
type ConfigVariable =
  | 'JWT_SECRET'
  | 'MANAGER_USERNAME'
  | 'MANAGER_PASSWORD'
  | 'CORS_ORIGIN'
  | 'DATABASE_PATH'
  | 'PORT'
  | 'TRUST_PROXY_HOPS';

/** Server settings, checked and normalised by `loadConfig`. */
export interface Config {
  /** HS256 signing secret of at least 32 characters. */
  jwtSecret: string;
  /** Username of the single Manager account. */
  managerUsername: string;
  /** Password of the Manager account; the server stores only its scrypt hash. */
  managerPassword: string;
  /** The one frontend origin allowed cross-origin, such as `https://orders.example.com`. */
  corsOrigin: string | undefined;
  /** Absolute path of the SQLite file, or `:memory:`. */
  databasePath: string;
  /** TCP port the API listens on, from 1 to 65535. */
  port: number;
  /** Proxy hops Express trusts in `X-Forwarded-For`; 0 trusts none. */
  trustProxyHops: number;
}

/** A missing or invalid environment variable. It names the variable and never holds its value. */
export class ConfigError extends Error {
  readonly variable: ConfigVariable;

  constructor(variable: ConfigVariable) {
    super(`Missing or invalid environment variable: ${variable}`);
    this.name = 'ConfigError';
    this.variable = variable;
  }
}

// The server/ folder. This file runs as server/src/config.ts in dev and tests and as
// server/dist/config.js in production, one level below server/ either way.
const SERVER_DIR = fileURLToPath(new URL('../', import.meta.url));

const MIN_JWT_SECRET_LENGTH = 32;
// Digits only, so "1.5", "-1", "1e3", "0x50" and " 1" are not read as numbers.
const WHOLE_NUMBER = /^\d+$/;

// The value of `name`, with an empty string counted as unset. Nothing is trimmed.
function read(env: Env, name: ConfigVariable): string | undefined {
  const value = env[name];
  return value === undefined || value === '' ? undefined : value;
}

function required(env: Env, name: ConfigVariable): string {
  const value = read(env, name);
  if (value === undefined) throw new ConfigError(name);
  return value;
}

function wholeNumber(
  env: Env,
  name: ConfigVariable,
  range: { fallback: number; min: number; max: number },
): number {
  const value = read(env, name);
  if (value === undefined) return range.fallback;
  const n = Number(value);
  if (!WHOLE_NUMBER.test(value) || n < range.min || n > range.max) throw new ConfigError(name);
  return n;
}

function corsOrigin(env: Env): string | undefined {
  const value = read(env, 'CORS_ORIGIN');
  if (value === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // The parser's error holds the input, so it is dropped instead of kept as the cause.
    throw new ConfigError('CORS_ORIGIN');
  }
  // Other schemes have the opaque origin "null", which any sandboxed page can send.
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ConfigError('CORS_ORIGIN');
  return url.origin;
}

function databasePath(env: Env): string {
  const value = read(env, 'DATABASE_PATH') ?? 'data/orders.db';
  if (value === ':memory:' || isAbsolute(value)) return value;
  return resolve(SERVER_DIR, value);
}

/** Reads and checks the server settings. Throws a `ConfigError` for the first bad variable. */
export function loadConfig(env: Env): Config {
  const jwtSecret = required(env, 'JWT_SECRET');
  if (jwtSecret.length < MIN_JWT_SECRET_LENGTH) throw new ConfigError('JWT_SECRET');
  return {
    jwtSecret,
    managerUsername: required(env, 'MANAGER_USERNAME'),
    managerPassword: required(env, 'MANAGER_PASSWORD'),
    corsOrigin: corsOrigin(env),
    databasePath: databasePath(env),
    // Port 0 would make Node pick a random free port, so the range starts at 1.
    port: wholeNumber(env, 'PORT', { fallback: 3000, min: 1, max: 65_535 }),
    trustProxyHops: wholeNumber(env, 'TRUST_PROXY_HOPS', {
      fallback: 0,
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
    }),
  };
}
