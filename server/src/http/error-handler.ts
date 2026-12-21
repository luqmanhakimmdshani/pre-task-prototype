// The last middleware: every error becomes `{ error: { code, message, details? } }` (design §8;
// requirements 14.1, 14.2, 14.8, 14.9, 14.11, 16.10). A response never holds a stack, SQL, a file
// path or an internal message. Only unexpected errors are logged, with the method, the path and the
// error itself, never the body, headers, query string, token or password.
import type { ErrorEnvelope } from '@sudu/shared';
import type { NextFunction, Request, Response } from 'express';
import { AppError, internalError } from './errors.js';

// Errors from body-parser (through express.json) and from Express itself are http-errors objects
// that carry a `status` and, for body-parser, a `type`. Undefined means the error is unexpected.
// A parse error also holds the raw body, so it must never reach the log.
function fromHttpError(err: unknown): AppError | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const type = 'type' in err ? err.type : undefined;
  const status = 'status' in err ? err.status : undefined;
  if (type === 'entity.parse.failed') {
    return new AppError(400, 'VALIDATION_ERROR', 'The request body is not valid JSON', [
      { field: 'body', message: 'Body must be valid JSON' },
    ]);
  }
  if (type === 'entity.too.large') {
    // 10 kB is the express.json limit wherever a router parses a body (design §6.2 steps 5, 6).
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request body is larger than 10 kB');
  }
  if (type === 'charset.unsupported' || type === 'encoding.unsupported' || status === 415) {
    return new AppError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'The request body encoding is not supported',
    );
  }
  // res.status() throws on a status that is not a whole number, so 404.5 counts as unexpected.
  if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 499) {
    return new AppError(status, 'BAD_REQUEST', 'The request could not be processed');
  }
  return undefined;
}

function envelope(err: AppError): ErrorEnvelope {
  const { code, message, details } = err;
  // Field errors belong to validation failures only (design §8).
  if (code === 'VALIDATION_ERROR' && details !== undefined) {
    return { error: { code, message, details } };
  }
  return { error: { code, message } };
}

/** Express error middleware for every route (design §8). Mount it last. */
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  // A response that has started cannot change its status; Express's own handler closes it.
  if (res.headersSent) {
    next(err);
    return;
  }
  let answer = err instanceof AppError ? err : fromHttpError(err);
  if (answer === undefined) {
    // The error object alone, so the log shows its message and stack but nothing from the
    // request beyond its method and path (14.8, 16.10).
    console.error('Unhandled error', { method: req.method, path: req.path, error: err });
    answer = internalError();
  }
  res.status(answer.status).json(envelope(answer));
}
