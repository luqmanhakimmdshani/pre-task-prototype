// The token check in front of every /api/orders route (design §6.1, §6.2 step 6; requirements
// 2.1, 2.2, 14.3, 14.10, 20.2). It runs before the body parser and the routes, so a request without
// a valid token is refused before anything reads its body, its query or the database. The token
// alone decides: no session is kept on the server (20.2).
import type { RequestHandler } from 'express';
import { TokenError, verifyToken } from '../auth/token.js';
import { unauthorized } from './errors.js';

// `Bearer`, in any letter case, one space, then the token with no whitespace in or after it.
const BEARER = /^bearer (\S+)$/i;

/**
 * Middleware that passes a request on only when it carries `Authorization: Bearer <token>` with an
 * unexpired HS256 token signed with `jwtSecret`. Every other request, whatever is wrong with it,
 * gets the same `401 UNAUTHORIZED`, so the answer tells a caller nothing about the token. The token
 * is never logged and never put in an error.
 */
export function createRequireAuth(jwtSecret: string): RequestHandler {
  return (req, _res, next) => {
    const match = BEARER.exec(req.get('authorization') ?? '');
    const token = match?.[1];
    if (token === undefined) {
      next(unauthorized());
      return;
    }
    try {
      verifyToken(token, jwtSecret);
    } catch (err) {
      // verifyToken throws only TokenError; anything else is a bug and goes to the 500 path.
      next(err instanceof TokenError ? unauthorized() : err);
      return;
    }
    next();
  };
}
