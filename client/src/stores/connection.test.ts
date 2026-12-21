import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useConnectionStore } from './connection.js';

// Each test gets a fresh Pinia, so the count starts at 0, and a fake clock, so a test can show
// that the store keeps the waking notice up however long a request waits (7.2).
beforeEach(() => {
  setActivePinia(createPinia());
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('waking', () => {
  it('is false before any request has been slow', () => {
    const store = useConnectionStore();

    expect(store.slowCount).toBe(0);
    expect(store.waking).toBe(false);
  });

  it('is true once a request has been slow', () => {
    const store = useConnectionStore();

    store.slowStart();

    expect(store.slowCount).toBe(1);
    expect(store.waking).toBe(true);
  });

  it('stays true while one of two slow requests is still waiting', () => {
    const store = useConnectionStore();
    store.slowStart();
    store.slowStart();

    store.slowEnd();

    expect(store.slowCount).toBe(1);
    expect(store.waking).toBe(true);
  });

  it('turns false when the last slow request ends', () => {
    const store = useConnectionStore();
    store.slowStart();
    store.slowStart();
    store.slowEnd();

    store.slowEnd();

    expect(store.slowCount).toBe(0);
    expect(store.waking).toBe(false);
  });

  it('stays true however long a slow request waits, until slowEnd', () => {
    const store = useConnectionStore();
    store.slowStart();

    // Past the api client's 90-second timeout. The store has no timer of its own: only slowEnd,
    // which the api client calls when the request ends, takes the notice down.
    vi.advanceTimersByTime(120_000);
    expect(store.waking).toBe(true);

    store.slowEnd();
    expect(store.waking).toBe(false);
  });
});

describe('slowEnd', () => {
  it('never takes slowCount below 0', () => {
    const store = useConnectionStore();

    store.slowEnd();

    expect(store.slowCount).toBe(0);
    expect(store.waking).toBe(false);
  });

  it('after an extra call on 0, still lets the next slow request turn waking on', () => {
    const store = useConnectionStore();
    store.slowEnd();

    store.slowStart();

    expect(store.slowCount).toBe(1);
    expect(store.waking).toBe(true);
  });
});
