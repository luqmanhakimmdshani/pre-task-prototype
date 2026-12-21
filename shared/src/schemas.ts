// zod schemas shared by the SPA and the API, and the types inferred from them (design §5.3,
// requirements 1.5, 4.1-4.9, 4.13, 8.2-8.6, 8.9, 9.3, 9.4, 11.4, 14.1, 14.2).
import * as z from 'zod';
import { isIsoDate } from './dates.js';
import type { IsoDate } from './dates.js';
import type { FieldError } from './errors.js';
import { ORDER_STATUSES } from './status.js';

// The messages of design §5.3. A field's message sits on its type check and on each of its
// checks, so the field reports the same words whichever one fails.
const MESSAGES = {
  productNameRequired: 'Enter a product name',
  productNameTooLong: 'Product name must be 120 characters or fewer',
  quantity: 'Quantity must be a whole number from 1 to 1,000,000',
  dueDateRequired: 'Enter a due date',
  dueDatePast: 'Due date must be today or later',
  unknownField: 'Unknown field',
  status: 'status must be PENDING, IN_PROGRESS or COMPLETED',
  expectedStatus: 'expectedStatus must be PENDING, IN_PROGRESS or COMPLETED',
  orderId: 'Order id must be a positive whole number',
  sort: 'sort must be priority, dueDate or createdAt',
  order: 'order must be asc or desc',
  page: 'page must be a whole number of 1 or more',
  limit: 'limit must be a whole number from 1 to 100',
  username: 'Enter your username',
  password: 'Enter your password',
} as const;

// 1 to 16 digits without a leading zero. No safe integer has more than 16 digits; the
// safe-integer check removes the 16-digit numbers above Number.MAX_SAFE_INTEGER.
const ORDER_ID_PATTERN = /^[1-9][0-9]{0,15}$/;
// 1 to 9 digits without a leading zero, so the offset (page - 1) x limit stays a safe integer.
const PAGE_PATTERN = /^[1-9][0-9]{0,8}$/;
// 1 to 100 without a leading zero: 1-9, 10-99 or 100.
const LIMIT_PATTERN = /^(?:[1-9][0-9]?|100)$/;

// The error map of every strict object. An unknown key gets the unknown-field message (9.3,
// 11.4); returning undefined leaves anything else, such as a body that is not an object, to zod.
const unknownFieldMessage: z.core.$ZodErrorMap = (issue) =>
  issue.code === 'unrecognized_keys' ? MESSAGES.unknownField : undefined;

/** The create-order body for `today` (8.2-8.6, 9.3, 9.4); the output has the name trimmed. */
export function createOrderSchema(today: IsoDate) {
  return z.strictObject(
    {
      productName: z
        .string({ error: MESSAGES.productNameRequired })
        .trim()
        .min(1, { error: MESSAGES.productNameRequired })
        .max(120, { error: MESSAGES.productNameTooLong }),
      // z.number() takes only a JSON number: "12", NaN and Infinity fail the type check (9.4).
      quantity: z
        .number({ error: MESSAGES.quantity })
        .int({ error: MESSAGES.quantity })
        .min(1, { error: MESSAGES.quantity })
        .max(1_000_000, { error: MESSAGES.quantity }),
      // abort stops at a value that is not a real date, so it is never compared with today.
      // YYYY-MM-DD strings have a fixed width, so comparing them as strings compares the dates.
      dueDate: z
        .string({ error: MESSAGES.dueDateRequired })
        .refine(isIsoDate, { error: MESSAGES.dueDateRequired, abort: true })
        .refine((dueDate) => dueDate >= today, { error: MESSAGES.dueDatePast }),
    },
    { error: unknownFieldMessage },
  );
}

/** The `PATCH /api/orders/:id` body (11.4). Whether the step is allowed is the service's 409. */
export const statusChangeSchema = z.strictObject(
  {
    status: z.enum(ORDER_STATUSES, { error: MESSAGES.status }),
    expectedStatus: z.enum(ORDER_STATUSES, { error: MESSAGES.expectedStatus }),
  },
  { error: unknownFieldMessage },
);

/** The `:id` path parameter, read as a positive safe integer (4.13, 11.4). */
export const orderIdSchema = z
  .string({ error: MESSAGES.orderId })
  .regex(ORDER_ID_PATTERN, { error: MESSAGES.orderId })
  .transform((id) => Number(id))
  .refine((id) => Number.isSafeInteger(id), { error: MESSAGES.orderId });

/**
 * The `GET /api/orders` query, with the defaults of 4.3 and 4.8 filled in (4.3-4.9). Unknown
 * parameters are dropped. A repeated parameter arrives as an array and fails its check.
 */
export const listOrdersQuerySchema = z.object({
  // An empty status means every status (4.6), the same as no status.
  status: z.preprocess(
    (status) => (status === '' ? undefined : status),
    z.enum(ORDER_STATUSES, { error: MESSAGES.status }).optional(),
  ),
  sort: z.enum(['priority', 'dueDate', 'createdAt'], { error: MESSAGES.sort }).default('priority'),
  order: z.enum(['asc', 'desc'], { error: MESSAGES.order }).default('desc'),
  page: z
    .string({ error: MESSAGES.page })
    .regex(PAGE_PATTERN, { error: MESSAGES.page })
    .transform((page) => Number(page))
    .default(1),
  limit: z
    .string({ error: MESSAGES.limit })
    .regex(LIMIT_PATTERN, { error: MESSAGES.limit })
    .transform((limit) => Number(limit))
    .default(20),
});

/** The `POST /api/auth/login` body (1.2, 1.5). Nothing is trimmed: a password may hold spaces. */
export const loginSchema = z.strictObject(
  {
    username: z.string({ error: MESSAGES.username }).min(1, { error: MESSAGES.username }),
    password: z.string({ error: MESSAGES.password }).min(1, { error: MESSAGES.password }),
  },
  { error: unknownFieldMessage },
);

/** An Order as the API returns it (4.1). Unknown keys are dropped, as design §10.2 requires. */
export const orderSchema = z.object({
  id: z.number().int().positive(),
  productName: z.string(),
  quantity: z.number().int(),
  status: z.enum(ORDER_STATUSES),
  dueDate: z.string().refine(isIsoDate),
  // Without options z.iso.datetime() takes only UTC times written with a Z, no offsets (4.1).
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  priority: z.number().int().min(0).max(100),
});

/** One page of `GET /api/orders` (4.2): the Orders on the page and the count of every match. */
export const orderListResponseSchema = z.object({
  data: z.array(orderSchema),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
  total: z.number().int().nonnegative(),
});

/** The `POST /api/auth/login` response (1.3). */
export const loginResponseSchema = z.object({ token: z.string() });

const fieldErrorSchema = z.object({ field: z.string(), message: z.string() });

/** The body of every error response (14.1). `code` is any string, so a new code parses too. */
export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.array(fieldErrorSchema).optional(),
  }),
});

/** A valid create-order body, with the product name trimmed. */
export type CreateOrderInput = z.infer<ReturnType<typeof createOrderSchema>>;
/** A valid status-change body. */
export type StatusChange = z.infer<typeof statusChangeSchema>;
/** A valid order-list query with its defaults; `status` is undefined for every status. */
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;
/** A valid sign-in body. */
export type LoginInput = z.infer<typeof loginSchema>;
/** An Order as the API returns it (4.1). */
export type Order = z.infer<typeof orderSchema>;
/** One page of the order list (4.2). */
export type OrderListResponse = z.infer<typeof orderListResponseSchema>;
/** The sign-in response (1.3). */
export type LoginResponse = z.infer<typeof loginResponseSchema>;
/** The body of an error response (14.1). */
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

/**
 * The `details` of a `VALIDATION_ERROR` (14.2): one entry per field, holding the field's first
 * message. `field` is the issue path joined with `.`, the key itself for an unknown key, and
 * `body` for an issue with an empty path, which for a body schema means it is not an object.
 */
export function toFieldErrors(issues: readonly z.core.$ZodIssue[]): FieldError[] {
  const messages = new Map<string, string>();
  const add = (field: string, message: string) => {
    if (!messages.has(field)) messages.set(field, message);
  };
  for (const issue of issues) {
    // String() first: join() throws on a symbol key.
    const path = issue.path.map(String);
    if (issue.code === 'unrecognized_keys') {
      // One issue lists every unknown key of an object; each key is a field of its own (9.3).
      for (const key of issue.keys) add([...path, key].join('.'), issue.message);
    } else {
      add(path.length > 0 ? path.join('.') : 'body', issue.message);
    }
  }
  return Array.from(messages, ([field, message]) => ({ field, message }));
}
