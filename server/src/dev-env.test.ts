import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadDevEnv } from './dev-env.js';

type Env = Record<string, string | undefined>;

// A fresh folder per test stands in for the repo root, so no test reads the real .env files.
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dev-env-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('loadDevEnv', () => {
  it('keeps a value from the real environment over the one in .env', () => {
    writeFileSync(join(dir, '.env'), 'A=file\n');
    const env: Env = { A: 'real' };

    loadDevEnv(dir, env);

    expect(env.A).toBe('real');
  });

  it('takes a value from .env over the one in .env.example', () => {
    writeFileSync(join(dir, '.env'), 'B=file\n');
    writeFileSync(join(dir, '.env.example'), 'B=example\n');
    const env: Env = {};

    loadDevEnv(dir, env);

    expect(env.B).toBe('file');
  });

  it('fills a key from .env.example when nothing else sets it', () => {
    writeFileSync(join(dir, '.env'), 'B=file\n');
    writeFileSync(join(dir, '.env.example'), 'B=example\nC=example\n');
    const env: Env = {};

    loadDevEnv(dir, env);

    expect(env).toEqual({ B: 'file', C: 'example' });
  });

  it('skips a missing .env and still loads .env.example', () => {
    writeFileSync(join(dir, '.env.example'), 'C=example\n');
    const env: Env = {};

    loadDevEnv(dir, env);

    expect(env).toEqual({ C: 'example' });
  });

  it('skips a missing .env.example and still loads .env', () => {
    writeFileSync(join(dir, '.env'), 'A=file\n');
    const env: Env = {};

    loadDevEnv(dir, env);

    expect(env).toEqual({ A: 'file' });
  });

  it('leaves the env unchanged when neither file exists', () => {
    const env: Env = { A: 'real' };

    expect(() => loadDevEnv(dir, env)).not.toThrow();
    expect(env).toEqual({ A: 'real' });
  });

  it('sets only the keys that are still unset and keeps every other key', () => {
    writeFileSync(join(dir, '.env'), 'A=file\nB=file\n');
    writeFileSync(join(dir, '.env.example'), 'A=example\nB=example\nC=example\n');
    const env: Env = { A: 'real', OTHER: 'kept' };

    loadDevEnv(dir, env);

    expect(env).toEqual({ A: 'real', B: 'file', C: 'example', OTHER: 'kept' });
  });

  // config.ts reads an empty value as unset, so the next file may fill it.
  it('treats an empty value in the real environment as unset', () => {
    writeFileSync(join(dir, '.env'), 'A=file\n');
    const env: Env = { A: '' };

    loadDevEnv(dir, env);

    expect(env.A).toBe('file');
  });

  it('treats an empty value in .env as unset, so .env.example fills it', () => {
    writeFileSync(join(dir, '.env'), 'B=\n');
    writeFileSync(join(dir, '.env.example'), 'B=example\n');
    const env: Env = {};

    loadDevEnv(dir, env);

    expect(env.B).toBe('example');
  });

  it('keeps an empty value when no file holds a non-empty one', () => {
    writeFileSync(join(dir, '.env.example'), 'CORS_ORIGIN=\n');
    const env: Env = {};

    loadDevEnv(dir, env);

    expect(env).toEqual({ CORS_ORIGIN: '' });
  });

  it('rethrows a read error other than a missing file', () => {
    // A folder named .env cannot be read as a file, so readFileSync fails with EISDIR.
    mkdirSync(join(dir, '.env'));
    const env: Env = {};

    expect(() => loadDevEnv(dir, env)).toThrow();
  });
});
