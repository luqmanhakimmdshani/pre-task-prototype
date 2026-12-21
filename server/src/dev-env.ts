// Local env files for `npm run dev` only (design §6.1; requirements 16.8, 24.1). The `start`
// script never loads this file, so production reads its settings from the real environment alone.
// Nothing here logs a value.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>;

// The file's text, or undefined when it does not exist. Any other read error is rethrown.
function readIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return undefined;
    throw err;
  }
}

/**
 * Fills `env` from `rootDir/.env`, then `rootDir/.env.example`, setting only keys that are still
 * unset, so the real environment beats `.env`, which beats `.env.example`. A missing file is
 * skipped, so a fresh clone runs on `.env.example` alone (24.1).
 *
 * An empty value counts as unset, as it does in config.ts: an empty `PORT=` in the shell or in
 * `.env` lets the next file supply the value, and a key stays empty only when no file sets it.
 */
export function loadDevEnv(rootDir: string, env: Env = process.env): void {
  for (const name of ['.env', '.env.example']) {
    const text = readIfPresent(join(rootDir, name));
    if (text === undefined) continue;
    for (const [key, value] of Object.entries(parseEnv(text))) {
      if (env[key] === undefined || env[key] === '') env[key] = value;
    }
  }
}
