import { scryptSync } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.js';

const PASSWORD = 'correct horse battery staple';

// The whole stored format with the design §6.1 parameters; the salt and the hash are base64.
const STORED_FORMAT = /^scrypt\$32768\$8\$3\$[A-Za-z0-9+/]+={0,2}\$[A-Za-z0-9+/]+={0,2}$/;

// Part `index` of a stored string, decoded from base64. Part 4 is the salt and part 5 the hash.
function partBytes(stored: string, index: number): Buffer {
  return Buffer.from(stored.split('$')[index] ?? '', 'base64');
}

// `stored` with part `index` replaced by `value`. Part 0 is the algorithm, 1 to 3 are N, r and p.
function withPart(stored: string, index: number, value: string): string {
  const parts = stored.split('$');
  parts[index] = value;
  return parts.join('$');
}

describe('hashPassword', () => {
  it('stores scrypt$32768$8$3$<salt>$<hash> with a 16-byte salt and a 64-byte hash', async () => {
    const stored = await hashPassword(PASSWORD);

    expect(stored).toMatch(STORED_FORMAT);
    expect(partBytes(stored, 4)).toHaveLength(16);
    expect(partBytes(stored, 5)).toHaveLength(64);
  });

  it('stores the scrypt key of the password and that salt with N 32768, r 8 and p 3', async () => {
    const stored = await hashPassword(PASSWORD);

    const expected = scryptSync(PASSWORD, partBytes(stored, 4), 64, {
      N: 32_768,
      r: 8,
      p: 3,
      maxmem: 64 * 1024 * 1024,
    });
    expect(partBytes(stored, 5)).toStrictEqual(expected);
  });

  it('gives each hash its own salt, so one password hashed twice gives two strings', async () => {
    const first = await hashPassword(PASSWORD);
    const second = await hashPassword(PASSWORD);

    expect(first).not.toBe(second);
    expect(partBytes(first, 4)).not.toStrictEqual(partBytes(second, 4));
  });
});

describe('verifyPassword', () => {
  // One real hash for every case below, because each scrypt run takes a few hundred milliseconds.
  let stored = '';
  beforeAll(async () => {
    stored = await hashPassword(PASSWORD);
  });

  it('accepts the password that was hashed', async () => {
    await expect(verifyPassword(PASSWORD, stored)).resolves.toBe(true);
  });

  it.each(['correct horse battery stapler', 'Correct horse battery staple', ''])(
    'rejects the wrong password %j',
    async (wrong) => {
      await expect(verifyPassword(wrong, stored)).resolves.toBe(false);
    },
  );

  it('checks the password with the N, r, p and salt written in the stored string', async () => {
    const salt = Buffer.alloc(16, 7);
    const key = scryptSync(PASSWORD, salt, 64, { N: 1024, r: 4, p: 2 });
    const other = ['scrypt', 1024, 4, 2, salt.toString('base64'), key.toString('base64')].join('$');

    await expect(verifyPassword(PASSWORD, other)).resolves.toBe(true);
  });

  // Each change below keeps the right password, so a `true` means the defect was not noticed and a
  // rejected promise means verifyPassword threw.
  it.each<[string, (valid: string) => string]>([
    ['an empty string', () => ''],
    ['no separators', () => 'not a stored hash'],
    ['an unknown algorithm', (valid) => withPart(valid, 0, 'bcrypt')],
    ['five parts', (valid) => valid.slice(0, valid.lastIndexOf('$'))],
    ['seven parts', (valid) => `${valid}$AAAA`],
    ['an N that is not a whole number', (valid) => withPart(valid, 1, '32768.5')],
    ['an N with a leading zero', (valid) => withPart(valid, 1, '032768')],
    ['an N that is not a power of two', (valid) => withPart(valid, 1, '32767')],
    ['an N that needs more than 64 MiB', (valid) => withPart(valid, 1, '1048576')],
    ['a salt that is not base64', (valid) => withPart(valid, 4, '!!!!')],
    [
      'a salt without its base64 padding',
      (valid) => withPart(valid, 4, partBytes(valid, 4).toString('base64').replace(/=+$/, '')),
    ],
    [
      'a hash one byte short',
      (valid) => withPart(valid, 5, partBytes(valid, 5).subarray(0, 63).toString('base64')),
    ],
  ])('returns false and does not throw for a stored string with %s', async (_case, change) => {
    await expect(verifyPassword(PASSWORD, change(stored))).resolves.toBe(false);
  });
});
