// The fetch wrapper between the Pinia stores and the REST API (design §10.1, §10.2, requirements
// 1.9, 2.4, 7.2-7.4, 22.2). It imports no store: main.ts passes the session and connection
// callbacks in through configureApi(), so there is no import cycle.
import {
  errorEnvelopeSchema,
  loginResponseSchema,
  orderListResponseSchema,
  orderSchema,
} from '@sudu/shared';
import type {
  CreateOrderInput,
  ErrorCode,
  FieldError,
  ListOrdersQuery,
  LoginInput,
  LoginResponse,
  Order,
  OrderListResponse,
  StatusChange,
} from '@sudu/shared';

// 7.3: no answer within 90 seconds is a failure. Render's free instance can take about a minute
// to start (design §15).
const TIMEOUT_MS = 90_000;
// 7.2: after 3 seconds without an answer the SPA says the server is waking.
const SLOW_NOTICE_MS = 3_000;

// The order-list query fields, in the order the URL lists them (design §6.3).
const QUERY_KEYS: readonly (keyof ListOrdersQuery)[] = ['status', 'sort', 'order', 'page', 'limit'];

// Every ErrorCode. As a Record, this fails to compile when ErrorCode gains or loses a code that
// is not changed here too.
const ERROR_CODES: Record<ErrorCode, true> = {
  VALIDATION_ERROR: true,
  UNAUTHORIZED: true,
  INVALID_CREDENTIALS: true,
  ORDER_NOT_FOUND: true,
  NOT_FOUND: true,
  INVALID_TRANSITION: true,
  STALE_STATUS: true,
  PAYLOAD_TOO_LARGE: true,
  UNSUPPORTED_MEDIA_TYPE: true,
  BAD_REQUEST: true,
  RATE_LIMITED: true,
  INTERNAL_ERROR: true,
};

/**
 * How a request failed: the API answered with an error (`http`), could not be reached
 * (`network`), did not answer within 90 seconds (`timeout`), or answered with a body that is
 * not JSON of the expected shape (`bad-response`).
 */
export type ApiErrorKind = 'http' | 'network' | 'timeout' | 'bad-response';

/** What an ApiError is made from. Only an `http` error carries the API's status, code and details. */
export type ApiErrorInit =
  | {
      kind: 'http';
      status: number;
      code: ErrorCode;
      message: string;
      details?: FieldError[] | undefined;
    }
  | { kind: Exclude<ApiErrorKind, 'http'>; message: string; cause?: unknown };

/**
 * The only error the request functions throw. For kind `http` the message is the API's own
 * text, written for the Manager (1.9); for the other kinds it is meant for developers.
 */
export class ApiError extends Error {
  override name = 'ApiError';
  readonly kind: ApiErrorKind;
  /** The HTTP status; kind `http` only. */
  readonly status: number | undefined = undefined;
  /** The API's error code; kind `http` only. */
  readonly code: ErrorCode | undefined = undefined;
  /** The invalid fields of a `VALIDATION_ERROR`; kind `http` only, absent for other codes. */
  readonly details: FieldError[] | undefined = undefined;

  constructor(init: ApiErrorInit) {
    super(init.message, 'cause' in init ? { cause: init.cause } : undefined);
    this.kind = init.kind;
    if (init.kind === 'http') {
      this.status = init.status;
      this.code = init.code;
      this.details = init.details;
    }
  }
}

/** The options of configureApi(). Each one is optional and has a default. */
export interface ApiOptions {
  /**
   * The API's base URL, such as `https://api.example.com`; a trailing slash is dropped.
   * Default: `VITE_API_URL`, else `''`, the SPA's own origin (22.2).
   */
  baseUrl?: string;
  /** The signed-in token, or null. Read before each request except sign-in. Default: none. */
  getToken?: () => string | null | undefined;
  /** Called once when a request other than sign-in gets a 401, before its error is thrown (2.4). */
  onUnauthorized?: () => void;
  /** Called once when a request has had no answer for 3 seconds (7.2). */
  onSlowStart?: () => void;
  /** Called when a request that called onSlowStart ends, whatever the outcome (7.2). */
  onSlowEnd?: () => void;
}

let options: ApiOptions = {};

/** Sets the options for every later request. Each call replaces all the options set before. */
export function configureApi(next: ApiOptions): void {
  options = { ...next };
}

/** Signs in (1.3). Sends no token; a 401 here means wrong credentials, so it ends no session. */
export function login(input: LoginInput): Promise<LoginResponse> {
  const { username, password } = input;
  return request(
    { method: 'POST', path: '/api/auth/login', body: { username, password }, signedIn: false },
    loginResponseSchema,
  );
}

/** One page of orders (4.2). Only the query's own fields reach the URL; an unset one is left out. */
export function listOrders(query: ListOrdersQuery): Promise<OrderListResponse> {
  const params = new URLSearchParams();
  for (const key of QUERY_KEYS) {
    const value = query[key];
    if (value !== undefined) params.set(key, String(value));
  }
  return request(
    { method: 'GET', path: `/api/orders?${params.toString()}`, signedIn: true },
    orderListResponseSchema,
  );
}

/** One order (4.12), such as after a 409 (10.9). */
export function getOrder(id: number): Promise<Order> {
  return request({ method: 'GET', path: orderPath(id), signedIn: true }, orderSchema);
}

/** Creates an order (9.1). The API answers 201 with the stored order. */
export function createOrder(input: CreateOrderInput): Promise<Order> {
  const { productName, quantity, dueDate } = input;
  return request(
    {
      method: 'POST',
      path: '/api/orders',
      body: { productName, quantity, dueDate },
      signedIn: true,
    },
    orderSchema,
  );
}

/** Moves an order one step forward, guarded by the status the SPA last saw (11.1, 11.2). */
export function changeStatus(id: number, change: StatusChange): Promise<Order> {
  const { status, expectedStatus } = change;
  return request(
    { method: 'PATCH', path: orderPath(id), body: { status, expectedStatus }, signedIn: true },
    orderSchema,
  );
}

// One API call: method and path, the JSON body if any, and whether the Manager's token goes with
// it (every call but sign-in).
interface Call {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  body?: object;
  signedIn: boolean;
}

// The status and the whole body of an answer.
interface Answer {
  status: number;
  ok: boolean;
  text: string;
}

// The one zod method this module calls, typed here so the client does not import zod itself.
interface ResponseSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

async function request<T>(call: Call, schema: ResponseSchema<T>): Promise<T> {
  // Read once, so that a configureApi() during the request cannot pair a start with another end.
  const { getToken, onUnauthorized, onSlowStart, onSlowEnd } = options;

  const headers: Record<string, string> = {};
  if (call.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = call.signedIn ? getToken?.() : undefined;
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const init: RequestInit = { method: call.method, headers };
  if (call.body !== undefined) init.body = JSON.stringify(call.body);

  // One waking timer per request: a slow request starts the notice and ends it when it settles.
  let slow = false;
  const slowTimer = setTimeout(() => {
    slow = true;
    onSlowStart?.();
  }, SLOW_NOTICE_MS);
  try {
    const answer = await exchange(`${baseUrl()}${call.path}`, init);
    if (answer.status === 401 && call.signedIn) onUnauthorized?.();
    return read(answer, schema);
  } finally {
    clearTimeout(slowTimer);
    if (slow) onSlowEnd?.();
  }
}

// Sends the request and reads the whole body within TIMEOUT_MS. Not getting both is a network
// error, or a timeout when the timer aborted the request.
async function exchange(url: string, init: RequestInit): Promise<Answer> {
  const controller = new AbortController();
  // The timer aborts with this reason, which marks the abort as a timeout. Any other abort, or
  // any other failure of fetch, is a network error.
  const timeout = new DOMException('No answer from the API within 90 seconds', 'TimeoutError');
  const timer = setTimeout(() => controller.abort(timeout), TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    return { status: response.status, ok: response.ok, text: await response.text() };
  } catch (error) {
    if (controller.signal.reason === timeout) {
      throw new ApiError({ kind: 'timeout', message: timeout.message });
    }
    throw new ApiError({ kind: 'network', message: 'The API could not be reached', cause: error });
  } finally {
    clearTimeout(timer);
  }
}

// The parsed success body, or the ApiError of an error answer (7.4, 14.1). Unknown keys are
// stripped by the shared schemas, so a field added by the API never breaks the SPA.
function read<T>(answer: Answer, schema: ResponseSchema<T>): T {
  const body = parseJson(answer.text);
  if (answer.ok) {
    const parsed = schema.safeParse(body);
    if (parsed.success) return parsed.data;
    throw badResponse(answer.status);
  }
  const envelope = errorEnvelopeSchema.safeParse(body);
  if (!envelope.success) throw badResponse(answer.status);
  const { code, message, details } = envelope.data.error;
  throw new ApiError({
    kind: 'http',
    status: answer.status,
    code: errorCode(code, answer.status),
    message,
    details,
  });
}

// The body as JSON, or undefined when it is not JSON. JSON.parse never returns undefined and no
// response schema accepts it, so a body that is not JSON fails its schema check.
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function badResponse(status: number): ApiError {
  return new ApiError({
    kind: 'bad-response',
    message: `The API answered ${status} with a body that is not JSON of the expected shape`,
  });
}

// The envelope's code as an ErrorCode. A code this build does not know, sent by a newer API,
// reads as the API's own catch-all for the status (design §8); the status and message stay.
function errorCode(code: string, status: number): ErrorCode {
  if (isErrorCode(code)) return code;
  return status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST';
}

function isErrorCode(code: string): code is ErrorCode {
  return Object.hasOwn(ERROR_CODES, code);
}

// The path of one order. encodeURIComponent keeps the id inside one path segment.
function orderPath(id: number): string {
  return `/api/orders/${encodeURIComponent(id)}`;
}

// The configured base URL, else VITE_API_URL, read at each request; '' is the SPA's own origin
// (22.2). An unset VITE_API_URL is undefined at run time, whatever its declared type says.
function baseUrl(): string {
  return (options.baseUrl ?? import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');
}
