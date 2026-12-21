import type { Order } from '@sudu/shared';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { Pinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { useOrdersStore } from '../stores/orders.js';
import StatusAction from './StatusAction.vue';

// An order as the API returns it (4.1). Each test copies it with the status it needs.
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

// Each host is mounted into the document, so focus really moves, and is unmounted after its test.
enableAutoUnmount(afterEach);

// A real Pinia per test (design 14.1). advance() is replaced, so no request is sent.
let pinia: Pinia;
let orders: ReturnType<typeof useOrdersStore>;
let advance: Mock<(row: Order) => Promise<void>>;

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  orders = useOrdersStore();
  advance = vi.fn<(row: Order) => Promise<void>>().mockResolvedValue(undefined);
  orders.advance = advance;
});

// Shows the store's first order in a stand-in row like the dashboard's: a table row (layout
// 'table') or an order card (layout 'card'), each with the row's Priority button. The row reads
// the order from the store, so a test changes it the way the store does after the API's 200.
function mountRow(status: Order['status'], layout: 'table' | 'card' = 'table') {
  orders.orders = [{ ...ORDER, status }];
  const Host = defineComponent({
    setup() {
      return () => {
        const priority = h('button', { type: 'button', class: 'priority-button' }, '71');
        const action = h(StatusAction, { order: orders.orders[0] as Order });
        if (layout === 'card') return h('article', [priority, action]);
        return h('table', [h('tbody', [h('tr', [h('td', [priority]), h('td', [action])])])]);
      };
    },
  });
  return mount(Host, { attachTo: document.body, global: { plugins: [pinia] } });
}

type RowWrapper = ReturnType<typeof mountRow>;

// The row's action button, or undefined when it shows none.
function actionButton(wrapper: RowWrapper): HTMLButtonElement | undefined {
  const root: HTMLElement = wrapper.element;
  return root.querySelector<HTMLButtonElement>('button:not(.priority-button)') ?? undefined;
}

// What the store does when the API confirms a change (10.7): the row shows the returned order,
// then the row stops updating.
async function confirm(status: Order['status']): Promise<void> {
  orders.orders[0] = { ...ORDER, status };
  orders.updatingIds.delete(ORDER.id);
  await nextTick();
}

// Presses a key on `target` and returns the event, so a test can check whether it was cancelled.
function press(target: HTMLElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

describe('the action for a PENDING order', () => {
  it('is a button labelled Start and named Start PO-000042', () => {
    const wrapper = mountRow('PENDING');

    const button = actionButton(wrapper);

    expect(button?.getAttribute('type')).toBe('button');
    expect(button?.textContent?.trim()).toBe('Start');
    expect(button?.getAttribute('aria-label')).toBe('Start PO-000042');
  });

  it('asks the store to advance the order once when clicked', async () => {
    const wrapper = mountRow('PENDING');

    actionButton(wrapper)?.click();
    await nextTick();

    expect(advance).toHaveBeenCalledTimes(1);
    expect(advance).toHaveBeenCalledWith({ ...ORDER, status: 'PENDING' });
  });
});

describe('the action for an IN_PROGRESS order', () => {
  it('is a button labelled Complete and named Complete PO-000042', () => {
    const wrapper = mountRow('IN_PROGRESS');

    const button = actionButton(wrapper);

    expect(button?.textContent?.trim()).toBe('Complete');
    expect(button?.getAttribute('aria-label')).toBe('Complete PO-000042');
  });
});

describe('a COMPLETED order', () => {
  it('shows no action button', () => {
    const wrapper = mountRow('COMPLETED');

    expect(actionButton(wrapper)).toBeUndefined();
  });
});

describe('while the status change waits for the API', () => {
  it('shows Updating and is aria-disabled, not disabled', async () => {
    const wrapper = mountRow('PENDING');

    orders.updatingIds.add(ORDER.id);
    await nextTick();

    const button = actionButton(wrapper);
    expect(button?.textContent?.trim()).toBe('Updating');
    // The name follows the visible label, so speech users can say what they see (WCAG 2.5.3).
    expect(button?.getAttribute('aria-label')).toBe('Updating PO-000042');
    expect(button?.getAttribute('aria-disabled')).toBe('true');
    expect(button?.hasAttribute('disabled')).toBe(false);
  });

  it('keeps keyboard focus on the button', async () => {
    const wrapper = mountRow('PENDING');
    const button = actionButton(wrapper);
    button?.focus();

    orders.updatingIds.add(ORDER.id);
    await nextTick();

    expect(document.activeElement).toBe(button);
  });

  it('ignores clicks, Enter and Space', async () => {
    const wrapper = mountRow('PENDING');
    orders.updatingIds.add(ORDER.id);
    await nextTick();
    const button = actionButton(wrapper) as HTMLButtonElement;

    button.click();
    const enter = press(button, 'Enter');
    const space = press(button, ' ');
    await nextTick();

    expect(advance).not.toHaveBeenCalled();
    // Cancelled, so the browser does not turn the key into a click on the button.
    expect(enter.defaultPrevented).toBe(true);
    expect(space.defaultPrevented).toBe(true);
  });

  it('acts again once the change is over', async () => {
    const wrapper = mountRow('PENDING');
    orders.updatingIds.add(ORDER.id);
    await nextTick();
    // 10.11: the change failed, so the row keeps its status and its Start button.
    orders.updatingIds.delete(ORDER.id);
    await nextTick();

    const button = actionButton(wrapper);
    button?.click();

    expect(button?.textContent?.trim()).toBe('Start');
    expect(button?.hasAttribute('aria-disabled')).toBe(false);
    expect(advance).toHaveBeenCalledTimes(1);
  });
});

describe('when a confirmed change replaces the action (10.8)', () => {
  it('keeps the same button element when Start becomes Complete', async () => {
    const wrapper = mountRow('PENDING');
    const before = actionButton(wrapper);
    before?.focus();
    orders.updatingIds.add(ORDER.id);
    await nextTick();

    await confirm('IN_PROGRESS');

    const after = actionButton(wrapper);
    expect(after).toBe(before);
    expect(after?.textContent?.trim()).toBe('Complete');
    expect(after?.getAttribute('aria-label')).toBe('Complete PO-000042');
    expect(document.activeElement).toBe(after);
  });
});

describe('when a confirmed change leaves no action (10.8)', () => {
  it('moves focus from the button to the Priority button in the same table row', async () => {
    const wrapper = mountRow('IN_PROGRESS');
    actionButton(wrapper)?.focus();
    orders.updatingIds.add(ORDER.id);
    await nextTick();

    await confirm('COMPLETED');

    expect(actionButton(wrapper)).toBeUndefined();
    expect(document.activeElement).toBe(wrapper.element.querySelector('.priority-button'));
  });

  it('moves focus to the Priority button in the same order card', async () => {
    const wrapper = mountRow('IN_PROGRESS', 'card');
    actionButton(wrapper)?.focus();

    await confirm('COMPLETED');

    expect(actionButton(wrapper)).toBeUndefined();
    expect(document.activeElement).toBe(wrapper.element.querySelector('.priority-button'));
  });

  it('leaves focus where it is when the button did not have it', async () => {
    const wrapper = mountRow('IN_PROGRESS');
    expect(actionButton(wrapper)).toBeDefined();
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    elsewhere.focus();

    await confirm('COMPLETED');

    expect(actionButton(wrapper)).toBeUndefined();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });
});
