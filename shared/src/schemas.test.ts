import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type { ErrorCode, FieldError } from './errors.js';
import {
  createOrderSchema,
  errorEnvelopeSchema,
  listOrdersQuerySchema,
  loginResponseSchema,
  loginSchema,
  orderIdSchema,
  orderListResponseSchema,
  orderSchema,
  statusChangeSchema,
  toFieldErrors,
  type CreateOrderInput,
  type ErrorEnvelope,
  type ListOrdersQuery,
  type LoginInput,
  type LoginResponse,
  type Order,
  type OrderListResponse,
  type StatusChange,
} from './schemas.js';
import { ORDER_STATUSES, type OrderStatus } from './status.js';

// A fixed today, so no test reads the clock.
const TODAY = '2026-12-18';

// The messages of design §5.3, written out once so that a changed word fails here.
const MSG = {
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

// The `details` the API would send for `input`: [] when the input is valid.
function fieldErrors(schema: z.ZodType, input: unknown): FieldError[] {
  const result = schema.safeParse(input);
  return result.success ? [] : toFieldErrors(result.error.issues);
}

// A create body that passes every rule with today = 2026-12-18.
const VALID_CREATE = {
  productName: 'Hydraulic pump housing',
  quantity: 1_200,
  dueDate: '2026-12-28',
};

// An Order as the API returns it (4.1).
const ORDER: Order = {
  id: 42,
  productName: 'Hydraulic pump housing',
  quantity: 1_200,
  status: 'PENDING',
  dueDate: '2026-12-28',
  createdAt: '2026-12-18T09:00:00.000Z',
  updatedAt: '2026-12-18T09:00:00.000Z',
  priority: 71,
};

describe('createOrderSchema', () => {
  it('accepts a valid body and returns it unchanged', () => {
    expect(createOrderSchema(TODAY).parse(VALID_CREATE)).toStrictEqual(VALID_CREATE);
  });

  describe('productName (8.2, 8.3)', () => {
    it('trims the spaces around the name and keeps the ones inside it (9.1)', () => {
      const body = { ...VALID_CREATE, productName: '  M8 hex bolt, zinc plated \t' };
      expect(createOrderSchema(TODAY).parse(body).productName).toBe('M8 hex bolt, zinc plated');
    });

    it.each(['', '  ', '\t\n '])('rejects %j, which is empty once trimmed', (productName) => {
      expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, productName })).toEqual([
        { field: 'productName', message: MSG.productNameRequired },
      ]);
    });

    it('rejects a missing product name with Enter a product name', () => {
      const body = { quantity: 1_200, dueDate: '2026-12-28' };
      expect(fieldErrors(createOrderSchema(TODAY), body)).toEqual([
        { field: 'productName', message: MSG.productNameRequired },
      ]);
    });

    it.each([42, null, true, ['Pump']])('rejects %j, which is not a string', (productName) => {
      expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, productName })).toEqual([
        { field: 'productName', message: MSG.productNameRequired },
      ]);
    });

    it('accepts a name of exactly 120 characters', () => {
      const productName = 'a'.repeat(120);
      const body = { ...VALID_CREATE, productName };
      expect(createOrderSchema(TODAY).parse(body).productName).toBe(productName);
    });

    it('accepts 120 characters inside surrounding spaces, since the length is counted after trimming', () => {
      const body = { ...VALID_CREATE, productName: `  ${'a'.repeat(120)}  ` };
      expect(createOrderSchema(TODAY).parse(body).productName).toBe('a'.repeat(120));
    });

    it.each([
      ['121 characters', 'a'.repeat(121)],
      ['121 characters inside spaces', ` ${'a'.repeat(121)} `],
    ])('rejects %s with Product name must be 120 characters or fewer', (_, productName) => {
      expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, productName })).toEqual([
        { field: 'productName', message: MSG.productNameTooLong },
      ]);
    });
  });

  describe('quantity (8.4, 9.4)', () => {
    it.each([1, 1_200, 1_000_000])('accepts %i', (quantity) => {
      expect(createOrderSchema(TODAY).parse({ ...VALID_CREATE, quantity }).quantity).toBe(quantity);
    });

    it('rejects "12", a string rather than a JSON number', () => {
      expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, quantity: '12' })).toEqual([
        { field: 'quantity', message: MSG.quantity },
      ]);
    });

    it.each([0, -1, 1_000_001])('rejects %i, which is outside 1 to 1,000,000', (quantity) => {
      expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, quantity })).toEqual([
        { field: 'quantity', message: MSG.quantity },
      ]);
    });

    it.each([1.5, 0.5, -2.5])('rejects %s, which is not a whole number', (quantity) => {
      expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, quantity })).toEqual([
        { field: 'quantity', message: MSG.quantity },
      ]);
    });

    it.each([NaN, Infinity, -Infinity])('rejects %s, which is not a finite number', (quantity) => {
      expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, quantity })).toEqual([
        { field: 'quantity', message: MSG.quantity },
      ]);
    });

    it.each([null, true, [5]])('rejects %j, which is not a number', (quantity) => {
      expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, quantity })).toEqual([
        { field: 'quantity', message: MSG.quantity },
      ]);
    });

    it('rejects a missing quantity', () => {
      const body = { productName: 'Hydraulic pump housing', dueDate: '2026-12-28' };
      expect(fieldErrors(createOrderSchema(TODAY), body)).toEqual([
        { field: 'quantity', message: MSG.quantity },
      ]);
    });
  });

  describe('dueDate (8.5, 8.6)', () => {
    it('accepts today, 2026-12-18', () => {
      const body = { ...VALID_CREATE, dueDate: '2026-12-18' };
      expect(createOrderSchema(TODAY).parse(body).dueDate).toBe('2026-12-18');
    });

    it('accepts a date after today', () => {
      const body = { ...VALID_CREATE, dueDate: '2027-01-04' };
      expect(createOrderSchema(TODAY).parse(body).dueDate).toBe('2027-01-04');
    });

    it('rejects 2026-12-17, the day before today, with Due date must be today or later', () => {
      const body = { ...VALID_CREATE, dueDate: '2026-12-17' };
      expect(fieldErrors(createOrderSchema(TODAY), body)).toEqual([
        { field: 'dueDate', message: MSG.dueDatePast },
      ]);
    });

    it('rejects 2026-02-30, which is not a real date, with Enter a due date and nothing else', () => {
      // 2026-02-30 also sorts before today. The raw issues are checked, since toFieldErrors keeps
      // only the first message: one issue shows that the comparison with today did not run.
      const result = createOrderSchema(TODAY).safeParse({ ...VALID_CREATE, dueDate: '2026-02-30' });
      expect(result.error?.issues.map((issue) => [issue.path, issue.message])).toEqual([
        [['dueDate'], MSG.dueDateRequired],
      ]);
    });

    it('rejects 2027-13-01, which sorts after today as text but has no month 13', () => {
      const body = { ...VALID_CREATE, dueDate: '2027-13-01' };
      expect(fieldErrors(createOrderSchema(TODAY), body)).toEqual([
        { field: 'dueDate', message: MSG.dueDateRequired },
      ]);
    });

    it.each(['', '2026-12-1', '28/12/2026', '2026-12-28T00:00:00.000Z', ' 2026-12-28', 'tomorrow'])(
      'rejects %j, which is not in YYYY-MM-DD form',
      (dueDate) => {
        expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, dueDate })).toEqual([
          { field: 'dueDate', message: MSG.dueDateRequired },
        ]);
      },
    );

    it.each([20261228, null])('rejects %j, which is not a string', (dueDate) => {
      expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, dueDate })).toEqual([
        { field: 'dueDate', message: MSG.dueDateRequired },
      ]);
    });

    it('rejects a missing due date', () => {
      const body = { productName: 'Hydraulic pump housing', quantity: 1_200 };
      expect(fieldErrors(createOrderSchema(TODAY), body)).toEqual([
        { field: 'dueDate', message: MSG.dueDateRequired },
      ]);
    });

    it('compares with the today it was built with, not with the clock', () => {
      const body = { ...VALID_CREATE, dueDate: '2026-12-17' };
      expect(createOrderSchema('2026-12-17').safeParse(body).success).toBe(true);
      expect(createOrderSchema('2026-12-18').safeParse(body).success).toBe(false);
    });
  });

  describe('fields other than productName, quantity and dueDate (9.3)', () => {
    it('rejects an extra status field with Unknown field', () => {
      const body = { ...VALID_CREATE, status: 'COMPLETED' };
      expect(fieldErrors(createOrderSchema(TODAY), body)).toEqual([
        { field: 'status', message: MSG.unknownField },
      ]);
    });

    it('names every extra field once', () => {
      const body = { ...VALID_CREATE, id: 7, status: 'COMPLETED' };
      expect(fieldErrors(createOrderSchema(TODAY), body)).toEqual([
        { field: 'id', message: MSG.unknownField },
        { field: 'status', message: MSG.unknownField },
      ]);
    });

    it('rejects a __proto__ key from JSON as an unknown field', () => {
      // JSON.parse makes __proto__ an own key, which is how a prototype-pollution payload arrives.
      const body: unknown = JSON.parse(
        '{"productName":"Pump","quantity":5,"dueDate":"2026-12-28","__proto__":{"status":"COMPLETED"}}',
      );
      expect(fieldErrors(createOrderSchema(TODAY), body)).toEqual([
        { field: '__proto__', message: MSG.unknownField },
      ]);
    });
  });

  it('lists each missing field with its message for an empty body', () => {
    expect(fieldErrors(createOrderSchema(TODAY), {})).toEqual([
      { field: 'productName', message: MSG.productNameRequired },
      { field: 'quantity', message: MSG.quantity },
      { field: 'dueDate', message: MSG.dueDateRequired },
    ]);
  });

  it('reports a quantity that breaks two checks once, with the quantity message', () => {
    // 2 ** 53 is above the largest safe integer and above 1,000,000, so two checks fail.
    expect(fieldErrors(createOrderSchema(TODAY), { ...VALID_CREATE, quantity: 2 ** 53 })).toEqual([
      { field: 'quantity', message: MSG.quantity },
    ]);
  });

  it('reports every broken rule at once, one entry per field', () => {
    const body = { productName: ' ', quantity: -1.5, dueDate: '2026-12-01', note: 'rush' };
    expect(fieldErrors(createOrderSchema(TODAY), body)).toEqual([
      { field: 'productName', message: MSG.productNameRequired },
      { field: 'quantity', message: MSG.quantity },
      { field: 'dueDate', message: MSG.dueDatePast },
      { field: 'note', message: MSG.unknownField },
    ]);
  });
});

describe('statusChangeSchema (11.4)', () => {
  it.each(
    ORDER_STATUSES.flatMap((from) =>
      ORDER_STATUSES.map((to): [OrderStatus, OrderStatus] => [from, to]),
    ),
  )(
    'accepts expectedStatus %s with status %s, since the transition rule is a 409, not a 400',
    (expectedStatus, status) => {
      expect(statusChangeSchema.parse({ status, expectedStatus })).toStrictEqual({
        status,
        expectedStatus,
      });
    },
  );

  it('rejects a missing status', () => {
    expect(fieldErrors(statusChangeSchema, { expectedStatus: 'PENDING' })).toEqual([
      { field: 'status', message: MSG.status },
    ]);
  });

  it.each(['DONE', 'in_progress', '', 1, null])('rejects status %j', (status) => {
    expect(fieldErrors(statusChangeSchema, { status, expectedStatus: 'PENDING' })).toEqual([
      { field: 'status', message: MSG.status },
    ]);
  });

  it('rejects a missing expectedStatus', () => {
    expect(fieldErrors(statusChangeSchema, { status: 'IN_PROGRESS' })).toEqual([
      { field: 'expectedStatus', message: MSG.expectedStatus },
    ]);
  });

  it.each(['DONE', 'pending', '', 0, null])('rejects expectedStatus %j', (expectedStatus) => {
    expect(fieldErrors(statusChangeSchema, { status: 'IN_PROGRESS', expectedStatus })).toEqual([
      { field: 'expectedStatus', message: MSG.expectedStatus },
    ]);
  });

  it('rejects an extra field with Unknown field', () => {
    const body = { status: 'IN_PROGRESS', expectedStatus: 'PENDING', id: 42 };
    expect(fieldErrors(statusChangeSchema, body)).toEqual([
      { field: 'id', message: MSG.unknownField },
    ]);
  });

  it('lists both fields for an empty body', () => {
    expect(fieldErrors(statusChangeSchema, {})).toEqual([
      { field: 'status', message: MSG.status },
      { field: 'expectedStatus', message: MSG.expectedStatus },
    ]);
  });
});

describe('orderIdSchema (4.13, 11.4)', () => {
  it.each([
    ['1', 1],
    ['42', 42],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
  ])('reads %j as the number %i', (id, expected) => {
    expect(orderIdSchema.parse(id)).toBe(expected);
  });

  it.each([
    '0',
    '01',
    'abc',
    '9007199254740993',
    '9007199254740992',
    '12345678901234567',
    '-1',
    '1.5',
    '1e3',
    ' 1',
    '',
  ])('rejects %j with Order id must be a positive whole number', (id) => {
    const result = orderIdSchema.safeParse(id);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([MSG.orderId]);
  });
});

describe('listOrdersQuerySchema', () => {
  it('uses page 1, limit 20, sort priority and order desc when they are omitted (4.3, 4.8)', () => {
    const query = listOrdersQuerySchema.parse({});
    expect(query).toEqual({ page: 1, limit: 20, sort: 'priority', order: 'desc' });
    expect(query.status).toBeUndefined();
  });

  it('reads the query values as numbers and enums', () => {
    const query = listOrdersQuerySchema.parse({
      status: 'IN_PROGRESS',
      sort: 'dueDate',
      order: 'asc',
      page: '3',
      limit: '50',
    });
    expect(query).toStrictEqual({
      status: 'IN_PROGRESS',
      sort: 'dueDate',
      order: 'asc',
      page: 3,
      limit: 50,
    });
  });

  describe('status (4.5, 4.6, 4.9)', () => {
    it.each(ORDER_STATUSES)('keeps %s', (status) => {
      expect(listOrdersQuerySchema.parse({ status }).status).toBe(status);
    });

    it('reads an empty status as every status', () => {
      expect(listOrdersQuerySchema.parse({ status: '' }).status).toBeUndefined();
    });

    it.each(['DONE', 'pending', 'all', ' '])('rejects %j', (status) => {
      expect(fieldErrors(listOrdersQuerySchema, { status })).toEqual([
        { field: 'status', message: MSG.status },
      ]);
    });
  });

  describe('sort and order (4.7, 4.9)', () => {
    it.each(['priority', 'dueDate', 'createdAt'])('keeps sort %s', (sort) => {
      expect(listOrdersQuerySchema.parse({ sort }).sort).toBe(sort);
    });

    it.each(['name', 'quantity', 'PRIORITY', ''])('rejects sort %j', (sort) => {
      expect(fieldErrors(listOrdersQuerySchema, { sort })).toEqual([
        { field: 'sort', message: MSG.sort },
      ]);
    });

    it.each(['asc', 'desc'])('keeps order %s', (order) => {
      expect(listOrdersQuerySchema.parse({ order }).order).toBe(order);
    });

    it.each(['up', 'DESC', ''])('rejects order %j', (order) => {
      expect(fieldErrors(listOrdersQuerySchema, { order })).toEqual([
        { field: 'order', message: MSG.order },
      ]);
    });
  });

  describe('page and limit (4.3, 4.4)', () => {
    it.each([
      ['1', 1],
      ['2', 2],
      ['999999999', 999_999_999],
    ])('reads page %j as %i', (page, expected) => {
      expect(listOrdersQuerySchema.parse({ page }).page).toBe(expected);
    });

    it.each(['0', '007', '1234567890', '-1', '1.5', '1e3', 'abc', ' 1', ''])(
      'rejects page %j',
      (page) => {
        expect(fieldErrors(listOrdersQuerySchema, { page })).toEqual([
          { field: 'page', message: MSG.page },
        ]);
      },
    );

    it.each([
      ['1', 1],
      ['20', 20],
      ['100', 100],
    ])('reads limit %j as %i', (limit, expected) => {
      expect(listOrdersQuerySchema.parse({ limit }).limit).toBe(expected);
    });

    it.each(['0', '101', '1000', '020', '-5', '2.5', 'ten', ''])('rejects limit %j', (limit) => {
      expect(fieldErrors(listOrdersQuerySchema, { limit })).toEqual([
        { field: 'limit', message: MSG.limit },
      ]);
    });
  });

  it('ignores an unknown query parameter and leaves it out of the output', () => {
    const query = listOrdersQuerySchema.parse({ page: '2', utm_source: 'mail' });
    expect(query).not.toHaveProperty('utm_source');
    expect(query.page).toBe(2);
  });

  it.each([
    ['status', ['PENDING', 'COMPLETED'], MSG.status],
    ['sort', ['priority', 'dueDate'], MSG.sort],
    ['order', ['asc', 'desc'], MSG.order],
    ['page', ['1', '2'], MSG.page],
    ['limit', ['20', '50'], MSG.limit],
  ])('rejects a repeated %s parameter, which arrives as an array', (field, values, message) => {
    expect(fieldErrors(listOrdersQuerySchema, { [field]: values })).toEqual([{ field, message }]);
  });

  it('names each invalid parameter once', () => {
    const query = { status: 'x', sort: 'x', order: 'x', page: '0', limit: '0' };
    expect(fieldErrors(listOrdersQuerySchema, query)).toEqual([
      { field: 'status', message: MSG.status },
      { field: 'sort', message: MSG.sort },
      { field: 'order', message: MSG.order },
      { field: 'page', message: MSG.page },
      { field: 'limit', message: MSG.limit },
    ]);
  });
});

describe('loginSchema (1.2, 1.5)', () => {
  it('keeps the username and password exactly as typed, spaces included', () => {
    const body = { username: 'manager', password: ' correct horse ' };
    expect(loginSchema.parse(body)).toStrictEqual(body);
  });

  it('rejects an empty username with Enter your username', () => {
    expect(fieldErrors(loginSchema, { username: '', password: 'secret' })).toEqual([
      { field: 'username', message: MSG.username },
    ]);
  });

  it('rejects an empty password with Enter your password', () => {
    expect(fieldErrors(loginSchema, { username: 'manager', password: '' })).toEqual([
      { field: 'password', message: MSG.password },
    ]);
  });

  it('lists both fields when both are empty', () => {
    expect(fieldErrors(loginSchema, { username: '', password: '' })).toEqual([
      { field: 'username', message: MSG.username },
      { field: 'password', message: MSG.password },
    ]);
  });

  it.each([42, null, ['manager']])('rejects username %j, which is not a string', (username) => {
    expect(fieldErrors(loginSchema, { username, password: 'secret' })).toEqual([
      { field: 'username', message: MSG.username },
    ]);
  });

  it('rejects a missing password', () => {
    expect(fieldErrors(loginSchema, { username: 'manager' })).toEqual([
      { field: 'password', message: MSG.password },
    ]);
  });

  it('rejects an extra field with Unknown field', () => {
    const body = { username: 'manager', password: 'secret', remember: true };
    expect(fieldErrors(loginSchema, body)).toEqual([
      { field: 'remember', message: MSG.unknownField },
    ]);
  });
});

describe('orderSchema (4.1)', () => {
  it('accepts an Order as the API returns it', () => {
    expect(orderSchema.parse(ORDER)).toStrictEqual(ORDER);
  });

  it('drops a field it does not know, so a new API field never breaks the SPA', () => {
    expect(orderSchema.parse({ ...ORDER, colour: 'amber' })).toStrictEqual(ORDER);
  });

  it.each(Object.keys(ORDER))('rejects an Order without %s', (field) => {
    const order = Object.fromEntries(Object.entries(ORDER).filter(([key]) => key !== field));
    expect(fieldErrors(orderSchema, order).map((e) => e.field)).toEqual([field]);
  });

  it.each<[keyof Order, unknown]>([
    ['id', 0],
    ['id', 1.5],
    ['productName', 42],
    ['quantity', 1.5],
    ['quantity', '1200'],
    ['status', 'DONE'],
    ['dueDate', '2026-02-30'],
    ['dueDate', '2026-12-28T00:00:00.000Z'],
    ['createdAt', '2026-12-18T09:00:00.000+01:00'],
    ['createdAt', '2026-12-18 09:00:00'],
    ['updatedAt', '2026-12-18T09:00:00.000'],
    ['updatedAt', '2026-12-18'],
    ['priority', 101],
    ['priority', -1],
    ['priority', 70.5],
  ])('rejects an Order whose %s is %j', (field, value) => {
    expect(fieldErrors(orderSchema, { ...ORDER, [field]: value }).map((e) => e.field)).toEqual([
      field,
    ]);
  });
});

describe('orderListResponseSchema (4.2)', () => {
  const LIST = { data: [ORDER], page: 1, limit: 20, total: 1 };

  it('accepts a page of orders', () => {
    expect(orderListResponseSchema.parse(LIST)).toStrictEqual(LIST);
  });

  it('accepts a page past the end: no orders and the real total (4.11)', () => {
    const list = { data: [], page: 4, limit: 20, total: 50 };
    expect(orderListResponseSchema.parse(list)).toStrictEqual(list);
  });

  it('names an invalid field inside data by its full path', () => {
    const list = { ...LIST, data: [ORDER, { ...ORDER, id: 43, priority: 101 }], total: 2 };
    expect(fieldErrors(orderListResponseSchema, list).map((e) => e.field)).toEqual([
      'data.1.priority',
    ]);
  });

  it.each<[keyof typeof LIST, unknown]>([
    ['data', null],
    ['page', 0],
    ['page', '1'],
    ['limit', 0],
    ['total', -1],
    ['total', 1.5],
  ])('rejects a list whose %s is %j', (field, value) => {
    expect(
      fieldErrors(orderListResponseSchema, { ...LIST, [field]: value }).map((e) => e.field),
    ).toEqual([field]);
  });
});

describe('loginResponseSchema (1.3)', () => {
  it('accepts { token } and drops any other field', () => {
    expect(
      loginResponseSchema.parse({ token: 'header.payload.signature', expiresIn: 28_800 }),
    ).toStrictEqual({ token: 'header.payload.signature' });
  });

  it.each([{}, { token: 42 }, { token: null }])('rejects %j', (body) => {
    expect(fieldErrors(loginResponseSchema, body).map((e) => e.field)).toEqual(['token']);
  });
});

describe('errorEnvelopeSchema (14.1)', () => {
  it('accepts a validation error with details', () => {
    const envelope = {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Some fields are invalid, see details',
        details: [{ field: 'quantity', message: MSG.quantity }],
      },
    };
    expect(errorEnvelopeSchema.parse(envelope)).toStrictEqual(envelope);
  });

  it('accepts an error without details', () => {
    const envelope = { error: { code: 'ORDER_NOT_FOUND', message: 'No order with id 42' } };
    expect(errorEnvelopeSchema.parse(envelope)).toStrictEqual(envelope);
  });

  it('accepts a code the SPA does not know yet, since code is any string', () => {
    const envelope = { error: { code: 'SOMETHING_NEW', message: 'Something new happened' } };
    expect(errorEnvelopeSchema.parse(envelope)).toStrictEqual(envelope);
  });

  it.each([
    [{ error: { code: 'NOT_FOUND' } }, 'error.message'],
    [{ error: { message: 'This endpoint does not exist' } }, 'error.code'],
    [
      { error: { code: 'VALIDATION_ERROR', message: 'x', details: [{ field: 'q' }] } },
      'error.details.0.message',
    ],
    [{ message: 'Something went wrong' }, 'error'],
  ])('rejects %j at %s', (body, field) => {
    expect(fieldErrors(errorEnvelopeSchema, body).map((e) => e.field)).toEqual([field]);
  });
});

describe('toFieldErrors (14.2)', () => {
  it('returns no entries for no issues', () => {
    expect(toFieldErrors([])).toEqual([]);
  });

  it('joins a nested path with dots', () => {
    const issues: z.core.$ZodIssue[] = [
      { code: 'custom', path: ['data', 0, 'quantity'], message: 'Bad quantity' },
    ];
    expect(toFieldErrors(issues)).toEqual([{ field: 'data.0.quantity', message: 'Bad quantity' }]);
  });

  it('keeps only the first message of a field that has several issues', () => {
    const issues: z.core.$ZodIssue[] = [
      { code: 'custom', path: ['quantity'], message: 'First' },
      { code: 'custom', path: ['dueDate'], message: 'Other field' },
      { code: 'custom', path: ['quantity'], message: 'Second' },
    ];
    expect(toFieldErrors(issues)).toEqual([
      { field: 'quantity', message: 'First' },
      { field: 'dueDate', message: 'Other field' },
    ]);
  });

  it('gives each unknown key its own entry, named by the key', () => {
    const issues: z.core.$ZodIssue[] = [
      { code: 'unrecognized_keys', path: [], keys: ['id', 'status'], message: 'Unknown field' },
    ];
    expect(toFieldErrors(issues)).toEqual([
      { field: 'id', message: 'Unknown field' },
      { field: 'status', message: 'Unknown field' },
    ]);
  });

  it('prefixes an unknown key inside a nested object with the object path', () => {
    const issues: z.core.$ZodIssue[] = [
      { code: 'unrecognized_keys', path: ['error'], keys: ['stack'], message: 'Unknown field' },
    ];
    expect(toFieldErrors(issues)).toEqual([{ field: 'error.stack', message: 'Unknown field' }]);
  });

  it.each([[[]], [null], ['text'], [42]])(
    'reports a body of %j, which is not an object, under the field body',
    (body) => {
      const errors = fieldErrors(createOrderSchema(TODAY), body);
      expect(errors.map((e) => e.field)).toEqual(['body']);
      // The wording is zod's own; it only has to say something other than the unknown-key message.
      expect(errors[0]?.message).toMatch(/\S/);
      expect(errors[0]?.message).not.toBe(MSG.unknownField);
    },
  );
});

// These assertions are checked by `npm run typecheck -w shared`; at run time they do nothing.
describe('exported types', () => {
  it('ErrorCode holds exactly the codes of design §8', () => {
    expectTypeOf<ErrorCode>().toEqualTypeOf<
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
      | 'INTERNAL_ERROR'
    >();
  });

  it('FieldError is { field, message }, and the envelope details are FieldError[]', () => {
    expectTypeOf<FieldError>().toEqualTypeOf<{ field: string; message: string }>();
    expectTypeOf<ErrorEnvelope>().toEqualTypeOf<{
      error: { code: string; message: string; details?: FieldError[] | undefined };
    }>();
  });

  it('Order has exactly the eight fields of 4.1', () => {
    expectTypeOf<Order>().toEqualTypeOf<{
      id: number;
      productName: string;
      quantity: number;
      status: OrderStatus;
      dueDate: string;
      createdAt: string;
      updatedAt: string;
      priority: number;
    }>();
    expectTypeOf<OrderListResponse>().toEqualTypeOf<{
      data: Order[];
      page: number;
      limit: number;
      total: number;
    }>();
  });

  it('the request types are the parsed values the server works with', () => {
    expectTypeOf<CreateOrderInput>().toEqualTypeOf<{
      productName: string;
      quantity: number;
      dueDate: string;
    }>();
    expectTypeOf<StatusChange>().toEqualTypeOf<{
      status: OrderStatus;
      expectedStatus: OrderStatus;
    }>();
    expectTypeOf<ListOrdersQuery>().toEqualTypeOf<{
      status?: OrderStatus | undefined;
      sort: 'priority' | 'dueDate' | 'createdAt';
      order: 'asc' | 'desc';
      page: number;
      limit: number;
    }>();
    expectTypeOf<LoginInput>().toEqualTypeOf<{ username: string; password: string }>();
    expectTypeOf<LoginResponse>().toEqualTypeOf<{ token: string }>();
    expectTypeOf<z.infer<typeof orderIdSchema>>().toEqualTypeOf<number>();
  });
});
