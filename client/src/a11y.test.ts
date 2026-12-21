// axe-core scans of the login view, the order list in its table and card layouts, and the open
// create form (requirement 17.13, design 14.4). Each scan must find no critical violations.
//
// Colour contrast (17.7, 17.10) is not checked here: jsdom computes no layout or colours, so
// axe's `color-contrast` rule cannot give a real answer. Contrast is covered by the WCAG ratios in
// the design 10.6 token table, so every axe.run call below turns that rule off and nothing else.
import type { Order } from '@sudu/shared';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { DOMWrapper, VueWrapper } from '@vue/test-utils';
import axe from 'axe-core';
import type { AxeResults, Result } from 'axe-core';
import { createPinia, setActivePinia } from 'pinia';
import type { Pinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { useOrdersStore } from './stores/orders.js';
import { useSessionStore } from './stores/session.js';
import LoginView from './views/LoginView.vue';
import OrdersView from './views/OrdersView.vue';

// Orders as the API returns them (4.1) on 2026-12-18, highest priority first, so every row kind
// renders: the PENDING one is three days overdue, then one IN_PROGRESS and one COMPLETED.
const PENDING_ORDER: Order = {
  id: 42,
  productName: 'Hydraulic pump housing',
  quantity: 1_200,
  status: 'PENDING',
  dueDate: '2026-12-15',
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
  priority: 89,
};
const IN_PROGRESS_ORDER: Order = {
  id: 7,
  productName: 'Gearbox output shaft',
  quantity: 300,
  status: 'IN_PROGRESS',
  dueDate: '2026-12-21',
  createdAt: '2026-12-15T08:00:00.000Z',
  updatedAt: '2026-12-16T13:20:00.000Z',
  priority: 79,
};
const COMPLETED_ORDER: Order = {
  id: 3,
  productName: 'Stainless flange DN50',
  quantity: 50,
  status: 'COMPLETED',
  dueDate: '2026-12-10',
  createdAt: '2026-12-01T07:30:00.000Z',
  updatedAt: '2026-12-09T15:45:00.000Z',
  priority: 0,
};

// Each view is mounted into the document, so axe sees it as a browser would, and is unmounted
// after its test.
enableAutoUnmount(afterEach);

// jsdom has <dialog> but neither showModal() nor close(). These stand-ins only set and clear
// `open`, which is all the New order dialog relies on.
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

// A real Pinia per test (design 14.1). Every action that would send a request is replaced, so
// the views render only the state each test sets with $patch.
let pinia: Pinia;
let orders: ReturnType<typeof useOrdersStore>;
let session: ReturnType<typeof useSessionStore>;

beforeEach(() => {
  // Only Date is faked, so the UTC today is 2026-12-18 and promises and timers run as usual.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-18T10:00:00.000Z'));
  pinia = createPinia();
  setActivePinia(pinia);
  orders = useOrdersStore();
  session = useSessionStore();
  orders.load = vi.fn(() => Promise.resolve());
  orders.setStatus = vi.fn(() => Promise.resolve());
  orders.setSort = vi.fn(() => Promise.resolve());
  orders.goToPage = vi.fn(() => Promise.resolve());
  orders.refresh = vi.fn(() => Promise.resolve());
  orders.advance = vi.fn(() => Promise.resolve());
  orders.create = vi.fn(() => Promise.resolve(undefined));
  session.signIn = vi.fn(() => Promise.resolve());
  session.signOut = vi.fn();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// A matchMedia that answers `matches` for every query and lets a test fire a change.
function stubMatchMedia(matches: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const list = {
    matches,
    media: '',
    addEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener);
    }),
    removeEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener);
    }),
  };
  const matchMedia = vi.fn(
    (query: string) => ({ ...list, media: query }) as unknown as MediaQueryList,
  );
  // Calls every listener as the browser does when the query starts or stops matching.
  function change(next: boolean): void {
    for (const listener of listeners) listener({ matches: next } as MediaQueryListEvent);
  }
  return { matchMedia, change, listeners };
}

// The page of orders the API answered with, in the ready state.
function showPage(rows: Order[], total = rows.length): void {
  orders.$patch({ orders: rows, total, page: 1, limit: 20, phase: 'ready' });
}

function mountOrdersView(): VueWrapper {
  return mount(OrdersView, { attachTo: document.body, global: { plugins: [pinia] } });
}

// The button whose visible text is `label`.
function buttonNamed(wrapper: VueWrapper, label: string): DOMWrapper<HTMLButtonElement> {
  const found = wrapper
    .findAll<HTMLButtonElement>('button')
    .find((button) => button.text().replace(/\s+/g, ' ').trim() === label);
  if (!found) throw new Error(`No button labelled ${label}`);
  return found;
}

// Runs axe on the mounted element. Only `color-contrast` is off, for the reason at the top.
function scan(element: Element): Promise<AxeResults> {
  return axe.run(element, {
    resultTypes: ['violations'],
    rules: { 'color-contrast': { enabled: false } },
  });
}

// One line per critical violation: its id, its help text and the first target of each node.
function describeCritical(violations: Result[]): string[] {
  return violations.map((violation) => {
    const targets = violation.nodes.map((node) => JSON.stringify(node.target[0]));
    return `${violation.id}: ${violation.help} [${targets.join(', ')}]`;
  });
}

function criticalViolations(results: AxeResults): Result[] {
  const critical = results.violations.filter((violation) => violation.impact === 'critical');
  if (critical.length > 0) console.error(describeCritical(critical).join('\n'));
  return critical;
}

describe('axe-core scans', () => {
  it('has no critical axe violations on the login view (17.13)', async () => {
    const wrapper = mount(LoginView, { attachTo: document.body, global: { plugins: [pinia] } });

    const results = await scan(wrapper.element);

    expect(describeCritical(criticalViolations(results))).toStrictEqual([]);
  });

  it('has no critical axe violations on the table layout (17.13)', async () => {
    vi.stubGlobal('matchMedia', stubMatchMedia(true).matchMedia);
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER, COMPLETED_ORDER]);
    const wrapper = mountOrdersView();
    expect(wrapper.find('table').exists()).toBe(true);

    const results = await scan(wrapper.element);

    expect(describeCritical(criticalViolations(results))).toStrictEqual([]);
  });

  it('has no critical axe violations on the card layout (17.13)', async () => {
    vi.stubGlobal('matchMedia', stubMatchMedia(false).matchMedia);
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER, COMPLETED_ORDER]);
    const wrapper = mountOrdersView();
    expect(wrapper.find('table').exists()).toBe(false);

    const results = await scan(wrapper.element);

    expect(describeCritical(criticalViolations(results))).toStrictEqual([]);
  });

  it('has no critical axe violations with the create form open (17.13)', async () => {
    vi.stubGlobal('matchMedia', stubMatchMedia(true).matchMedia);
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER, COMPLETED_ORDER]);
    const wrapper = mountOrdersView();
    await buttonNamed(wrapper, 'New order').trigger('click');
    await flushPromises();
    await nextTick();
    expect(wrapper.get<HTMLDialogElement>('dialog').element.open).toBe(true);
    expect(wrapper.find('dialog form').exists()).toBe(true);

    const results = await scan(wrapper.element);

    expect(describeCritical(criticalViolations(results))).toStrictEqual([]);
  });
});
