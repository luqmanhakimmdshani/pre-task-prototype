import { enableAutoUnmount, mount } from '@vue/test-utils';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import { useConnectionStore } from '../stores/connection.js';
import WakingNotice from './WakingNotice.vue';

// The notice text, fixed by requirement 7.2.
const WAKING_TEXT = 'Waking the server, the first request can take about 30 seconds';

// Each test gets a fresh Pinia, shared by the test and the mounted notice, so slowStart and
// slowEnd drive the store the notice reads and the count starts at 0. Every wrapper is unmounted
// after its test, which also takes a notice attached to document.body out of the page.
let pinia: Pinia;

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
});

enableAutoUnmount(afterEach);

function mountNotice(options: { attachTo?: HTMLElement } = {}) {
  return mount(WakingNotice, { global: { plugins: [pinia] }, ...options });
}

describe('WakingNotice', () => {
  it('is a polite live region with no text while no request has been slow', () => {
    const connection = useConnectionStore();

    const wrapper = mountNotice();

    expect(connection.waking).toBe(false);
    expect(wrapper.attributes('aria-live')).toBe('polite');
    expect(wrapper.text()).toBe('');
  });

  it('shows the waking text inside its live region once a request has been slow', async () => {
    const connection = useConnectionStore();
    const wrapper = mountNotice();

    connection.slowStart();
    await nextTick();

    expect(connection.waking).toBe(true);
    expect(wrapper.get('[aria-live="polite"]').text()).toBe(WAKING_TEXT);
  });

  it('removes the text when the slow request ends', async () => {
    const connection = useConnectionStore();
    const wrapper = mountNotice();
    connection.slowStart();
    await nextTick();
    expect(wrapper.text()).toBe(WAKING_TEXT);

    connection.slowEnd();
    await nextTick();

    expect(connection.waking).toBe(false);
    expect(wrapper.text()).toBe('');
  });

  it('keeps the same live region in the page before, during and after the text', async () => {
    const connection = useConnectionStore();
    const wrapper = mountNotice({ attachTo: document.body });
    const region = wrapper.get('[aria-live="polite"]').element;
    expect(document.body.contains(region)).toBe(true);

    connection.slowStart();
    await nextTick();
    expect(wrapper.get('[aria-live="polite"]').element).toBe(region);
    expect(region.textContent?.trim()).toBe(WAKING_TEXT);

    connection.slowEnd();
    await nextTick();

    // The text is gone, and the region a screen reader watches is still the same element.
    expect(wrapper.get('[aria-live="polite"]').element).toBe(region);
    expect(document.body.contains(region)).toBe(true);
    expect(region.textContent).toBe('');
  });

  it('is the only live region, so the text is announced once', async () => {
    const connection = useConnectionStore();
    const wrapper = mountNotice();

    connection.slowStart();
    await nextTick();

    expect(wrapper.findAll('[aria-live]')).toHaveLength(1);
    expect(wrapper.findAll('[role="alert"], [role="status"], [role="log"]')).toHaveLength(0);
  });
});
