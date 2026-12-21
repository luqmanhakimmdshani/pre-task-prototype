// The errors the API raises itself, one constructor per row of design §8 (requirements 14.1-14.8).
// Routes and services throw them; error-handler.ts turns each into the FR-16 envelope. Messages are
// plain sentences without a trailing period.
import { ORDER_STATUSES } from '@sudu/shared';
import type { ErrorCode, FieldError } from '@sudu/shared';

/** An error answered with its own status, code and message, and never logged. */
export class AppError extends Error {
  /** The HTTP status, such as 404. */
  readonly status: number;
  /** The stable `error.code` of the response. */
  readonly code: ErrorCode;
  /** The invalid fields. The response carries them only for `VALIDATION_ERROR` (14.2). */
  readonly details?: FieldError[];

  constructor(status: number, code: ErrorCode, message: string, details?: FieldError[]) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** A body, query or path parameter failed its schema; `details` names each field (14.2). */
export function validationError(details: FieldError[]): AppError {
  return new AppError(400, 'VALIDATION_ERROR', 'Some fields are invalid, see details', details);
}

/** No bearer token, or one that is malformed, expired, wrongly signed or not HS256 (2.1, 2.2). */
export function unauthorized(): AppError {
  return new AppError(401, 'UNAUTHORIZED', 'Sign in to continue');
}

/** An unknown username or a wrong password, answered the same so neither is revealed (1.6). */
export function invalidCredentials(): AppError {
  return new AppError(401, 'INVALID_CREDENTIALS', 'Username or password is incorrect');
}

/** The `:id` in the path matches no order (4.14, 11.5). */
export function orderNotFound(id: number): AppError {
  return new AppError(404, 'ORDER_NOT_FOUND', `No order with id ${id}`);
}

/** A path or method the API does not serve (14.5). */
export function notFound(): AppError {
  return new AppError(404, 'NOT_FOUND', 'This endpoint does not exist');
}

/**
 * `expectedStatus` to `status` is not one forward step (11.6). The message states the whole rule,
 * so it needs neither status: `Orders only move forward: PENDING to IN_PROGRESS to COMPLETED`.
 */
export function invalidTransition(): AppError {
  const rule = ORDER_STATUSES.join(' to ');
  return new AppError(409, 'INVALID_TRANSITION', `Orders only move forward: ${rule}`);
}

/** The guarded update matched no row, because another change reached the order first (11.7). */
export function staleStatus(): AppError {
  return new AppError(
    409,
    'STALE_STATUS',
    'The order changed since it was loaded, reload it and try again',
  );
}

/**
 * The sign-in limit is reached (14.7, 16.4). `minutesLeft` is the time until the window resets,
 * such as `(resetTime - now) / 60_000`. It is rounded up, so the wait is never understated, and
 * anything below 1, NaN included, reads as 1 (design §8).
 */
export function rateLimited(minutesLeft: number): AppError {
  const minutes = minutesLeft > 1 ? Math.ceil(minutesLeft) : 1;
  const unit = minutes === 1 ? 'minute' : 'minutes';
  return new AppError(
    429,
    'RATE_LIMITED',
    `Too many failed sign-in attempts, try again in ${minutes} ${unit}`,
  );
}

/**
 * The answer to an unexpected error (14.8), sent by error-handler.ts after it logs the real error.
 * Routes and services throw the real error instead: an AppError is answered without a log line.
 */
export function internalError(): AppError {
  return new AppError(500, 'INTERNAL_ERROR', 'Something went wrong on the server, try again');
}
