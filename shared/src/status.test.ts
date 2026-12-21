import { describe, expect, it } from 'vitest';
import {
  ORDER_STATUSES,
  STATUS_LABELS,
  isForwardStep,
  nextStatus,
  type OrderStatus,
} from './status.js';

describe('ORDER_STATUSES', () => {
  it('lists the three statuses in workflow order', () => {
    expect(ORDER_STATUSES).toStrictEqual(['PENDING', 'IN_PROGRESS', 'COMPLETED']);
  });
});

describe('STATUS_LABELS', () => {
  it('holds exactly the three sentence-case labels', () => {
    expect(STATUS_LABELS).toStrictEqual({
      PENDING: 'Pending',
      IN_PROGRESS: 'In progress',
      COMPLETED: 'Completed',
    });
  });
});

describe('nextStatus', () => {
  it('moves PENDING to IN_PROGRESS', () => {
    expect(nextStatus('PENDING')).toBe('IN_PROGRESS');
  });

  it('moves IN_PROGRESS to COMPLETED', () => {
    expect(nextStatus('IN_PROGRESS')).toBe('COMPLETED');
  });

  it('returns null for COMPLETED, which has no next status', () => {
    expect(nextStatus('COMPLETED')).toBeNull();
  });
});

describe('isForwardStep', () => {
  it('allows PENDING -> IN_PROGRESS', () => {
    expect(isForwardStep('PENDING', 'IN_PROGRESS')).toBe(true);
  });

  it('allows IN_PROGRESS -> COMPLETED', () => {
    expect(isForwardStep('IN_PROGRESS', 'COMPLETED')).toBe(true);
  });

  it('rejects PENDING -> COMPLETED, which skips IN_PROGRESS', () => {
    expect(isForwardStep('PENDING', 'COMPLETED')).toBe(false);
  });

  it.each<[OrderStatus, OrderStatus]>([
    ['IN_PROGRESS', 'PENDING'],
    ['COMPLETED', 'IN_PROGRESS'],
    ['COMPLETED', 'PENDING'],
  ])('rejects the backward move %s -> %s', (from, to) => {
    expect(isForwardStep(from, to)).toBe(false);
  });

  it.each<[OrderStatus, OrderStatus]>([
    ['PENDING', 'PENDING'],
    ['IN_PROGRESS', 'IN_PROGRESS'],
    ['COMPLETED', 'COMPLETED'],
  ])('rejects %s -> %s, a move to the same status', (from, to) => {
    expect(isForwardStep(from, to)).toBe(false);
  });

  it.each<OrderStatus>(['PENDING', 'IN_PROGRESS', 'COMPLETED'])(
    'rejects COMPLETED -> %s, since nothing follows COMPLETED',
    (to) => {
      expect(isForwardStep('COMPLETED', to)).toBe(false);
    },
  );

  it('allows exactly two of the nine status pairs', () => {
    const allowed = ORDER_STATUSES.flatMap((from) =>
      ORDER_STATUSES.filter((to) => isForwardStep(from, to)).map((to) => `${from} -> ${to}`),
    );
    expect(allowed).toStrictEqual(['PENDING -> IN_PROGRESS', 'IN_PROGRESS -> COMPLETED']);
  });
});
