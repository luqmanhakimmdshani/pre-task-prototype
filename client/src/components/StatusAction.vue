<script setup lang="ts">
// The row's status action (design 10.4 and 10.6, requirements 10.1-10.4, 10.6, 10.8): `Start` for
// a PENDING order, `Complete` for an IN_PROGRESS one and nothing for a COMPLETED one. The store
// sends the change and shows the result; this button only asks for it and keeps focus in the row.
import { nextStatus } from '@sudu/shared';
import type { Order } from '@sudu/shared';
import { computed, useTemplateRef, watch } from 'vue';
import { formatOrderId } from '../lib/format.js';
import { useOrdersStore } from '../stores/orders.js';

const props = defineProps<{ order: Order }>();

const orders = useOrdersStore();
const root = useTemplateRef<HTMLSpanElement>('root');
const button = useTemplateRef<HTMLButtonElement>('button');

const next = computed(() => nextStatus(props.order.status));
const updating = computed(() => orders.updatingIds.has(props.order.id));
const label = computed(() => {
  if (updating.value) return 'Updating';
  return next.value === 'IN_PROGRESS' ? 'Start' : 'Complete';
});
// The name starts with the visible label, so speech users can say what they see (WCAG 2.5.3).
const accessibleName = computed(() => `${label.value} ${formatOrderId(props.order.id)}`);

// While the change waits the button stays focusable (aria-disabled, not disabled), so focus is
// not lost, and every activation is cancelled here as well as in the store (10.6).
function onClick(event: MouseEvent): void {
  if (updating.value) {
    event.preventDefault();
    return;
  }
  void orders.advance(props.order);
}

// Cancelling the key stops the browser from turning Enter or Space into a click.
function onKey(event: KeyboardEvent): void {
  if (updating.value && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
}

// 10.8: when a confirmed change leaves no action and the button had focus, focus moves to the
// row's Priority button. 'pre' runs this before the re-render removes the button, while it still
// holds focus. The same button stays when Start becomes Complete, so focus needs no help there.
watch(
  () => props.order.status,
  (status) => {
    if (nextStatus(status) !== null) return;
    if (!button.value || document.activeElement !== button.value) return;
    root.value?.closest('tr, article')?.querySelector<HTMLElement>('.priority-button')?.focus();
  },
  { flush: 'pre' },
);
</script>

<template>
  <span ref="root" class="status-action">
    <button
      v-if="next"
      ref="button"
      type="button"
      class="action"
      :aria-label="accessibleName"
      :aria-disabled="updating ? 'true' : undefined"
      @click="onClick"
      @keydown="onKey"
      @keyup="onKey"
    >
      {{ label }}
    </button>
  </span>
</template>

<style scoped>
/* A secondary button (design 10.6): white fill, hairline border, primary text, 32 px tall to fit
   the 48 px row. 12 px of padding inside the 8 px control radius. */
.action {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  padding: 0 var(--space-3);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background-color: var(--surface-card);
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
  cursor: pointer;
}

.action:hover {
  background-color: var(--surface-raised);
}

/* Waiting for the API: the label says so, the text steps back and the pointer stops promising a
   click. Secondary text keeps 7.8:1 on white, so the state stays readable. */
.action[aria-disabled='true'] {
  background-color: var(--surface-card);
  color: var(--text-secondary);
  cursor: default;
}
</style>
