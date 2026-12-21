import { enableAutoUnmount, mount, type DOMWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { nextTick } from 'vue';
import { useToastsStore } from '../stores/toasts.js';
import ToastRegion from './ToastRegion.vue';

// Each test gets a fresh Pinia, shared by the test and the mounted region, so the test pushes to
// the store the region renders and no toast carries over. Every wrapper is unmounted after its
// test, which also takes a region attached to document.body out of the page.
let pinia: Pinia;

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
});

enableAutoUnmount(afterEach);

afterEach(() => {
  vi.useRealTimers();
});

function mountRegion(options: { attachTo?: HTMLElement } = {}) {
  return mount(ToastRegion, { global: { plugins: [pinia] }, ...options });
}

type RegionWrapper = ReturnType<typeof mountRegion>;

// The toast that shows `text`. Each toast is one list item.
function toastItem(wrapper: RegionWrapper, text: string): DOMWrapper<HTMLLIElement> {
  const item = wrapper.findAll('li').find((candidate) => candidate.text().includes(text));
  if (item === undefined) throw new Error(`No toast shows "${text}"`);
  return item;
}

// What a screen reader reads after a button's name: the text of the elements its
// aria-describedby lists, in order.
function descriptionOf(
  wrapper: RegionWrapper,
  button: DOMWrapper<HTMLButtonElement>,
): string | undefined {
  const ids = button.attributes('aria-describedby');
  if (ids === undefined) return undefined;
  return ids
    .split(/\s+/)
    .map((id) => wrapper.get(`[id="${id}"]`).text())
    .join(' ');
}

describe('the live region', () => {
  it('is the root element, polite, and in place on mount before any toast is pushed', () => {
    const store = useToastsStore();

    const wrapper = mountRegion();

    expect(store.toasts).toStrictEqual([]);
    expect(wrapper.attributes('aria-live')).toBe('polite');
    expect(wrapper.text()).toBe('');
    expect(wrapper.findAll('button')).toHaveLength(0);
  });

  it('stays the same element while toasts come and go', async () => {
    const store = useToastsStore();
    const wrapper = mountRegion();
    const region = wrapper.get('[aria-live="polite"]').element;

    const id = store.push('error', 'PO-000042 was not changed, try again');
    await nextTick();
    expect(wrapper.get('[aria-live="polite"]').element).toBe(region);

    store.dismiss(id);
    await nextTick();
    expect(wrapper.get('[aria-live="polite"]').element).toBe(region);
  });

  it('holds no list while no toast is shown, so a screen reader finds no empty list', async () => {
    const store = useToastsStore();
    const wrapper = mountRegion();
    expect(wrapper.find('ul').exists()).toBe(false);

    const id = store.push('error', 'PO-000042 was not changed, try again');
    await nextTick();
    expect(wrapper.find('ul').exists()).toBe(true);

    store.dismiss(id);
    await nextTick();
    expect(wrapper.find('ul').exists()).toBe(false);
  });

  it('announces each new toast through itself only: no toast has a role or live setting', async () => {
    const store = useToastsStore();
    const wrapper = mountRegion();

    store.push('error', 'PO-000042 had already changed, showing its current status');
    store.push('success', 'Order PO-000051 created');
    await nextTick();

    // Not atomic, so a new toast is read on its own instead of with every toast already shown.
    expect(wrapper.attributes('aria-atomic')).toBeUndefined();
    expect(wrapper.findAll('[aria-live]')).toHaveLength(1);
    expect(wrapper.findAll('[role="alert"], [role="status"], [role="log"]')).toHaveLength(0);
  });
});

describe('a toast', () => {
  it('shows its text, oldest toast first', async () => {
    const store = useToastsStore();
    const wrapper = mountRegion();

    store.push('success', 'Order PO-000051 created');
    store.push('error', 'PO-000042 had already changed, showing its current status');
    await nextTick();

    expect(wrapper.findAll('li').map((item) => item.text())).toStrictEqual([
      expect.stringContaining('Order PO-000051 created'),
      expect.stringContaining('PO-000042 had already changed, showing its current status'),
    ]);
  });

  it('has one Dismiss button, named by its visible text alone and described by its toast', async () => {
    const store = useToastsStore();
    const wrapper = mountRegion();

    store.push('success', 'Order PO-000051 created');
    store.push('error', 'PO-000042 had already changed, showing its current status');
    await nextTick();

    // A button without aria-labelledby or aria-label takes its accessible name from its content,
    // so the name a screen reader reads is the visible text.
    expect(
      wrapper.findAll('button').map((button) => ({
        type: button.attributes('type'),
        text: button.text(),
        ariaLabelledby: button.attributes('aria-labelledby'),
        ariaLabel: button.attributes('aria-label'),
        description: descriptionOf(wrapper, button),
      })),
    ).toStrictEqual([
      {
        type: 'button',
        text: 'Dismiss',
        ariaLabelledby: undefined,
        ariaLabel: undefined,
        description: 'Order PO-000051 created',
      },
      {
        type: 'button',
        text: 'Dismiss',
        ariaLabelledby: undefined,
        ariaLabel: undefined,
        description: 'PO-000042 had already changed, showing its current status',
      },
    ]);
  });
});

describe('Dismiss', () => {
  it('removes its toast from the page and the store and leaves the other toasts', async () => {
    const store = useToastsStore();
    const wrapper = mountRegion();
    const first = store.push('error', 'PO-000042 had already changed, showing its current status');
    const second = store.push('error', 'PO-000043 cannot move back, orders only move forward');
    const third = store.push('success', 'Order PO-000051 created');
    await nextTick();

    await toastItem(wrapper, 'PO-000043 cannot move back').get('button').trigger('click');

    expect(store.toasts.map((toast) => toast.id)).toStrictEqual([first, third]);
    expect(store.toasts.map((toast) => toast.id)).not.toContain(second);
    expect(wrapper.text()).not.toContain('PO-000043 cannot move back, orders only move forward');
    expect(wrapper.findAll('li').map((item) => item.text())).toStrictEqual([
      expect.stringContaining('PO-000042 had already changed, showing its current status'),
      expect.stringContaining('Order PO-000051 created'),
    ]);
  });

  it('moves focus to the Dismiss button of the toast that took its place', async () => {
    const store = useToastsStore();
    const wrapper = mountRegion({ attachTo: document.body });
    store.push('error', 'PO-000042 had already changed, showing its current status');
    store.push('error', 'PO-000043 was not changed, try again');
    store.push('error', 'PO-000044 no longer exists, the list has been refreshed');
    await nextTick();
    const button = toastItem(wrapper, 'PO-000043 was not changed').get('button');
    button.element.focus();

    await button.trigger('click');
    await nextTick();

    // The toast after the dismissed one, not the one before it.
    expect(document.activeElement).toBe(
      toastItem(wrapper, 'PO-000044 no longer exists').get('button').element,
    );
  });

  it('moves focus to the Dismiss button before it when the newest toast is dismissed', async () => {
    const store = useToastsStore();
    const wrapper = mountRegion({ attachTo: document.body });
    store.push('error', 'PO-000042 had already changed, showing its current status');
    store.push('error', 'PO-000043 was not changed, try again');
    await nextTick();
    const button = toastItem(wrapper, 'PO-000043 was not changed').get('button');
    button.element.focus();

    await button.trigger('click');
    await nextTick();

    expect(document.activeElement).toBe(
      toastItem(wrapper, 'PO-000042 had already changed').get('button').element,
    );
  });

  it('leaves focus where it is when the Dismiss button did not have it', async () => {
    const store = useToastsStore();
    // A control elsewhere on the page that has focus, as after a click in Safari, which does not
    // focus the button it clicks.
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    onTestFinished(() => elsewhere.remove());
    const wrapper = mountRegion({ attachTo: document.body });
    store.push('error', 'PO-000042 had already changed, showing its current status');
    store.push('error', 'PO-000043 was not changed, try again');
    await nextTick();
    elsewhere.focus();

    await toastItem(wrapper, 'PO-000042 had already changed').get('button').trigger('click');
    await nextTick();

    expect(document.activeElement).toBe(elsewhere);
  });
});

describe('timing, as the store sets it', () => {
  it('removes a success toast after 5 seconds and keeps an error toast until it is dismissed', async () => {
    vi.useFakeTimers();
    const store = useToastsStore();
    const wrapper = mountRegion();
    store.push('error', 'PO-000042 was not changed, try again');
    store.push('success', 'PO-000043 is now In progress');
    await nextTick();
    expect(wrapper.text()).toContain('PO-000043 is now In progress');

    vi.advanceTimersByTime(5_000);
    await nextTick();
    expect(wrapper.text()).not.toContain('PO-000043 is now In progress');
    expect(wrapper.text()).toContain('PO-000042 was not changed, try again');

    // Fires every pending timer, whatever its delay: the error toast has none.
    vi.runAllTimers();
    await nextTick();
    expect(wrapper.text()).toContain('PO-000042 was not changed, try again');
  });
});
