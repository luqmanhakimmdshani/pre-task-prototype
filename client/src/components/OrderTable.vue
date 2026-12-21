<script setup lang="ts">
// The order list as a table, from 640 px wide (design 10.4 and 10.6, requirements 3.1-3.6, 17.1,
// 17.2, 18.1). Each row is one order: the stamped ID as the row header, the values as stored or
// formatted, the API's priority and the row's status action.
import type { IsoDate, ListOrdersQuery, Order } from '@sudu/shared';
import { computed } from 'vue';
import { formatOrderId, formatQuantity } from '../lib/format.js';
import OverdueFlag from './OverdueFlag.vue';
import PriorityCell from './PriorityCell.vue';
import StatusAction from './StatusAction.vue';
import StatusBadge from './StatusBadge.vue';

const props = defineProps<{
  orders: Order[];
  /** The id of the heading that names the table. */
  labelledBy: string;
  sort: ListOrdersQuery['sort'];
  direction: ListOrdersQuery['order'];
  /** The client's UTC date, for the overdue flag and the priority explanation. */
  today: IsoDate;
}>();

// 17.2: the sorted column says how it is sorted. Created time has no column, so then none does.
const ariaSort = computed(() => (props.direction === 'asc' ? 'ascending' : 'descending'));
const prioritySort = computed(() => (props.sort === 'priority' ? ariaSort.value : undefined));
const dueDateSort = computed(() => (props.sort === 'dueDate' ? ariaSort.value : undefined));
</script>

<template>
  <div class="table-card">
    <table class="table" :aria-labelledby="labelledBy">
      <thead>
        <tr>
          <th scope="col">Order ID</th>
          <th scope="col">Product name</th>
          <th scope="col" class="number">Quantity</th>
          <th scope="col">Status</th>
          <th scope="col" :aria-sort="dueDateSort">Due date</th>
          <th scope="col" class="number" :aria-sort="prioritySort">Priority</th>
          <th scope="col">Action</th>
        </tr>
      </thead>
      <tbody>
        <!-- Keyed by id, so a changed order keeps its row and its focused button (10.8). -->
        <tr v-for="row in orders" :key="row.id">
          <th scope="row" class="order-id mono">{{ formatOrderId(row.id) }}</th>
          <td class="product">{{ row.productName }}</td>
          <td class="number mono">{{ formatQuantity(row.quantity) }}</td>
          <td><StatusBadge :status="row.status" /></td>
          <td>
            <span class="due">
              <span class="mono">{{ row.dueDate }}</span>
              <OverdueFlag :order="row" :today="today" />
            </span>
          </td>
          <td class="number">
            <PriorityCell :id="row.id" :order="row" :score="row.priority" :today="today" />
          </td>
          <td class="action"><StatusAction :order="row" /></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
/* A white card with a hairline border. No overflow clipping, so the priority tooltip can reach
   past the last row. */
.table-card {
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background-color: var(--surface-card);
  box-shadow: var(--shadow-1);
}

.table {
  width: 100%;
  border-collapse: collapse;
}

th,
td {
  padding: 0 var(--space-3);
  text-align: left;
  vertical-align: middle;
}

th:first-child,
td:first-child {
  padding-left: var(--space-4);
}

th:last-child,
td:last-child {
  padding-right: var(--space-4);
}

/* Header row: 40 px, secondary 13/20 at 500, with the rule under it. */
thead th {
  height: 40px;
  border-bottom: 1px solid var(--line);
  color: var(--text-secondary);
  font-size: var(--font-size-13);
  line-height: var(--line-height-13);
  white-space: nowrap;
}

/* Body rows: all 48 px, hairline dividers, none under the last row. */
tbody th,
tbody td {
  height: 48px;
}

tbody tr + tr > * {
  border-top: 1px solid var(--line);
}

/* Row hover: one quiet step that keeps the muted order ID at 4.54:1 (tokens.css). The last row's
   outer cells follow the card's corner, 12 px less the 1 px border, so the tint stays inside it. */
tbody th,
tbody td {
  transition-property: background-color;
  transition-duration: var(--duration-hover);
  transition-timing-function: var(--ease);
}

tbody tr:hover > * {
  background-color: var(--surface-hover);
}

tbody tr:last-child > :first-child {
  border-bottom-left-radius: calc(var(--radius-card) - 1px);
}

tbody tr:last-child > :last-child {
  border-bottom-right-radius: calc(var(--radius-card) - 1px);
}

/* Quantity and Priority line up on the right. */
.number {
  text-align: right;
}

/* The stamped traveller number: Plex Mono 13, muted, tabular (design 10.6). */
.order-id {
  color: var(--text-muted);
  font-size: var(--font-size-13);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-13);
  white-space: nowrap;
}

.product {
  color: var(--text-primary);
}

tbody .mono {
  white-space: nowrap;
}

/* The date and its overdue stamp on one line, 8 px apart. */
.due {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-2);
  white-space: nowrap;
}

.action {
  white-space: nowrap;
}

/* The seven columns need about 960 px. Narrower than that (the cards take over under 640 px) the
   table scrolls inside its card, so the page itself never scrolls sideways. */
@media (width < 960px) {
  .table-card {
    overflow-x: auto;
  }
}
</style>
