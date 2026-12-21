import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastsStore } from './toasts.js';

// Each test gets a fresh Pinia, so no toast carries over, and a fake clock, so the 5-second
// removal of a success toast (17.5) is checked to the millisecond without waiting.
beforeEach(() => {
  setActivePinia(createPinia());
  vi.useFakeTimers();
});

afterEach(() => {
  // Back to the real clock. Vitest discards any timer a test left pending.
  vi.useRealTimers();
});

describe('push', () => {
  it('adds a toast with the given kind and text and returns its id', () => {
    const store = useToastsStore();

    const id = store.push('success', 'Order PO-000051 created');

    expect(store.toasts).toStrictEqual([{ id, kind: 'success', text: 'Order PO-000051 created' }]);
  });

  it('gives each toast its own id and keeps the toasts in the order they were pushed', () => {
    const store = useToastsStore();

    const first = store.push('success', 'PO-000042 is now In progress');
    const second = store.push('error', 'PO-000043 was not changed, try again');
    const third = store.push('success', 'PO-000044 is now Completed');

    expect(new Set([first, second, third]).size).toBe(3);
    expect(store.toasts.map((toast) => toast.id)).toStrictEqual([first, second, third]);
  });

  it('never reuses the id of a dismissed toast', () => {
    const store = useToastsStore();
    const first = store.push('success', 'PO-000042 is now In progress');
    const second = store.push('error', 'PO-000043 was not changed, try again');
    store.dismiss(first);
    store.dismiss(second);

    const third = store.push('success', 'PO-000044 is now Completed');

    expect([first, second]).not.toContain(third);
  });
});

describe('a success toast', () => {
  it('is still shown at 4999 ms and removed at 5000 ms', () => {
    const store = useToastsStore();
    const id = store.push('success', 'Order PO-000051 created');

    vi.advanceTimersByTime(4_999);
    expect(store.toasts.map((toast) => toast.id)).toStrictEqual([id]);

    vi.advanceTimersByTime(1);
    expect(store.toasts).toStrictEqual([]);
  });

  it('is timed from its own push, not from an earlier toast', () => {
    const store = useToastsStore();
    store.push('success', 'PO-000042 is now In progress');
    vi.advanceTimersByTime(2_000);
    const later = store.push('success', 'PO-000043 is now In progress');

    // 5 s after the first push and 3 s after the second.
    vi.advanceTimersByTime(3_000);
    expect(store.toasts.map((toast) => toast.id)).toStrictEqual([later]);

    // 5 s after the second push.
    vi.advanceTimersByTime(2_000);
    expect(store.toasts).toStrictEqual([]);
  });

  it('leaves the error toasts around it in place when it is removed', () => {
    const store = useToastsStore();
    const before = store.push('error', 'PO-000042 had already changed, showing its current status');
    store.push('success', 'Order PO-000051 created');
    const after = store.push('error', 'PO-000043 was not changed, try again');

    vi.advanceTimersByTime(5_000);

    expect(store.toasts.map((toast) => toast.id)).toStrictEqual([before, after]);
  });
});

describe('an error toast', () => {
  it('is still shown after 60 seconds, until dismiss removes it', () => {
    const store = useToastsStore();
    const id = store.push('error', 'PO-000042 was not changed, try again');

    vi.advanceTimersByTime(60_000);
    expect(store.toasts.map((toast) => toast.id)).toStrictEqual([id]);

    store.dismiss(id);
    expect(store.toasts).toStrictEqual([]);
  });

  it('is not removed even when every pending timer runs', () => {
    const store = useToastsStore();
    const id = store.push('error', 'PO-000042 no longer exists, the list has been refreshed');

    // Fires every pending timer, whatever its delay.
    vi.runAllTimers();

    expect(store.toasts.map((toast) => toast.id)).toStrictEqual([id]);
  });
});

describe('dismiss', () => {
  it('removes only the toast with the given id', () => {
    const store = useToastsStore();
    const first = store.push('error', 'PO-000042 had already changed, showing its current status');
    const second = store.push('success', 'Order PO-000051 created');
    const third = store.push('error', 'PO-000043 was not changed, try again');

    store.dismiss(second);

    expect(store.toasts).toStrictEqual([
      {
        id: first,
        kind: 'error',
        text: 'PO-000042 had already changed, showing its current status',
      },
      { id: third, kind: 'error', text: 'PO-000043 was not changed, try again' },
    ]);
  });

  it('cancels the removal timer of a success toast, so a later tick removes nothing else', () => {
    const store = useToastsStore();
    const dismissed = store.push('success', 'Order PO-000051 created');
    vi.advanceTimersByTime(1_000);

    store.dismiss(dismissed);
    expect(vi.getTimerCount()).toBe(0);

    const kept = store.push('error', 'PO-000042 was not changed, try again');
    // Past the 5 s mark at which the dismissed toast's timer would have fired.
    expect(() => vi.advanceTimersByTime(10_000)).not.toThrow();
    expect(store.toasts.map((toast) => toast.id)).toStrictEqual([kept]);
  });

  it('ignores an id that no toast has', () => {
    const store = useToastsStore();
    const success = store.push('success', 'Order PO-000051 created');
    const error = store.push('error', 'PO-000042 was not changed, try again');

    store.dismiss(Math.max(success, error) + 1);

    expect(store.toasts).toStrictEqual([
      { id: success, kind: 'success', text: 'Order PO-000051 created' },
      { id: error, kind: 'error', text: 'PO-000042 was not changed, try again' },
    ]);
    // The success toast keeps its own timer and still leaves at 5 s.
    vi.advanceTimersByTime(5_000);
    expect(store.toasts.map((toast) => toast.id)).toStrictEqual([error]);
  });

  it('ignores a success toast that its timer has already removed', () => {
    const store = useToastsStore();
    const expired = store.push('success', 'Order PO-000051 created');
    const error = store.push('error', 'PO-000042 was not changed, try again');
    vi.advanceTimersByTime(5_000);

    store.dismiss(expired);

    expect(store.toasts.map((toast) => toast.id)).toStrictEqual([error]);
  });
});
