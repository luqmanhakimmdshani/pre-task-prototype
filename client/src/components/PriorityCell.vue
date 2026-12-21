<script setup lang="ts">
// The Priority cell (design 10.4 and 10.6, requirements 3.6, 12.7, 13.1-13.6): a button holding
// a gauge of the score's two parts and the score the API returned. Its tooltip explains the
// score for the eye; assistive technology reads the same explanation as the button's description.
import { priorityParts } from '@sudu/shared';
import type { IsoDate, Order } from '@sudu/shared';
import { computed, ref, watchEffect } from 'vue';
import { explainPriority, explainPrioritySpoken } from '../lib/format.js';

const props = defineProps<{
  order: Pick<Order, 'quantity' | 'dueDate' | 'status'>;
  /** The order id, which makes the description's element id unique on the page. */
  id: number;
  /** The API's priority, shown as given and never recomputed (3.6). */
  score: number;
  /** The client's UTC date, for the gauge and the due-date wording. */
  today: IsoDate;
}>();

// The track is 96 px wide. The segments are the score's two weighted parts, with the same 0.6
// and 0.4 as priorityParts() in shared/src/priority.ts: change both together.
const TRACK_PX = 96;
// Scores from 70 draw in the accent's two shades (design 10.6).
const TOP_SCORE = 70;

const open = ref(false);
const descriptionId = computed(() => `prio-desc-${props.id}`);
const segments = computed(() => {
  // A COMPLETED order scores 0 (12.4), so its gauge is empty.
  if (props.order.status === 'COMPLETED') return { urgency: 0, volume: 0 };
  const { urgency, volume } = priorityParts(props.order, props.today);
  return { urgency: 0.6 * urgency * TRACK_PX, volume: 0.4 * volume * TRACK_PX };
});

// Enter and Space toggle the tooltip. Cancelling the key stops the browser from also clicking
// the button, which would toggle it a second time.
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  open.value = !open.value;
}

// Escape hides the tooltip wherever focus is, so one the pointer opened can be dismissed without
// moving the pointer (13.5, WCAG 1.4.13). The listener exists only while the tooltip is shown.
function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') open.value = false;
}
watchEffect((onCleanup) => {
  if (!open.value) return;
  document.addEventListener('keydown', onDocumentKeydown);
  onCleanup(() => document.removeEventListener('keydown', onDocumentKeydown));
});
</script>

<template>
  <span class="priority-cell" @pointerenter="open = true" @pointerleave="open = false">
    <button
      type="button"
      class="priority-button"
      :aria-label="`Priority ${score}`"
      :aria-describedby="descriptionId"
      @focus="open = true"
      @blur="open = false"
      @keydown="onKeydown"
    >
      <span class="gauge" :class="{ top: score >= TOP_SCORE }" aria-hidden="true">
        <span class="urgency" :style="{ width: `${segments.urgency}px` }"></span>
        <span class="volume" :style="{ width: `${segments.volume}px` }"></span>
      </span>
      <span class="figure mono">{{ score }}</span>
    </button>
    <span :id="descriptionId" class="visually-hidden">
      {{ explainPrioritySpoken(order, today, score) }}
    </span>
    <Transition name="tooltip">
      <span v-if="open" class="tooltip" aria-hidden="true">
        {{ explainPriority(order, today, score) }}
      </span>
    </Transition>
  </span>
</template>

<style scoped>
/* The tooltip is placed against this box. */
.priority-cell {
  position: relative;
  display: inline-flex;
}

/* The gauge and the figure are the control, so it has no box of its own. The figure sets the
   baseline, so it lines up with the text around it. Focus shows the ring from base.css; the 4 px
   radius keeps that ring a rounded rectangle around the tight box. */
.priority-button {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-2);
  padding: 0;
  border: 0;
  border-radius: var(--radius-stamp);
  background-color: transparent;
  color: var(--text-primary);
}

/* 96 x 8 px, centred on the figure's line. The segments fill it from the left, urgency first. */
.gauge {
  display: flex;
  flex: none;
  align-self: center;
  width: 96px;
  height: 8px;
  overflow: hidden;
  border-radius: 2px;
  background-color: var(--gauge-track);
}

.urgency,
.volume {
  flex: none;
}

.urgency {
  background-color: var(--gauge-urgency);
}

.volume {
  background-color: var(--gauge-volume);
}

.top .urgency {
  background-color: var(--gauge-urgency-top);
}

.top .volume {
  background-color: var(--gauge-volume-top);
}

/* Three digits wide and right-aligned, so figures and gauges line up from row to row. */
.figure {
  min-width: 3ch;
  font-size: var(--font-size-13);
  line-height: var(--line-height-13);
  text-align: right;
}

/* Under the cell with the right edges aligned. 8 px down keeps it clear of the focus ring,
   which reaches 4 px out (2 px offset plus 2 px). */
.tooltip {
  position: absolute;
  top: calc(100% + var(--space-2));
  right: 0;
  z-index: 1;
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background-color: var(--surface-card);
  box-shadow: var(--shadow-float);
  color: var(--text-primary);
  font-size: var(--font-size-13);
  line-height: var(--line-height-13);
  white-space: nowrap;
}

/* Covers the 8 px gap and the top border, so a pointer moving from the cell onto the tooltip
   never leaves the cell (13.5). */
.tooltip::before {
  content: '';
  position: absolute;
  right: 0;
  bottom: 100%;
  left: 0;
  height: calc(var(--space-2) + 1px);
}

/* A fade only. base.css turns it off under reduced motion. */
.tooltip-enter-active,
.tooltip-leave-active {
  transition-property: opacity;
  transition-duration: var(--duration-tooltip);
  transition-timing-function: var(--ease);
}

.tooltip-enter-from,
.tooltip-leave-to {
  opacity: 0;
}
</style>
