import { createHmac } from 'node:crypto';
import { inspect } from 'node:util';
import jwt from 'jsonwebtoken';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signToken, TokenError, verifyToken } from './token.js';

// At least 32 characters, as loadConfig demands of JWT_SECRET.
const SECRET = 'test-secret-that-is-at-least-32-characters';
const OTHER_SECRET = 'other-secret-that-is-at-least-32-characters';
const ISSUED_AT = '2026-12-18T09:00:00.000Z';
const ISSUED_AT_SECONDS = Date.parse(ISSUED_AT) / 1000;

// The header and payload of `token`, decoded by hand, so no library code sits between the test and
// what the token holds.
function decodeToken(token: string): { header: unknown; payload: unknown } {
  const [header = '', payload = ''] = token.split('.');
  return {
    header: JSON.parse(Buffer.from(header, 'base64url').toString('utf8')),
    payload: JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
  };
}

// One base64url segment of a hand-built token.
function segment(text: string): string {
  return Buffer.from(text).toString('base64url');
}

// The error `fn` throws. Fails the test if it throws nothing.
function errorFrom(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  return expect.unreachable('verifyToken accepted the token');
}

afterEach(() => {
  vi.useRealTimers();
});

describe('signToken', () => {
  it('signs with HS256', () => {
    expect(decodeToken(signToken(42, SECRET)).header).toStrictEqual({ alg: 'HS256', typ: 'JWT' });
  });

  it('puts only sub, iat and exp in the payload, with exp 28,800 s (8 h) after iat', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(ISSUED_AT));

    const { payload } = decodeToken(signToken(42, SECRET));

    expect(payload).toStrictEqual({
      sub: '42',
      iat: ISSUED_AT_SECONDS,
      exp: ISSUED_AT_SECONDS + 28_800,
    });
  });

  it.each([
    [42, '42'],
    ['7', '7'],
  ])('sets sub to the user id %j as the string %j', (userId, sub) => {
    expect(decodeToken(signToken(userId, SECRET)).payload).toHaveProperty('sub', sub);
  });
});

describe('verifyToken', () => {
  it('returns sub, iat and exp of a token signToken made', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(ISSUED_AT));

    expect(verifyToken(signToken(42, SECRET), SECRET)).toStrictEqual({
      sub: '42',
      iat: ISSUED_AT_SECONDS,
      exp: ISSUED_AT_SECONDS + 28_800,
    });
  });

  it('returns only sub, iat and exp when the token holds other claims too', () => {
    const token = jwt.sign({ sub: '42', role: 'admin' }, SECRET, {
      algorithm: 'HS256',
      expiresIn: '8h',
    });

    expect(Object.keys(verifyToken(token, SECRET)).sort()).toEqual(['exp', 'iat', 'sub']);
  });

  it('rejects a token signed with another secret', () => {
    const token = signToken(42, OTHER_SECRET);

    expect(() => verifyToken(token, SECRET)).toThrow(TokenError);
  });

  it('accepts a token until 8 hours after it was issued and rejects it 1 s after that', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(ISSUED_AT));
    const token = signToken(42, SECRET);

    vi.setSystemTime(new Date('2026-12-18T16:59:59.000Z'));
    expect(verifyToken(token, SECRET).sub).toBe('42');

    vi.setSystemTime(new Date('2026-12-18T17:00:01.000Z'));
    expect(() => verifyToken(token, SECRET)).toThrow(TokenError);
  });

  it('rejects a token whose payload was changed after signing', () => {
    const [header = '', , signature = ''] = signToken(42, SECRET).split('.');
    const now = Math.floor(Date.now() / 1000);
    const longer = segment(JSON.stringify({ sub: '42', iat: now, exp: now + 365 * 86_400 }));

    expect(() => verifyToken(`${header}.${longer}.${signature}`, SECRET)).toThrow(TokenError);
  });

  it('rejects a token with alg none and an empty signature', () => {
    const now = Math.floor(Date.now() / 1000);
    const header = segment(JSON.stringify({ alg: 'none' }));
    const payload = segment(JSON.stringify({ sub: '42', iat: now, exp: now + 28_800 }));

    expect(() => verifyToken(`${header}.${payload}.`, SECRET)).toThrow(TokenError);
  });

  it.each(['HS384', 'HS512'] as const)('rejects an %s token signed with the same secret', (alg) => {
    const token = jwt.sign({ sub: '42' }, SECRET, { algorithm: alg, expiresIn: '8h' });

    expect(() => verifyToken(token, SECRET)).toThrow(TokenError);
  });

  it('rejects a token whose sub is not a string', () => {
    const token = jwt.sign({ sub: 42 }, SECRET, { algorithm: 'HS256', expiresIn: '8h' });

    expect(() => verifyToken(token, SECRET)).toThrow(TokenError);
  });

  it('rejects a token without exp, which would never expire', () => {
    const token = jwt.sign({ sub: '42' }, SECRET, { algorithm: 'HS256' });

    expect(() => verifyToken(token, SECRET)).toThrow(TokenError);
  });

  it('rejects a token without iat', () => {
    const token = jwt.sign({ sub: '42' }, SECRET, {
      algorithm: 'HS256',
      expiresIn: '8h',
      noTimestamp: true,
    });

    expect(() => verifyToken(token, SECRET)).toThrow(TokenError);
  });

  it('rejects a token whose payload is a string instead of an object', () => {
    const token = jwt.sign('42', SECRET, { algorithm: 'HS256' });

    expect(() => verifyToken(token, SECRET)).toThrow(TokenError);
  });

  it.each(['', 'not-a-token', 'a.b.c'])('rejects the text %j, which is not a token', (text) => {
    expect(() => verifyToken(text, SECRET)).toThrow(TokenError);
  });

  it('rejects a signed token whose payload is not JSON with an error that quotes none of it', () => {
    // jsonwebtoken itself throws a SyntaxError here, and its message quotes the payload text.
    const signed = `${segment(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${segment('not json')}`;
    const signature = createHmac('sha256', SECRET).update(signed).digest('base64url');

    const err = errorFrom(() => verifyToken(`${signed}.${signature}`, SECRET));

    expect(err).toBeInstanceOf(TokenError);
    expect(err).toHaveProperty('message', 'Invalid or expired token');
    expect(inspect(err)).not.toContain('not json');
  });
});
