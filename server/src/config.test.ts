import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

type Env = Record<string, string | undefined>;

// The server/ folder, found from this file's own place in server/src/.
const serverDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// A valid environment holding the three required variables, plus one test's overrides.
function envWith(overrides: Env): Env {
  return {
    JWT_SECRET: 's'.repeat(48),
    MANAGER_USERNAME: 'manager',
    MANAGER_PASSWORD: 'test-password',
    ...overrides,
  };
}

// The ConfigError that loadConfig throws for `env`. Fails the test if it throws nothing.
function configErrorFor(env: Env): ConfigError {
  try {
    loadConfig(env);
  } catch (err) {
    if (err instanceof ConfigError) return err;
    throw err;
  }
  return expect.unreachable('loadConfig accepted the environment');
}

describe('loadConfig', () => {
  it('returns every setting, with the defaults for the optional variables', () => {
    expect(loadConfig(envWith({}))).toStrictEqual({
      jwtSecret: 's'.repeat(48),
      managerUsername: 'manager',
      managerPassword: 'test-password',
      corsOrigin: undefined,
      databasePath: join(serverDir, 'data', 'orders.db'),
      port: 3000,
      trustProxyHops: 0,
    });
  });

  it('reads every optional variable when it is set', () => {
    const env = envWith({
      CORS_ORIGIN: 'https://orders.example.com',
      DATABASE_PATH: ':memory:',
      PORT: '8080',
      TRUST_PROXY_HOPS: '1',
    });

    expect(loadConfig(env)).toStrictEqual({
      jwtSecret: 's'.repeat(48),
      managerUsername: 'manager',
      managerPassword: 'test-password',
      corsOrigin: 'https://orders.example.com',
      databasePath: ':memory:',
      port: 8080,
      trustProxyHops: 1,
    });
  });

  it('returns only its seven settings and ignores other variables such as VITE_API_URL', () => {
    const config = loadConfig(envWith({ VITE_API_URL: 'https://api.example.com', NODE_ENV: 'x' }));

    expect(Object.keys(config).sort()).toEqual([
      'corsOrigin',
      'databasePath',
      'jwtSecret',
      'managerPassword',
      'managerUsername',
      'port',
      'trustProxyHops',
    ]);
  });
});

describe('JWT_SECRET', () => {
  it('is required', () => {
    expect(configErrorFor(envWith({ JWT_SECRET: undefined })).variable).toBe('JWT_SECRET');
  });

  it('counts an empty value as missing', () => {
    expect(configErrorFor(envWith({ JWT_SECRET: '' })).variable).toBe('JWT_SECRET');
  });

  it('rejects a secret of 31 characters', () => {
    expect(configErrorFor(envWith({ JWT_SECRET: 's'.repeat(31) })).variable).toBe('JWT_SECRET');
  });

  it('accepts a secret of exactly 32 characters', () => {
    expect(loadConfig(envWith({ JWT_SECRET: 's'.repeat(32) })).jwtSecret).toBe('s'.repeat(32));
  });
});

describe.each(['MANAGER_USERNAME', 'MANAGER_PASSWORD'])('%s', (variable) => {
  it('is required', () => {
    expect(configErrorFor(envWith({ [variable]: undefined })).variable).toBe(variable);
  });

  it('counts an empty value as missing', () => {
    expect(configErrorFor(envWith({ [variable]: '' })).variable).toBe(variable);
  });
});

describe('manager credentials', () => {
  it('are kept exactly as set, spaces included, since nothing is trimmed', () => {
    const config = loadConfig(
      envWith({ MANAGER_USERNAME: ' manager ', MANAGER_PASSWORD: ' pa ss ' }),
    );

    expect(config.managerUsername).toBe(' manager ');
    expect(config.managerPassword).toBe(' pa ss ');
  });
});

describe('CORS_ORIGIN', () => {
  it('is undefined when unset, so no origin is allowed', () => {
    expect(loadConfig(envWith({})).corsOrigin).toBeUndefined();
  });

  it('counts an empty value as unset, as in .env.example', () => {
    expect(loadConfig(envWith({ CORS_ORIGIN: '' })).corsOrigin).toBeUndefined();
  });

  it('normalises https://Example.com/path to the origin https://example.com', () => {
    expect(loadConfig(envWith({ CORS_ORIGIN: 'https://Example.com/path' })).corsOrigin).toBe(
      'https://example.com',
    );
  });

  it('keeps a port that is not the default for the scheme', () => {
    expect(loadConfig(envWith({ CORS_ORIGIN: 'http://localhost:5173/' })).corsOrigin).toBe(
      'http://localhost:5173',
    );
  });

  it.each(['example.com', 'not a url', '*', 'https://'])('rejects %j, which is not a URL', (v) => {
    expect(configErrorFor(envWith({ CORS_ORIGIN: v })).variable).toBe('CORS_ORIGIN');
  });

  // These parse as URLs, but their origin is the opaque "null" or not a web page's origin.
  it.each(['localhost:5173', 'file:///srv/app', 'ftp://example.com'])(
    'rejects %j, whose scheme is not http or https',
    (v) => {
      expect(configErrorFor(envWith({ CORS_ORIGIN: v })).variable).toBe('CORS_ORIGIN');
    },
  );
});

describe('DATABASE_PATH', () => {
  it('defaults to data/orders.db in the server folder', () => {
    expect(loadConfig(envWith({})).databasePath).toBe(join(serverDir, 'data', 'orders.db'));
  });

  it('counts an empty value as unset and uses the default', () => {
    expect(loadConfig(envWith({ DATABASE_PATH: '' })).databasePath).toBe(
      join(serverDir, 'data', 'orders.db'),
    );
  });

  it('resolves against the server folder, whatever the working directory is', () => {
    const cwd = process.cwd();
    process.chdir(resolve(serverDir, '..'));
    try {
      expect(loadConfig(envWith({})).databasePath).toBe(join(serverDir, 'data', 'orders.db'));
    } finally {
      process.chdir(cwd);
    }
  });

  it('resolves a relative path that is set against the server folder', () => {
    expect(loadConfig(envWith({ DATABASE_PATH: 'tmp/test.db' })).databasePath).toBe(
      join(serverDir, 'tmp', 'test.db'),
    );
  });

  it('keeps an absolute path exactly as set, without normalising it', () => {
    const absolute = [tmpdir(), 'sudu', '..', 'orders.db'].join(sep);

    expect(loadConfig(envWith({ DATABASE_PATH: absolute })).databasePath).toBe(absolute);
  });

  it('keeps :memory: as it is, so SQLite opens an in-memory database', () => {
    expect(loadConfig(envWith({ DATABASE_PATH: ':memory:' })).databasePath).toBe(':memory:');
  });
});

describe('PORT', () => {
  it('defaults to 3000', () => {
    expect(loadConfig(envWith({})).port).toBe(3000);
  });

  it('counts an empty value as unset and uses the default', () => {
    expect(loadConfig(envWith({ PORT: '' })).port).toBe(3000);
  });

  it.each([
    ['1', 1],
    ['8080', 8080],
    ['65535', 65535],
  ])('reads %j as %i', (v, expected) => {
    expect(loadConfig(envWith({ PORT: v })).port).toBe(expected);
  });

  it.each(['0', '65536', '-1', '80.5', '1e3', '0x50', 'abc', ' ', ' 3000', '3000 '])(
    'rejects %j, which is not a whole number from 1 to 65535',
    (v) => {
      expect(configErrorFor(envWith({ PORT: v })).variable).toBe('PORT');
    },
  );
});

describe('TRUST_PROXY_HOPS', () => {
  it('defaults to 0, so X-Forwarded-For is not trusted', () => {
    expect(loadConfig(envWith({})).trustProxyHops).toBe(0);
  });

  it('counts an empty value as unset and uses the default', () => {
    expect(loadConfig(envWith({ TRUST_PROXY_HOPS: '' })).trustProxyHops).toBe(0);
  });

  it.each([
    ['0', 0],
    ['1', 1],
    ['2', 2],
  ])('reads %j as %i', (v, expected) => {
    expect(loadConfig(envWith({ TRUST_PROXY_HOPS: v })).trustProxyHops).toBe(expected);
  });

  it.each(['1.5', '-1', 'abc', '1e1', ' 1', '9007199254740993'])(
    'rejects %j, which is not a whole number of 0 or more',
    (v) => {
      expect(configErrorFor(envWith({ TRUST_PROXY_HOPS: v })).variable).toBe('TRUST_PROXY_HOPS');
    },
  );
});

describe('ConfigError', () => {
  it('names the variable in its message and in `variable`', () => {
    const err = configErrorFor(envWith({ MANAGER_PASSWORD: undefined }));

    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('ConfigError');
    expect(err.message).toBe('Missing or invalid environment variable: MANAGER_PASSWORD');
    expect(err.variable).toBe('MANAGER_PASSWORD');
  });

  it('keeps a planted JWT_SECRET out of the message, the cause and every property', () => {
    const planted = 'planted-short-jwt-secret';

    const err = configErrorFor(envWith({ JWT_SECRET: planted }));

    expect(err.message).toBe('Missing or invalid environment variable: JWT_SECRET');
    expect(err.message).not.toContain(planted);
    expect(err.cause).toBeUndefined();
    expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).not.toContain(planted);
    expect(inspect(err, { showHidden: true, depth: null })).not.toContain(planted);
  });

  // The URL parser's own error holds the input, so it must not travel along as the cause.
  it.each([
    ['CORS_ORIGIN', 'planted secret, not a URL'],
    ['CORS_ORIGIN', 'planted-secret:value'],
    ['PORT', 'planted-secret'],
    ['TRUST_PROXY_HOPS', 'planted-secret'],
  ])('keeps a rejected %s value out of the error', (variable, planted) => {
    const err = configErrorFor(envWith({ [variable]: planted }));

    expect(err.variable).toBe(variable);
    expect(err.cause).toBeUndefined();
    expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).not.toContain(planted);
    expect(inspect(err, { showHidden: true, depth: null })).not.toContain(planted);
  });
});

describe('the committed .env.example', () => {
  it('lists every server variable and loads as a valid configuration', () => {
    const example = parseEnv(readFileSync(new URL('../../.env.example', import.meta.url), 'utf8'));

    expect(Object.keys(example)).toEqual(
      expect.arrayContaining([
        'JWT_SECRET',
        'MANAGER_USERNAME',
        'MANAGER_PASSWORD',
        'CORS_ORIGIN',
        'DATABASE_PATH',
        'PORT',
        'TRUST_PROXY_HOPS',
      ]),
    );
    expect(loadConfig(example)).toMatchObject({
      corsOrigin: undefined,
      databasePath: join(serverDir, 'data', 'orders.db'),
      port: 3000,
      trustProxyHops: 0,
    });
  });
});
