// Order statuses and the forward-only transition rule (design §5.1, requirements 3.4, 10.1–10.3, 11.6).

export const ORDER_STATUSES = ['PENDING', 'IN_PROGRESS', 'COMPLETED'] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: 'Pending',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
};

/** The status one step forward from `s`, or `null` when `s` is the last one. */
export function nextStatus(s: OrderStatus): OrderStatus | null {
  // No default branch: a status added to ORDER_STATUSES without a case here fails to compile.
  switch (s) {
    case 'PENDING':
      return 'IN_PROGRESS';
    case 'IN_PROGRESS':
      return 'COMPLETED';
    case 'COMPLETED':
      return null;
  }
}

/** True only for one step forward. Skipped steps, backward moves and same-status moves are false. */
export function isForwardStep(from: OrderStatus, to: OrderStatus): boolean {
  return nextStatus(from) === to;
}
