// GET /api/orders, GET /api/orders/:id, POST /api/orders and PATCH /api/orders/:id (design §6.3;
// requirements 4.1-4.14, 9.1-9.4, 11.1-11.8). app.ts mounts the token check and the JSON body
// parser in front of this router (design §6.2 step 6). Each handler reads the clock once and
// validates its input before it calls the service (14.10).
import {
  createOrderSchema,
  listOrdersQuerySchema,
  orderIdSchema,
  statusChangeSchema,
} from '@sudu/shared';
import { Router } from 'express';
import type { Clock } from '../clock.js';
import type { OrderService } from '../services/order-service.js';
import { AppError, validationError } from './errors.js';
import { parseOrThrow } from './validate.js';

/** What the order routes need. */
export interface OrderRouterDeps {
  orders: OrderService;
  /** Read once per request (design §4.1). */
  clock: Clock;
}

/**
 * The `:id` path parameter as a number, or a thrown `400 VALIDATION_ERROR`. orderIdSchema checks a
 * bare string, so its issue has no path and toFieldErrors would name it `body`; the details name
 * the parameter `id` instead, its API name (14.2).
 */
function parseOrderId(raw: unknown): number {
  try {
    return parseOrThrow(orderIdSchema, raw);
  } catch (err) {
    if (err instanceof AppError && err.details !== undefined) {
      throw validationError(err.details.map(({ message }) => ({ field: 'id', message })));
    }
    throw err;
  }
}

/** The `/api/orders` routes. Errors go to errorHandler, which Express 5 reaches from any handler. */
export function createOrderRouter({ orders, clock }: OrderRouterDeps): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const at = clock.snapshot();
    const query = parseOrThrow(listOrdersQuerySchema, req.query);
    res.status(200).json(orders.list(query, at));
  });

  router.get('/:id', (req, res) => {
    const at = clock.snapshot();
    const id = parseOrderId(req.params.id);
    res.status(200).json(orders.get(id, at));
  });

  // The date rule uses the same snapshot as the timestamps and the returned priority (design §4.1).
  router.post('/', (req, res) => {
    const at = clock.snapshot();
    const input = parseOrThrow(createOrderSchema(at.today), req.body);
    const order = orders.create(input, at);
    res.status(201).set('Location', `/api/orders/${order.id}`).json(order);
  });

  // The id, then the body, both before the service, whose 404 and 409s follow them (11.8, 14.10).
  router.patch('/:id', (req, res) => {
    const at = clock.snapshot();
    const id = parseOrderId(req.params.id);
    const change = parseOrThrow(statusChangeSchema, req.body);
    res.status(200).json(orders.changeStatus(id, change, at));
  });

  return router;
}
