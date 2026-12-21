// Sign-in tokens (design §6.1; requirements 1.3, 1.4, 2.2). HS256 only, valid for 8 hours, and the
// payload holds only the user id, so a token never carries a password or a password hash.
import jwt from 'jsonwebtoken';
import type { JwtPayload } from 'jsonwebtoken';

/** The claims of a token that `verifyToken` accepted. */
export interface TokenClaims {
  /** The user id, as a string. */
  sub: string;
  /** When the token was issued, in seconds since the Unix epoch. */
  iat: number;
  /** When the token expires, in seconds since the Unix epoch: 8 hours after `iat`. */
  exp: number;
}

/** Every token `verifyToken` refuses gets this error. Its message is fixed and quotes no token. */
export class TokenError extends Error {
  constructor() {
    super('Invalid or expired token');
    this.name = 'TokenError';
  }
}

const ALGORITHM = 'HS256';

/** A token for `userId`, signed with HS256 and `secret`, that expires 8 hours after it is issued. */
export function signToken(userId: number | string, secret: string): string {
  return jwt.sign({ sub: String(userId) }, secret, { algorithm: ALGORITHM, expiresIn: '8h' });
}

/**
 * The claims of `token` when it is an unexpired HS256 token signed with `secret`, with a string
 * `sub` and numeric `iat` and `exp`. Throws a `TokenError` for every other token.
 */
export function verifyToken(token: string, secret: string): TokenClaims {
  let payload: JwtPayload | string;
  try {
    // HS256 is the only algorithm allowed, so `none`, HS384, HS512 and asymmetric ones are refused.
    payload = jwt.verify(token, secret, { algorithms: [ALGORITHM] });
  } catch {
    // Not passed on: next to its own errors, jsonwebtoken lets a SyntaxError through whose message
    // quotes the token's payload.
    throw new TokenError();
  }
  if (typeof payload === 'string') throw new TokenError();
  const { sub, iat, exp } = payload;
  // jsonwebtoken accepts a token without exp as one that never expires.
  if (typeof sub !== 'string' || typeof iat !== 'number' || typeof exp !== 'number') {
    throw new TokenError();
  }
  return { sub, iat, exp };
}
