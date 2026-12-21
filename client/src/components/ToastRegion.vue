<script setup lang="ts">
// The toast stack (design 10.4, requirement 17.5). The polite live region is in the page from the
// start, so a screen reader is already watching it when a toast is added and reads only the new
// toast. The store removes a success toast after 5 seconds and keeps an error toast until its
// Dismiss button is used.
import { nextTick, useId, useTemplateRef } from 'vue';
import { useToastsStore } from '../stores/toasts.js';

const store = useToastsStore();
// Unique per region, so each Dismiss button can name the text of its own toast as its description.
const idPrefix = useId();
const region = useTemplateRef<HTMLDivElement>('region');

function textId(toastId: number): string {
  return `${idPrefix}-toast-${toastId}`;
}

// Removes the toast. When its Dismiss button had focus, focus moves to the Dismiss button that
// takes its place, or else the one before it, instead of falling back to the page.
async function dismiss(toastId: number, event: MouseEvent): Promise<void> {
  const hadFocus = document.activeElement === event.currentTarget;
  const index = store.toasts.findIndex((toast) => toast.id === toastId);
  store.dismiss(toastId);
  if (!hadFocus) return;

  await nextTick();
  const buttons = region.value?.querySelectorAll('button');
  (buttons?.[index] ?? buttons?.[index - 1])?.focus();
}
</script>

<template>
  <div ref="region" class="region" aria-live="polite">
    <!-- role="list" keeps the list semantics that Safari drops from a list without bullets. -->
    <ul v-if="store.toasts.length > 0" role="list" class="list">
      <li
        v-for="toast in store.toasts"
        :key="toast.id"
        class="toast"
        :class="{ error: toast.kind === 'error' }"
      >
        <p :id="textId(toast.id)" class="text">{{ toast.text }}</p>
        <button
          type="button"
          class="dismiss"
          :aria-describedby="textId(toast.id)"
          @click="dismiss(toast.id, $event)"
        >
          Dismiss
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
/* Bottom right, 24 px from the edges like the page padding. Only the toasts take pointer input,
   so a click in the gap between two toasts still reaches the page below. */
.region {
  position: fixed;
  right: var(--space-6);
  bottom: var(--space-6);
  z-index: 10;
  width: 360px;
  pointer-events: none;
}

.list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

/* The 4 px padding sets the 8 px Dismiss button concentric in the 12 px corner (12 - 4 = 8). */
.toast {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-1);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background-color: var(--surface-card);
  box-shadow: var(--shadow-float);
  pointer-events: auto;
  animation: toast-enter var(--duration-enter) var(--ease);
}

/* 6 px above and below centres the first line on the 32 px button, so the text and Dismiss share
   a line. The text says what happened; the colour only repeats it. */
.text {
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: 6px 0 6px var(--space-3);
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.error .text {
  color: var(--negative-ink);
}

/* A quiet text button. The transparent border shows as a real one in forced-colours mode, and
   11 px of padding plus that border keeps the label 12 px in, matching the text on the left. */
.dismiss {
  flex: none;
  height: 32px;
  padding: 0 11px;
  border: 1px solid transparent;
  border-radius: var(--radius-control);
  background-color: transparent;
  color: var(--text-secondary);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.dismiss:hover {
  background-color: var(--surface-raised);
  color: var(--text-primary);
}

/* Fade in and rise 8 px. Only the start is given, so each toast ends on its own styles. */
@keyframes toast-enter {
  from {
    opacity: 0;
    transform: translateY(var(--rise-distance));
  }
}

/* Under 640 px: the full width less the 16 px page padding on each side, so nothing scrolls
   sideways at 360 px (18.3). */
@media (width < 640px) {
  .region {
    right: var(--space-4);
    bottom: var(--space-4);
    left: var(--space-4);
    width: auto;
  }
}

/* Reduced motion (17.11): toasts appear without the entrance. */
@media (prefers-reduced-motion: reduce) {
  .toast {
    animation: none;
  }
}
</style>
