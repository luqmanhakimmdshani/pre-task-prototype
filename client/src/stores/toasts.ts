// Toast messages (design 10.3, requirement 17.5). The store only holds the list; ToastRegion
// renders it in a polite live region, each toast with a Dismiss button.
import { defineStore } from 'pinia';
import { ref } from 'vue';

export type ToastKind = 'success' | 'error';

export interface Toast {
  /** Unique for the life of the page: ids only increase and are never reused. */
  id: number;
  kind: ToastKind;
  /** Plain text, such as `Order PO-000051 created`. */
  text: string;
}

// A success toast is removed after 5 seconds. An error toast has no timer and stays until it is
// dismissed (17.5).
const SUCCESS_TOAST_MS = 5_000;

// Module level, not per store instance, so an id is never reused even if the store is created
// again.
let lastId = 0;

export const useToastsStore = defineStore('toasts', () => {
  const toasts = ref<Toast[]>([]);
  // Pending removal timers of success toasts, by toast id, so dismiss can cancel them. Not state:
  // nothing renders a timer handle.
  const timers = new Map<number, ReturnType<typeof setTimeout>>();

  /** Shows a toast and returns its id. A success toast removes itself after 5 seconds. */
  function push(kind: ToastKind, text: string): number {
    lastId += 1;
    const id = lastId;
    toasts.value.push({ id, kind, text });
    if (kind === 'success') {
      const timer = setTimeout(() => dismiss(id), SUCCESS_TOAST_MS);
      timers.set(id, timer);
    }
    return id;
  }

  /** Removes the toast and cancels its pending timer. An id that no toast has is ignored. */
  function dismiss(id: number): void {
    const timer = timers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(id);
    }
    const index = toasts.value.findIndex((toast) => toast.id === id);
    if (index !== -1) toasts.value.splice(index, 1);
  }

  return { toasts, push, dismiss };
});
