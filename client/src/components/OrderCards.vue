<script setup lang="ts">
// The order list as stacked cards, under 640 px wide (design 10.4 and 10.6, requirements 18.2,
// 18.3). Each card holds what a table row holds, every value labelled in text, and the priority
// explanation written out, since a phone has no hover to open the table's tooltip.
import type { IsoDate, Order } from '@sudu/shared';
import {
  explainPriority,
  explainPrioritySpoken,
  formatOrderId,
  formatQuantity,
} from '../lib/format.js';
import OverdueFlag from './OverdueFlag.vue';
import StatusAction from './StatusAction.vue';
import StatusBadge from './StatusBadge.vue';

const props = defineProps<{
  orders: Order[];
  /** The client's UTC date, for the overdue flag and the priority explanation. */
  today: IsoDate;
}>();

// The visible explanation, which may only break at its ` · `: the spaces inside each part are
// non-breaking, so a narrow card never leaves the score alone on the last line.
function explanationText(row: Order): string {
  return explainPriority(row, props.today, row.priority)
    .split(' · ')
    .map((part) => part.replaceAll(' ', '\u00a0'))
    .join(' · ');
}

// The id of a card's Order ID value, which names the card for assistive technology.
function idValueId(id: number): string {
  return `order-card-${id}-id`;
}
</script>

<template>
  <div class="order-cards">
    <!-- Keyed by id, so a changed order keeps its card and its focused button (10.8). -->
    <article
      v-for="row in orders"
      :key="row.id"
      class="order-card"
      :aria-labelledby="idValueId(row.id)"
    >
      <dl class="fields">
        <dt>Order ID</dt>
        <dd :id="idValueId(row.id)" class="order-id mono">{{ formatOrderId(row.id) }}</dd>

        <dt>Product name</dt>
        <dd>{{ row.productName }}</dd>

        <dt>Quantity</dt>
        <dd class="mono">{{ formatQuantity(row.quantity) }}</dd>

        <dt>Status</dt>
        <dd><StatusBadge :status="row.status" /></dd>

        <dt>Due date</dt>
        <dd>
          <span class="due">
            <span class="mono">{{ row.dueDate }}</span>
            <OverdueFlag :order="row" :today="today" />
          </span>
        </dd>

        <dt>Priority</dt>
        <!-- StatusAction moves focus here once the order has no action left (10.8), as it moves
             to the Priority button in a table row. -->
        <dd class="priority priority-button" tabindex="-1">
          <span class="score mono" aria-hidden="true">{{ row.priority }}</span>
          <span class="explanation" aria-hidden="true">
            {{ explanationText(row) }}
          </span>
          <span class="visually-hidden">
            {{ explainPrioritySpoken(row, today, row.priority) }}
          </span>
        </dd>
      </dl>

      <StatusAction class="card-action" :order="row" />
    </article>
  </div>
</template>

<style scoped>
/* 12 px between cards. */
.order-cards {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

/* A white card with a hairline border and 16 px padding: at 360 px the card is 328 px wide and
   its content 294 px. */
.order-card {
  min-width: 0;
  padding: var(--space-4);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background-color: var(--surface-card);
  box-shadow: var(--shadow-1);
}

/* Label left, value right. The label column takes its longest label (`Product name`, about
   86 px); the value column takes the rest, about 192 px at 360 px, and may shrink to nothing
   before it pushes past the card. */
.fields {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  align-items: baseline;
  gap: var(--space-2) var(--space-4);
  margin: 0;
}

dt {
  color: var(--text-secondary);
  font-size: var(--font-size-13);
  line-height: var(--line-height-13);
}

/* Values line up on the right, so the quantity and the score sit in one right-hand column.
   Long product names wrap inside the column instead of widening it. */
dd {
  min-width: 0;
  margin: 0;
  color: var(--text-primary);
  text-align: right;
  overflow-wrap: anywhere;
}

/* The stamped traveller number: Plex Mono 13, muted, tabular (design 10.6). */
.order-id {
  color: var(--text-muted);
  font-size: var(--font-size-13);
  line-height: var(--line-height-13);
}

/* The date and its overdue stamp 8 px apart; the stamp drops under the date if the line is full. */
.due {
  display: inline-flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
}

/* The score, then the explanation under it in secondary 13/20. */
.score {
  display: block;
  font-weight: var(--font-weight-medium);
}

.explanation {
  display: block;
  color: var(--text-secondary);
  font-size: var(--font-size-13);
  line-height: var(--line-height-13);
}

/* A focus target from script only, so it shows the ring only after keyboard use. */
.priority:focus:not(:focus-visible) {
  outline: none;
}

/* The action sits under the values, at the card's left edge. */
.card-action {
  display: block;
  margin-top: var(--space-3);
}

.card-action:empty {
  display: none;
}
</style>
