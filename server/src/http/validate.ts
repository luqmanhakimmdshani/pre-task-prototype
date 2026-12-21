// Validation at the API boundary (design §6.1, §8; requirement 14.2). Routes pass the raw input
// here and use only the parsed, typed value that comes back.
import { toFieldErrors } from '@sudu/shared';
import { validationError } from './errors.js';

type Issues = Parameters<typeof toFieldErrors>[0];

/**
 * The part of a zod schema that parseOrThrow uses. Typed by shape, so the server needs no direct
 * zod dependency: every schema comes from @sudu/shared.
 */
interface Schema<T> {
  safeParse(
    value: unknown,
  ): { success: true; data: T } | { success: false; error: { issues: Issues } };
}

/**
 * The value `schema` parses from `value`, or a thrown `400 VALIDATION_ERROR` whose details list
 * each invalid field with its message. A missing body (`undefined`, as Express 5 leaves `req.body`
 * when no parser read one) is parsed as `{}`, so every missing field is named.
 */
export function parseOrThrow<T>(schema: Schema<T>, value: unknown): T {
  const result = schema.safeParse(value === undefined ? {} : value);
  if (!result.success) throw validationError(toFieldErrors(result.error.issues));
  return result.data;
}
