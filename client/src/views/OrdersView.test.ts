import type { Order } from '@sudu/shared';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { DOMWrapper, VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { Pinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick } from 'vue';
import { useMediaQuery } from '../composables/useMediaQuery.js';
import { useOrdersStore } from '../stores/orders.js';
import { useSessionStore } from '../stores/session.js';
import OrdersView from './OrdersView.vue';

// Orders as the API returns them (4.1) on 2026-12-18, highest priority first. The PENDING one is
// three days overdue.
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

// Each view is mounted into the document, so focus really moves, and is unmounted after its test.
enableAutoUnmount(afterEach);

// jsdom has <dialog> but neither showModal() nor close(). These stand-ins only set and clear
// `open`, which is all the New order dialog relies on.
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

// A real Pinia per test (design 14.1). Every action that would send a request is replaced, so a
// test sets the state with $patch and checks what the view asked for.
let pinia: Pinia;
let orders: ReturnType<typeof useOrdersStore>;
let session: ReturnType<typeof useSessionStore>;

beforeEach(() => {
  // Only Date is faked, so the UTC today is 2026-12-18 and promises and timers run as usual.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-18T10:00:00.000Z'));
  vi.stubGlobal('matchMedia', stubMatchMedia(true).matchMedia);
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

function mountView(): VueWrapper {
  return mount(OrdersView, { attachTo: document.body, global: { plugins: [pinia] } });
}

// The page of orders the API answered with, in the ready state.
function showPage(rows: Order[], total = rows.length): void {
  orders.$patch({ orders: rows, total, page: 1, limit: 20, phase: 'ready' });
}

// The text of an element with its runs of white space collapsed.
function text(element: { text(): string }): string {
  return element.text().replace(/\s+/g, ' ').trim();
}

// The button whose visible text is `label`.
function buttonNamed(wrapper: VueWrapper, label: string): DOMWrapper<HTMLButtonElement> {
  const found = wrapper
    .findAll<HTMLButtonElement>('button')
    .find((button) => text(button) === label);
  if (!found) throw new Error(`No button labelled ${label}`);
  return found;
}

// The select whose <label> reads `label`.
function selectLabelled(wrapper: VueWrapper, label: string) {
  const labelElement = wrapper.findAll('label').find((element) => text(element) === label);
  const id = labelElement?.attributes('for');
  if (!id) throw new Error(`No label ${label} with a for attribute`);
  return wrapper.get<HTMLSelectElement>(`select#${id}`);
}

// The body rows of the table.
function rows(wrapper: VueWrapper): DOMWrapper<HTMLTableRowElement>[] {
  return wrapper.findAll<HTMLTableRowElement>('tbody tr');
}

// The column header that reads `label`.
function columnHeader(wrapper: VueWrapper, label: string): DOMWrapper<HTMLTableCellElement> {
  const found = wrapper
    .findAll<HTMLTableCellElement>('thead th')
    .find((header) => text(header) === label);
  if (!found) throw new Error(`No column header ${label}`);
  return found;
}

describe('the page', () => {
  it('has exactly one h1, Production orders, and focuses it on mount', () => {
    const wrapper = mountView();

    const headings = wrapper.findAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0]?.text()).toBe('Production orders');
    expect(headings[0]?.attributes('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(headings[0]?.element);
  });

  it('loads page 1 on mount', () => {
    mountView();

    expect(orders.load).toHaveBeenCalledTimes(1);
  });

  it('shows the product name in the header and signs out from Sign out (2.5)', async () => {
    const wrapper = mountView();

    expect(text(wrapper.get('header'))).toContain('Production Order Dashboard');
    await buttonNamed(wrapper, 'Sign out').trigger('click');

    expect(session.signOut).toHaveBeenCalledTimes(1);
  });
});

describe('the table', () => {
  it('is named by the h1 and has the seven column headers (3.1, 17.1)', () => {
    showPage([PENDING_ORDER]);
    const wrapper = mountView();

    const table = wrapper.get('table');
    const title = wrapper.get('h1');
    expect(table.attributes('aria-labelledby')).toBe(title.attributes('id'));
    const headers = wrapper.findAll('thead th');
    expect(headers.map(text)).toStrictEqual([
      'Order ID',
      'Product name',
      'Quantity',
      'Status',
      'Due date',
      'Priority',
      'Action',
    ]);
    for (const header of headers) expect(header.attributes('scope')).toBe('col');
  });

  it('shows one row per order with its formatted values (3.2-3.6)', () => {
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER, COMPLETED_ORDER]);
    const wrapper = mountView();

    expect(rows(wrapper)).toHaveLength(3);
    const first = rows(wrapper)[0] as DOMWrapper<HTMLTableRowElement>;
    const idCell = first.get('th');
    expect(idCell.attributes('scope')).toBe('row');
    expect(text(idCell)).toBe('PO-000042');
    const cells = first.findAll('td').map(text);
    expect(cells[0]).toBe('Hydraulic pump housing');
    expect(cells[1]).toBe('1,200');
    expect(cells[2]).toBe('Pending');
    // The stored date, then the overdue flag for the eye and for assistive technology (6.1, 6.3).
    expect(cells[3]).toContain('2026-12-15');
    expect(cells[3]).toContain('Overdue 3 d');
    expect(cells[3]).toContain('Overdue 3 days');
    // The API's priority, as given (3.6).
    expect(first.get('.priority-button').attributes('aria-label')).toBe('Priority 89');
  });

  it('flags no order that is not overdue', () => {
    showPage([IN_PROGRESS_ORDER]);
    const wrapper = mountView();

    expect(text(wrapper.get('tbody'))).not.toContain('Overdue');
  });

  it('shows Start for a PENDING order, Complete for an IN_PROGRESS one and no action for a COMPLETED one (10.1-10.3)', () => {
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER, COMPLETED_ORDER]);
    const wrapper = mountView();

    const actions = rows(wrapper).map((row) =>
      row.findAll('td:last-child button').map((button) => button.attributes('aria-label')),
    );
    expect(actions).toStrictEqual([['Start PO-000042'], ['Complete PO-000007'], []]);
  });

  it('asks the store to advance the order when its action is pressed (10.5)', async () => {
    showPage([PENDING_ORDER]);
    const wrapper = mountView();

    await buttonNamed(wrapper, 'Start').trigger('click');

    expect(orders.advance).toHaveBeenCalledWith(PENDING_ORDER);
  });
});

describe('the stacked cards under 640 px (18.2)', () => {
  // The viewport is narrower than 640 px, so (min-width: 640px) does not match.
  beforeEach(() => {
    vi.stubGlobal('matchMedia', stubMatchMedia(false).matchMedia);
  });

  // The cards, one per order.
  function cards(wrapper: VueWrapper): DOMWrapper<HTMLElement>[] {
    return wrapper.findAll<HTMLElement>('article');
  }

  it('shows no table', () => {
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER, COMPLETED_ORDER]);
    const wrapper = mountView();

    expect(wrapper.find('table').exists()).toBe(false);
  });

  it('shows one card per order with every value labelled in a dl (3.2-3.6, 6.1, 6.3, 13.2)', () => {
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER, COMPLETED_ORDER]);
    const wrapper = mountView();

    expect(cards(wrapper)).toHaveLength(3);
    const first = cards(wrapper)[0] as DOMWrapper<HTMLElement>;
    expect(first.get('dl').findAll('dt').map(text)).toStrictEqual([
      'Order ID',
      'Product name',
      'Quantity',
      'Status',
      'Due date',
      'Priority',
    ]);
    const values = first.get('dl').findAll('dd').map(text);
    expect(values[0]).toBe('PO-000042');
    expect(values[1]).toBe('Hydraulic pump housing');
    expect(values[2]).toBe('1,200');
    expect(values[3]).toBe('Pending');
    // The stored date, then the overdue flag for the eye and for assistive technology.
    expect(values[4]).toContain('2026-12-15');
    expect(values[4]).toContain('Overdue 3 d');
    expect(values[4]).toContain('Overdue 3 days');
    // The API's priority, then its explanation as visible text.
    expect(values[5]).toContain('89');
    expect(values[5]).toContain('Overdue 3 days · 1,200 units → 89');
  });

  it('shows each order’s explanation without any hover or focus (18.2)', () => {
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER, COMPLETED_ORDER]);
    const wrapper = mountView();

    const explanations = cards(wrapper).map((card) => text(card.get('.explanation')));
    expect(explanations).toStrictEqual([
      'Overdue 3 days · 1,200 units → 89',
      'Due in 3 days · 300 units → 79',
      'Completed → 0',
    ]);
    // In the DOM from the start, with no event fired, and set on screen rather than hidden for
    // assistive technology only.
    for (const card of cards(wrapper)) {
      expect(card.get('.explanation').classes()).not.toContain('visually-hidden');
    }
  });

  it('shows Start, Complete or no action on each card (10.1-10.3)', async () => {
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER, COMPLETED_ORDER]);
    const wrapper = mountView();

    const actions = cards(wrapper).map((card) =>
      card.findAll('button').map((button) => button.attributes('aria-label')),
    );
    expect(actions).toStrictEqual([['Start PO-000042'], ['Complete PO-000007'], []]);
    await buttonNamed(wrapper, 'Start').trigger('click');
    expect(orders.advance).toHaveBeenCalledWith(PENDING_ORDER);
  });

  it('moves focus to the card’s priority when its order is completed (10.8)', async () => {
    showPage([IN_PROGRESS_ORDER]);
    const wrapper = mountView();
    buttonNamed(wrapper, 'Complete').element.focus();

    orders.orders[0] = { ...IN_PROGRESS_ORDER, status: 'COMPLETED', priority: 0 };
    await nextTick();

    const card = cards(wrapper)[0] as DOMWrapper<HTMLElement>;
    expect(document.activeElement).toBe(card.get('.priority-button').element);
  });
});

describe('the table from 640 px (18.1)', () => {
  it('renders the table and no cards', () => {
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER]);
    const wrapper = mountView();

    expect(wrapper.find('table').exists()).toBe(true);
    expect(wrapper.find('article').exists()).toBe(false);
  });
});

describe('focus after a confirmed status change (10.8)', () => {
  it('stays on the same button when Start becomes Complete', async () => {
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER]);
    const wrapper = mountView();
    const start = buttonNamed(wrapper, 'Start').element;
    start.focus();

    // What the store does with the API's 200 (10.7): the row shows the returned order.
    orders.orders[0] = { ...PENDING_ORDER, status: 'IN_PROGRESS' };
    await nextTick();

    expect(document.activeElement).toBe(start);
    expect(start.getAttribute('aria-label')).toBe('Complete PO-000042');
  });

  it('moves to the rowâ€™s Priority button when the order is completed', async () => {
    showPage([PENDING_ORDER, IN_PROGRESS_ORDER]);
    const wrapper = mountView();
    buttonNamed(wrapper, 'Complete').element.focus();

    orders.orders[1] = { ...IN_PROGRESS_ORDER, status: 'COMPLETED', priority: 0 };
    await nextTick();

    const row = rows(wrapper)[1] as DOMWrapper<HTMLTableRowElement>;
    expect(document.activeElement).toBe(row.get('.priority-button').element);
  });
});

describe('aria-sort on the sorted column (17.2)', () => {
  it('is descending on Priority by default and absent on every other header', () => {
    showPage([PENDING_ORDER]);
    const wrapper = mountView();

    expect(columnHeader(wrapper, 'Priority').attributes('aria-sort')).toBe('descending');
    const others = wrapper
      .findAll('thead th')
      .filter((header) => text(header) !== 'Priority')
      .map((header) => header.attributes('aria-sort'));
    expect(others.every((value) => value === undefined)).toBe(true);
  });

  it('is ascending on Priority for lowest first', () => {
    showPage([PENDING_ORDER]);
    orders.$patch({ sort: 'priority', order: 'asc' });
    const wrapper = mountView();

    expect(columnHeader(wrapper, 'Priority').attributes('aria-sort')).toBe('ascending');
  });

  it('moves to Due date when the list is sorted by due date', () => {
    showPage([PENDING_ORDER]);
    orders.$patch({ sort: 'dueDate', order: 'asc' });
    const wrapper = mountView();

    expect(columnHeader(wrapper, 'Due date').attributes('aria-sort')).toBe('ascending');
    expect(columnHeader(wrapper, 'Priority').attributes('aria-sort')).toBeUndefined();
  });

  it('is on no header when the list is sorted by created time, which has no column', () => {
    showPage([PENDING_ORDER]);
    orders.$patch({ sort: 'createdAt', order: 'desc' });
    const wrapper = mountView();

    const values = wrapper.findAll('thead th').map((header) => header.attributes('aria-sort'));
    expect(values.every((value) => value === undefined)).toBe(true);
  });
});

describe('the list states', () => {
  it('says Loading orders and is busy while the first page is on its way (7.1)', () => {
    orders.$patch({ phase: 'loading' });
    const wrapper = mountView();

    const region = wrapper.get('[aria-busy]');
    expect(region.attributes('aria-busy')).toBe('true');
    expect(text(region)).toContain('Loading orders');
    expect(wrapper.find('table').exists()).toBe(false);
  });

  it('keeps the rows on screen and is busy while a page reloads', () => {
    orders.$patch({ orders: [PENDING_ORDER], total: 1, phase: 'loading' });
    const wrapper = mountView();

    expect(wrapper.get('[aria-busy]').attributes('aria-busy')).toBe('true');
    expect(rows(wrapper)).toHaveLength(1);
    expect(text(wrapper)).not.toContain('Loading orders');
  });

  it('is not busy once the page has arrived', () => {
    showPage([PENDING_ORDER]);
    const wrapper = mountView();

    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false);
  });

  it('says No orders yet and keeps New order when there are no orders at all (7.5)', async () => {
    showPage([]);
    const wrapper = mountView();

    expect(text(wrapper)).toContain('No orders yet');
    expect(wrapper.find('table').exists()).toBe(false);
    await buttonNamed(wrapper, 'New order').trigger('click');
    expect(wrapper.emitted('newOrder')).toHaveLength(1);
  });

  it('names the status when no order has the chosen one (7.6)', () => {
    showPage([]);
    orders.$patch({ status: 'IN_PROGRESS' });
    const wrapper = mountView();

    expect(text(wrapper)).toContain('No orders with status In progress');
    expect(text(wrapper)).not.toContain('No orders yet');
  });

  it('says Orders could not be loaded and tries again from Try again (7.7)', async () => {
    orders.$patch({ phase: 'error', lastErrorStatus: null });
    const wrapper = mountView();

    expect(text(wrapper)).toContain('Orders could not be loaded');
    await buttonNamed(wrapper, 'Try again').trigger('click');

    // Once on mount, once for Try again.
    expect(orders.load).toHaveBeenCalledTimes(2);
  });

  it('says the server went wrong after a 500 and still offers Try again (14.12)', () => {
    orders.$patch({ phase: 'error', lastErrorStatus: 500 });
    const wrapper = mountView();

    expect(text(wrapper)).toContain('Something went wrong on the server, try again');
    expect(text(wrapper)).not.toContain('Orders could not be loaded');
    expect(buttonNamed(wrapper, 'Try again').exists()).toBe(true);
  });
});

describe('the pagination bar', () => {
  it('shows the page, the page count and the total (5.5)', () => {
    showPage([PENDING_ORDER], 50);
    const wrapper = mountView();

    const nav = wrapper.get('nav[aria-label="Pagination"]');
    expect(text(nav)).toContain('Page 1 of 3');
    expect(text(nav)).toContain('50 orders');
  });

  it('says 1 order for a single order', () => {
    showPage([PENDING_ORDER], 1);
    const wrapper = mountView();

    expect(text(wrapper.get('nav[aria-label="Pagination"]'))).toContain('Page 1 of 1');
    expect(text(wrapper.get('nav[aria-label="Pagination"]'))).toContain('1 order');
    expect(text(wrapper.get('nav[aria-label="Pagination"]'))).not.toContain('1 orders');
  });

  it('disables Previous on page 1 and goes to page 2 from Next (5.4, 5.6)', async () => {
    showPage([PENDING_ORDER], 50);
    const wrapper = mountView();

    const previous = buttonNamed(wrapper, 'Previous');
    const next = buttonNamed(wrapper, 'Next');
    expect(previous.attributes('aria-disabled')).toBe('true');
    expect(next.attributes('aria-disabled')).toBeUndefined();
    await previous.trigger('click');
    await next.trigger('click');

    expect(orders.goToPage).toHaveBeenCalledTimes(1);
    expect(orders.goToPage).toHaveBeenCalledWith(2);
  });

  it('disables Next on the last page and goes back from Previous', async () => {
    showPage([PENDING_ORDER], 50);
    orders.$patch({ page: 3 });
    const wrapper = mountView();

    const previous = buttonNamed(wrapper, 'Previous');
    const next = buttonNamed(wrapper, 'Next');
    expect(text(wrapper.get('nav[aria-label="Pagination"]'))).toContain('Page 3 of 3');
    expect(next.attributes('aria-disabled')).toBe('true');
    await next.trigger('click');
    await previous.trigger('click');

    expect(orders.goToPage).toHaveBeenCalledTimes(1);
    expect(orders.goToPage).toHaveBeenCalledWith(2);
  });

  it('is hidden when the list is empty', () => {
    showPage([]);
    const wrapper = mountView();

    expect(wrapper.find('nav[aria-label="Pagination"]').exists()).toBe(false);
  });
});

describe('the toolbar', () => {
  it('offers every status and the six sort orders, highest priority first by default (5.2, 5.3)', () => {
    showPage([PENDING_ORDER]);
    const wrapper = mountView();

    const status = selectLabelled(wrapper, 'Status');
    expect(status.findAll('option').map(text)).toStrictEqual([
      'All statuses',
      'Pending',
      'In progress',
      'Completed',
    ]);
    expect(status.element.value).toBe('');
    const sort = selectLabelled(wrapper, 'Sort');
    expect(sort.findAll('option').map(text)).toStrictEqual([
      'Priority, highest first',
      'Priority, lowest first',
      'Due date, soonest first',
      'Due date, latest first',
      'Created, newest first',
      'Created, oldest first',
    ]);
    expect(sort.element.selectedOptions[0]?.textContent?.trim()).toBe('Priority, highest first');
  });

  it('filters by the chosen status, and by every status again (5.2)', async () => {
    showPage([PENDING_ORDER]);
    const wrapper = mountView();

    await selectLabelled(wrapper, 'Status').setValue('IN_PROGRESS');
    await selectLabelled(wrapper, 'Status').setValue('');

    expect(orders.setStatus).toHaveBeenNthCalledWith(1, 'IN_PROGRESS');
    expect(orders.setStatus).toHaveBeenNthCalledWith(2, '');
  });

  it.each([
    ['Priority, lowest first', 'priority', 'asc'],
    ['Due date, soonest first', 'dueDate', 'asc'],
    ['Due date, latest first', 'dueDate', 'desc'],
    ['Created, newest first', 'createdAt', 'desc'],
    ['Created, oldest first', 'createdAt', 'asc'],
  ])('sorts %s as %s %s (5.3)', async (label, field, direction) => {
    showPage([PENDING_ORDER]);
    const wrapper = mountView();
    const sort = selectLabelled(wrapper, 'Sort');
    const option = sort.findAll('option').find((element) => text(element) === label);

    await sort.setValue(option?.element.getAttribute('value') ?? '');

    expect(orders.setSort).toHaveBeenCalledWith(field, direction);
  });

  it('shows the storeâ€™s current filter and sort', () => {
    showPage([]);
    orders.$patch({ status: 'COMPLETED', sort: 'dueDate', order: 'desc' });
    const wrapper = mountView();

    expect(selectLabelled(wrapper, 'Status').element.value).toBe('COMPLETED');
    const sort = selectLabelled(wrapper, 'Sort').element;
    expect(sort.selectedOptions[0]?.textContent?.trim()).toBe('Due date, latest first');
  });

  it('reloads the current page from Refresh (5.7)', async () => {
    showPage([PENDING_ORDER]);
    const wrapper = mountView();

    await buttonNamed(wrapper, 'Refresh').trigger('click');

    expect(orders.refresh).toHaveBeenCalledTimes(1);
  });

  it('passes New order on to the viewâ€™s parent (8.1)', async () => {
    showPage([PENDING_ORDER]);
    const wrapper = mountView();

    await buttonNamed(wrapper, 'New order').trigger('click');

    expect(wrapper.emitted('newOrder')).toHaveLength(1);
  });

  it('opens the New order dialog with focus on Product name (8.1)', async () => {
    showPage([PENDING_ORDER]);
    const wrapper = mountView();
    const dialog = wrapper.get<HTMLDialogElement>('dialog');
    expect(dialog.element.open).toBe(false);

    await buttonNamed(wrapper, 'New order').trigger('click');
    await flushPromises();

    expect(dialog.element.open).toBe(true);
    const label = dialog.findAll('label').find((element) => text(element) === 'Product name');
    expect(document.activeElement).toBe(
      dialog.get(`input[id="${label?.attributes('for')}"]`).element,
    );
  });
});

describe('useMediaQuery', () => {
  it('follows the query and stops listening when its scope ends', () => {
    const media = stubMatchMedia(false);
    vi.stubGlobal('matchMedia', media.matchMedia);
    const scope = effectScope();

    const wide = scope.run(() => useMediaQuery('(min-width: 640px)'));

    expect(media.matchMedia).toHaveBeenCalledWith('(min-width: 640px)');
    expect(wide?.value).toBe(false);
    media.change(true);
    expect(wide?.value).toBe(true);
    scope.stop();
    expect(media.listeners.size).toBe(0);
  });
});
