<script setup lang="ts">
// The New order dialog (design 10.4 and 10.6, requirements 8.1, 9.6, 9.9, 17.8). A native modal
// <dialog>, so the page behind it is inert and focus stays inside. The form is mounted on each
// open, so it always starts empty. Focus returns to the element that opened it, New order.
import type { Order } from '@sudu/shared';
import { nextTick, ref, useId, useTemplateRef } from 'vue';
import { formatOrderId } from '../lib/format.js';
import { useToastsStore } from '../stores/toasts.js';
import CreateOrderForm from './CreateOrderForm.vue';

const toasts = useToastsStore();

const titleId = `${useId()}-title`;
const dialog = useTemplateRef<HTMLDialogElement>('dialog');
const form = useTemplateRef<InstanceType<typeof CreateOrderForm>>('form');
const isOpen = ref(false);
let opener: HTMLElement | null = null;

/** Opens the dialog and moves focus to Product name (8.1). */
async function open(): Promise<void> {
  if (isOpen.value) return;
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  isOpen.value = true;
  await nextTick();
  dialog.value?.showModal();
  form.value?.focus();
}

function close(): void {
  dialog.value?.close();
  isOpen.value = false;
  opener?.focus();
  opener = null;
}

// Escape fires cancel. The default is stopped so the dialog closes through close() alone (9.9).
function onCancel(event: Event): void {
  event.preventDefault();
  close();
}

function onCreated(order: Order): void {
  close();
  toasts.push('success', `Order ${formatOrderId(order.id)} created`);
}

defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" class="dialog" :aria-labelledby="titleId" @cancel="onCancel">
    <template v-if="isOpen">
      <h2 :id="titleId" class="title">New order</h2>
      <CreateOrderForm ref="form" class="form" @created="onCreated" @cancel="close" />
    </template>
  </dialog>
</template>

<style scoped>
/* 480 px wide, full width minus 32 px under 640 px; padding 24 inside the 16 px radius. */
.dialog {
  width: min(480px, calc(100% - var(--space-8)));
  max-width: none;
  padding: var(--space-6);
  border: 1px solid var(--line);
  border-radius: var(--radius-dialog);
  background-color: var(--surface-card);
  color: var(--text-primary);
  box-shadow: var(--shadow-float);
}

/* Fades in and rises 8 px. Only `from` is set, so a cut animation still ends on these styles. */
.dialog[open] {
  animation: dialog-enter var(--duration-enter) var(--ease);
}

/* A neutral graphite scrim, no blur. */
.dialog::backdrop {
  background-color: rgba(23, 23, 23, 0.32);
}

@keyframes dialog-enter {
  from {
    opacity: 0;
    transform: translateY(var(--rise-distance));
  }
}

.title {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-20);
  line-height: var(--line-height-20);
}

.form {
  margin-top: var(--space-5);
}
</style>
