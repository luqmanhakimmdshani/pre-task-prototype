// Priority score of an order (design §5.2, requirements 12.1-12.5, 12.7).
import { daysBetween } from './dates.js';
import type { IsoDate } from './dates.js';
import type { OrderStatus } from './status.js';

/** A priority score together with the values it is computed from. */
export interface PriorityParts {
  /** `daysBetween(today, dueDate)`: whole days from today to the due date, negative when overdue. */
  daysUntilDue: number;
  /** How close the due date is, from 0 to 1; exactly 1 when overdue or due today. */
  urgency: number;
  /** How large the quantity is, from 0 (1 unit) to 1 (10,000 units or more). */
  volume: number;
  /** The priority: a whole number from 0 to 100, and 0 for a COMPLETED order. */
  score: number;
}

// The only TypeScript copy of the formula (FR-12, 12.7). The server's SQL mirror changes with it.
export function priorityParts(
  order: { quantity: number; dueDate: IsoDate; status: OrderStatus },
  today: IsoDate,
): PriorityParts {
  const days = daysBetween(today, order.dueDate);
  // For an overdue order days < 0, so 1 - days / 30 is above 1 and the clamp gives urgency 1 (12.2).
  const urgency = Math.min(1, Math.max(0, 1 - days / 30));
  const volume = Math.min(1, Math.max(0, Math.log10(order.quantity) / 4));
  // Math.floor(x + 0.5) rounds halves up (12.1) and matches the SQL CAST(x + 0.5 AS INTEGER).
  // Keep the operations in this order: the SQL mirror repeats them, so both give the same double.
  const score =
    order.status === 'COMPLETED' ? 0 : Math.floor(100 * (0.6 * urgency + 0.4 * volume) + 0.5);
  return { daysUntilDue: days, urgency, volume, score };
}

/** The priority of an order on `today`: a whole number from 0 to 100 (12.1). */
export function priority(
  order: { quantity: number; dueDate: IsoDate; status: OrderStatus },
  today: IsoDate,
): number {
  return priorityParts(order, today).score;
}
