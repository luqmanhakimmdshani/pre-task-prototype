// The Manager's password hash (design §6.1; requirement 16.7). scrypt with a fresh random salt for
// every hash, compared in constant time. The password is never stored, logged or put in an error.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/** scrypt costs: N for CPU and memory, r for the block size, p for parallelisation. */
interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

const ALGORITHM = 'scrypt';
// N 2^15, r 8 and p 3 is one of the scrypt settings in the OWASP Password Storage Cheat Sheet.
const PARAMS: ScryptParams = { N: 32_768, r: 8, p: 3 };
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
// These costs need just over 32 MiB, which is Node's default limit, so the limit is raised.
const MAX_MEMORY = 64 * 1024 * 1024;
const POSITIVE_INTEGER = /^[1-9]\d*$/;

function deriveKey(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Node throws here, before the callback, for costs it cannot run; the Promise turns that into
    // a rejection.
    scrypt(password, salt, KEY_LENGTH, { ...params, maxmem: MAX_MEMORY }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

// A whole number above 0 in plain decimal digits, or undefined.
function positiveInteger(text: string | undefined): number | undefined {
  return text !== undefined && POSITIVE_INTEGER.test(text) ? Number(text) : undefined;
}

// The bytes of `text` when it is base64 exactly as `hashPassword` writes it, or undefined. Node's
// decoder skips unknown characters and missing padding instead of failing, so the text must match
// the bytes encoded again.
function base64Bytes(text: string | undefined): Buffer | undefined {
  if (text === undefined) return undefined;
  const bytes = Buffer.from(text, 'base64');
  return bytes.toString('base64') === text ? bytes : undefined;
}

// The costs, salt and hash in `stored`, or undefined when it is not in the hashPassword format.
function parseStored(
  stored: string,
): { params: ScryptParams; salt: Buffer; hash: Buffer } | undefined {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== ALGORITHM) return undefined;
  const N = positiveInteger(parts[1]);
  const r = positiveInteger(parts[2]);
  const p = positiveInteger(parts[3]);
  const salt = base64Bytes(parts[4]);
  const hash = base64Bytes(parts[5]);
  if (N === undefined || r === undefined || p === undefined) return undefined;
  if (salt === undefined || hash === undefined) return undefined;
  return { params: { N, r, p }, salt, hash };
}

/** Hashes `password` with a new random salt as `scrypt$32768$8$3$<salt base64>$<hash base64>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const hash = await deriveKey(password, salt, PARAMS);
  const { N, r, p } = PARAMS;
  return [ALGORITHM, N, r, p, salt.toString('base64'), hash.toString('base64')].join('$');
}

/**
 * Whether `password` matches `stored`, checked with the costs and salt written in `stored`, so a
 * hash made before a change to PARAMS still verifies; MAX_MEMORY caps the memory either way.
 * Resolves to false, and never rejects, for a wrong password or a stored string in another format.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseStored(stored);
  if (parsed === undefined) return false;
  let key: Buffer;
  try {
    key = await deriveKey(password, parsed.salt, parsed.params);
  } catch {
    // Costs Node refuses, such as an N that is not a power of two or one that needs more than
    // MAX_MEMORY, never come from hashPassword.
    return false;
  }
  // timingSafeEqual throws on a length mismatch, and a shorter stored hash would be easier to match.
  if (key.length !== parsed.hash.length) return false;
  return timingSafeEqual(key, parsed.hash);
}
