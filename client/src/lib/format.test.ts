import { describe, expect, it } from 'vitest';
import type { IsoDate } from '@sudu/shared';
import {
  explainPriority,
  explainPrioritySpoken,
  formatOrderId,
  formatQuantity,
  overdueShort,
  overdueSpoken,
} from './format.js';

// The order argument of explainPriority(), so each test builds exactly what the function reads.
type ExplainedOrder = Parameters<typeof explainPriority>[0];

// A fixed date, so nothing reads the clock. Each score below is the one priority() gives the
// order on this date, as the API would return it.
const TODAY: IsoDate = '2026-12-18';

describe('formatOrderId', () => {
  it('pads id 42 to six digits: PO-000042', () => {
    expect(formatOrderId(42)).toBe('PO-000042');
  });

  it('pads id 1 to six digits: PO-000001', () => {
    expect(formatOrderId(1)).toBe('PO-000001');
  });

  it('prints a six-digit id unchanged: PO-999999', () => {
    expect(formatOrderId(999_999)).toBe('PO-999999');
  });

  it('prints an id longer than six digits in full: PO-1234567', () => {
    expect(formatOrderId(1_234_567)).toBe('PO-1234567');
  });
});

describe('formatQuantity', () => {
  it('puts a comma thousands separator in 1200: 1,200', () => {
    expect(formatQuantity(1_200)).toBe('1,200');
  });

  it('puts both separators in exactly 1,000,000, the quantity cap', () => {
    expect(formatQuantity(1_000_000)).toBe('1,000,000');
  });

  it('prints a quantity under 1,000 without a separator: 999', () => {
    expect(formatQuantity(999)).toBe('999');
  });
});

describe('overdueShort', () => {
  it('writes the visible flag for 3 days overdue as Overdue 3 d', () => {
    expect(overdueShort(3)).toBe('Overdue 3 d');
  });

  it('keeps the short unit for 1 day overdue: Overdue 1 d', () => {
    expect(overdueShort(1)).toBe('Overdue 1 d');
  });
});

describe('overdueSpoken', () => {
  it('reads 1 day overdue in the singular: Overdue 1 day', () => {
    expect(overdueSpoken(1)).toBe('Overdue 1 day');
  });

  it('reads 3 days overdue in the plural: Overdue 3 days', () => {
    expect(overdueSpoken(3)).toBe('Overdue 3 days');
  });
});

describe('explainPriority', () => {
  it('explains 1,200 units due in 10 days with score 71 as in 13.1', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-28', quantity: 1_200, status: 'PENDING' };
    expect(explainPriority(order, TODAY, 71)).toBe('Due in 10 days · 1,200 units → 71');
  });

  it('words an order due today as Due today', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-18', quantity: 1_200, status: 'PENDING' };
    expect(explainPriority(order, TODAY, 91)).toBe('Due today · 1,200 units → 91');
  });

  it('words an order due tomorrow as Due in 1 day', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-19', quantity: 1_200, status: 'PENDING' };
    expect(explainPriority(order, TODAY, 89)).toBe('Due in 1 day · 1,200 units → 89');
  });

  it('words a quantity of one as 1 unit', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-28', quantity: 1, status: 'PENDING' };
    expect(explainPriority(order, TODAY, 40)).toBe('Due in 10 days · 1 unit → 40');
  });

  it('words an order 1 day overdue as Overdue 1 day', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-17', quantity: 1_200, status: 'IN_PROGRESS' };
    expect(explainPriority(order, TODAY, 91)).toBe('Overdue 1 day · 1,200 units → 91');
  });

  it('words an order 2 days overdue as Overdue 2 days', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-16', quantity: 500, status: 'IN_PROGRESS' };
    expect(explainPriority(order, TODAY, 87)).toBe('Overdue 2 days · 500 units → 87');
  });

  it('puts thousands separators in the quantity: 1,000,000 units', () => {
    const order: ExplainedOrder = { dueDate: '2027-02-16', quantity: 1_000_000, status: 'PENDING' };
    expect(explainPriority(order, TODAY, 40)).toBe('Due in 60 days · 1,000,000 units → 40');
  });

  it('shows the score it is given, the API priority, and never recomputes it', () => {
    // priority() gives this order 71 today; the explanation must still show the 12 it is given.
    const order: ExplainedOrder = { dueDate: '2026-12-28', quantity: 1_200, status: 'PENDING' };
    expect(explainPriority(order, TODAY, 12)).toBe('Due in 10 days · 1,200 units → 12');
  });

  it('explains a COMPLETED order as Completed → 0', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-28', quantity: 1_200, status: 'COMPLETED' };
    expect(explainPriority(order, TODAY, 0)).toBe('Completed → 0');
  });

  it('explains a COMPLETED order past its due date as Completed → 0 whatever score it is given', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-16', quantity: 10_000, status: 'COMPLETED' };
    expect(explainPriority(order, TODAY, 55)).toBe('Completed → 0');
  });
});

describe('explainPrioritySpoken', () => {
  it('reads 1,200 units due in 10 days with score 71 as Due in 10 days, 1,200 units, priority 71', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-28', quantity: 1_200, status: 'PENDING' };
    expect(explainPrioritySpoken(order, TODAY, 71)).toBe(
      'Due in 10 days, 1,200 units, priority 71',
    );
  });

  it('reads an order due today as Due today', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-18', quantity: 1_200, status: 'PENDING' };
    expect(explainPrioritySpoken(order, TODAY, 91)).toBe('Due today, 1,200 units, priority 91');
  });

  it('reads an order due tomorrow as Due in 1 day', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-19', quantity: 1_200, status: 'PENDING' };
    expect(explainPrioritySpoken(order, TODAY, 89)).toBe('Due in 1 day, 1,200 units, priority 89');
  });

  it('reads a quantity of one as 1 unit', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-28', quantity: 1, status: 'PENDING' };
    expect(explainPrioritySpoken(order, TODAY, 40)).toBe('Due in 10 days, 1 unit, priority 40');
  });

  it('reads an order 1 day overdue as Overdue 1 day', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-17', quantity: 1_200, status: 'IN_PROGRESS' };
    expect(explainPrioritySpoken(order, TODAY, 91)).toBe('Overdue 1 day, 1,200 units, priority 91');
  });

  it('reads an order 2 days overdue as Overdue 2 days', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-16', quantity: 500, status: 'IN_PROGRESS' };
    expect(explainPrioritySpoken(order, TODAY, 87)).toBe('Overdue 2 days, 500 units, priority 87');
  });

  it('reads the score it is given, the API priority, and never recomputes it', () => {
    // priority() gives this order 71 today; the explanation must still read the 12 it is given.
    const order: ExplainedOrder = { dueDate: '2026-12-28', quantity: 1_200, status: 'PENDING' };
    expect(explainPrioritySpoken(order, TODAY, 12)).toBe(
      'Due in 10 days, 1,200 units, priority 12',
    );
  });

  it('reads a COMPLETED order as Completed, priority 0', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-28', quantity: 1_200, status: 'COMPLETED' };
    expect(explainPrioritySpoken(order, TODAY, 0)).toBe('Completed, priority 0');
  });

  it('reads a COMPLETED order past its due date as Completed, priority 0 whatever score it is given', () => {
    const order: ExplainedOrder = { dueDate: '2026-12-16', quantity: 10_000, status: 'COMPLETED' };
    expect(explainPrioritySpoken(order, TODAY, 55)).toBe('Completed, priority 0');
  });
});
