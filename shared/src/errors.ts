// Error codes and field errors of the FR-16 envelope (design §8, requirements 14.1-14.9).

/** The `error.code` of every API error response, one per row of design §8. */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'INVALID_CREDENTIALS'
  | 'ORDER_NOT_FOUND'
  | 'NOT_FOUND'
  | 'INVALID_TRANSITION'
  | 'STALE_STATUS'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'BAD_REQUEST'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

/** One invalid field in the `details` of a `VALIDATION_ERROR` (14.2). */
export interface FieldError {
  /** The field's API name, such as `quantity`; a nested field is a dotted path. */
  field: string;
  /** What to fix, such as `Quantity must be a whole number from 1 to 1,000,000`. */
  message: string;
}
