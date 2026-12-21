import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { IsoDate, Order } from '@sudu/shared';
import OverdueFlag from './OverdueFlag.vue';

// The order fields OverdueFlag reads.
type FlaggedOrder = Pick<Order, 'dueDate' | 'status'>;

// A fixed date, so nothing reads the clock.
const TODAY: IsoDate = '2026-12-18';

describe('an overdue order', () => {
  it('shows the stamp Overdue 3 d, hidden from assistive technology, when 3 days overdue', () => {
    const order: FlaggedOrder = { dueDate: '2026-12-15', status: 'PENDING' };

    const wrapper = mount(OverdueFlag, { props: { order, today: TODAY } });

    expect(wrapper.get('[aria-hidden="true"]').text()).toBe('Overdue 3 d');
  });

  it('reads Overdue 3 days from visually hidden text when 3 days overdue', () => {
    const order: FlaggedOrder = { dueDate: '2026-12-15', status: 'PENDING' };

    const wrapper = mount(OverdueFlag, { props: { order, today: TODAY } });

    const spoken = wrapper.get('.visually-hidden');
    expect(spoken.text()).toBe('Overdue 3 days');
    // Outside the hidden stamp, or assistive technology would skip it too (6.3).
    expect(spoken.element.closest('[aria-hidden="true"]')).toBeNull();
  });

  it('shows Overdue 1 d and reads Overdue 1 day when due yesterday', () => {
    const order: FlaggedOrder = { dueDate: '2026-12-17', status: 'IN_PROGRESS' };

    const wrapper = mount(OverdueFlag, { props: { order, today: TODAY } });

    expect(wrapper.get('[aria-hidden="true"]').text()).toBe('Overdue 1 d');
    expect(wrapper.get('.visually-hidden').text()).toBe('Overdue 1 day');
  });
});

describe('no flag', () => {
  it('renders nothing for an order due today, which is not overdue', () => {
    const order: FlaggedOrder = { dueDate: '2026-12-18', status: 'PENDING' };

    const wrapper = mount(OverdueFlag, { props: { order, today: TODAY } });

    expect(wrapper.findAll('*')).toHaveLength(0);
    expect(wrapper.text()).toBe('');
  });

  it('renders nothing for an order due tomorrow', () => {
    const order: FlaggedOrder = { dueDate: '2026-12-19', status: 'IN_PROGRESS' };

    const wrapper = mount(OverdueFlag, { props: { order, today: TODAY } });

    expect(wrapper.findAll('*')).toHaveLength(0);
    expect(wrapper.text()).toBe('');
  });

  it('renders nothing for a COMPLETED order past its due date', () => {
    const order: FlaggedOrder = { dueDate: '2026-12-15', status: 'COMPLETED' };

    const wrapper = mount(OverdueFlag, { props: { order, today: TODAY } });

    expect(wrapper.findAll('*')).toHaveLength(0);
    expect(wrapper.text()).toBe('');
  });
});
