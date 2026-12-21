// The sign-in limit (design §6.1, §8, §13.3; requirements 14.7, 16.4, 16.5): 10 failed attempts
// per client IP in a 15-minute window, then 429 until the window ends. The key is `req.ip`, which
// is the client's address behind Render's proxy once `trust proxy` is set (app.ts step 1).
import { rateLimit } from 'express-rate-limit';
import type { AugmentedRequest, RateLimitRequestHandler } from 'express-rate-limit';
import { rateLimited } from './errors.js';

const WINDOW_MS = 15 * 60_000;
const MAX_FAILED_ATTEMPTS = 10;

/**
 * A new sign-in limiter with its own in-memory counters, so each app, and each test, starts at 0.
 * Every answer with status 400 or above counts, malformed bodies included; a `200` does not. The
 * limiter runs before the body parser, so a blocked address costs no parsing or scrypt work.
 */
export function createLoginRateLimiter(): RateLimitRequestHandler {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit: MAX_FAILED_ATTEMPTS,
    // The default requestWasSuccessful counts a status below 400 as a success.
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, _res, next) => {
      // express-rate-limit sets `req.rateLimit` (the default requestPropertyName) before it calls
      // the handler. The default memory store always gives a resetTime; NaN, if one were missing,
      // reads as 1 minute in rateLimited.
      const resetTime = (req as AugmentedRequest).rateLimit?.resetTime;
      const minutesLeft = ((resetTime?.getTime() ?? Number.NaN) - Date.now()) / 60_000;
      // errorHandler answers it in the envelope: 429 RATE_LIMITED (design §8).
      next(rateLimited(minutesLeft));
    },
  });
}
