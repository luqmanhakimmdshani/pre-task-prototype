// Display formats of the order list and the priority explanation (design §10.4, §10.5,
// requirements 3.2, 3.3, 6.1, 6.3, 13.1-13.3, 13.6).
import { daysBetween } from '@sudu/shared';
import type { IsoDate, Order } from '@sudu/shared';

/** The order fields the priority explanation is written from. */
type ExplainedOrder = Pick<Order, 'dueDate' | 'quantity' | 'status'>;

// Fixed to en-US, so the separator is a comma whatever the browser's locale (3.3).
const QUANTITY_FORMAT = new Intl.NumberFormat('en-US');

/** The display ID: `PO-` and the id padded to six digits, `PO-000042`; longer ids in full (3.2). */
export function formatOrderId(id: number): string {
  return `PO-${String(id).padStart(6, '0')}`;
}

/** A quantity with comma thousands separators, such as `1,200` (3.3). */
export function formatQuantity(n: number): string {
  return QUANTITY_FORMAT.format(n);
}

/** The visible overdue flag, such as `Overdue 3 d` (6.1). */
export function overdueShort(n: number): string {
  return `Overdue ${n} d`;
}

/** The overdue flag as assistive technology reads it: `Overdue 3 days` or `Overdue 1 day` (6.3). */
export function overdueSpoken(n: number): string {
  return n === 1 ? 'Overdue 1 day' : `Overdue ${n} days`;
}

// The due-date part of the explanation (13.2), from the whole days between today and the due date.
function duePart(dueDate: IsoDate, today: IsoDate): string {
  const days = daysBetween(today, dueDate);
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due in 1 day';
  if (days > 1) return `Due in ${days} days`;
  return overdueSpoken(-days);
}

// The quantity part of the explanation (13.2).
function quantityPart(quantity: number): string {
  return quantity === 1 ? '1 unit' : `${formatQuantity(quantity)} units`;
}

/**
 * The priority tooltip (13.1-13.3), such as `Due in 10 days · 1,200 units → 71`. `score` is the
 * API's priority and is shown as given, never recomputed (3.6); `today` is the client's UTC date.
 * A COMPLETED order reads `Completed → 0`.
 */
export function explainPriority(order: ExplainedOrder, today: IsoDate, score: number): string {
  if (order.status === 'COMPLETED') return 'Completed → 0';
  return `${duePart(order.dueDate, today)} · ${quantityPart(order.quantity)} → ${score}`;
}

/**
 * The same explanation as assistive technology reads it (13.6), such as
 * `Due in 10 days, 1,200 units, priority 71`. A COMPLETED order reads `Completed, priority 0`.
 */
export function explainPrioritySpoken(
  order: ExplainedOrder,
  today: IsoDate,
  score: number,
): string {
  if (order.status === 'COMPLETED') return 'Completed, priority 0';
  return `${duePart(order.dueDate, today)}, ${quantityPart(order.quantity)}, priority ${score}`;
}
