<script setup lang="ts">
// The toolbar above the order list (design 10.4 and 10.6, requirements 5.2, 5.3, 5.7, 8.1): the
// status filter and the sort order on the left, Refresh and the primary New order on the right.
// The store loads the list; this only asks for it. New order is passed up, the view opens the form.
import { ORDER_STATUSES, STATUS_LABELS } from '@sudu/shared';
import type { ListOrdersQuery, OrderStatus } from '@sudu/shared';
import { computed } from 'vue';
import { useOrdersStore } from '../stores/orders.js';

const emit = defineEmits<{ newOrder: [] }>();

const orders = useOrdersStore();

type SortField = ListOrdersQuery['sort'];
type SortDirection = ListOrdersQuery['order'];

// The six sort orders in the order design 10.4 lists them. `value` is the option's key in the
// <select>; the field and direction sent to the store come from this list, never from the text.
const SORT_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
  field: SortField;
  direction: SortDirection;
}> = [
  {
    value: 'priority-desc',
    label: 'Priority, highest first',
    field: 'priority',
    direction: 'desc',
  },
  { value: 'priority-asc', label: 'Priority, lowest first', field: 'priority', direction: 'asc' },
  { value: 'dueDate-asc', label: 'Due date, soonest first', field: 'dueDate', direction: 'asc' },
  { value: 'dueDate-desc', label: 'Due date, latest first', field: 'dueDate', direction: 'desc' },
  {
    value: 'createdAt-desc',
    label: 'Created, newest first',
    field: 'createdAt',
    direction: 'desc',
  },
  { value: 'createdAt-asc', label: 'Created, oldest first', field: 'createdAt', direction: 'asc' },
];

const sortValue = computed(() => `${orders.sort}-${orders.order}`);

function isStatusFilter(value: string): value is OrderStatus | '' {
  return value === '' || (ORDER_STATUSES as readonly string[]).includes(value);
}

function onStatusChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  if (isStatusFilter(value)) void orders.setStatus(value);
}

function onSortChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  const chosen = SORT_OPTIONS.find((option) => option.value === value);
  if (chosen) void orders.setSort(chosen.field, chosen.direction);
}
</script>

<template>
  <div class="toolbar">
    <div class="group">
      <div class="field">
        <label class="label" for="orders-status">Status</label>
        <select id="orders-status" class="select" :value="orders.status" @change="onStatusChange">
          <option value="">All statuses</option>
          <option v-for="status in ORDER_STATUSES" :key="status" :value="status">
            {{ STATUS_LABELS[status] }}
          </option>
        </select>
      </div>
      <div class="field">
        <label class="label" for="orders-sort">Sort</label>
        <select id="orders-sort" class="select" :value="sortValue" @change="onSortChange">
          <option v-for="option in SORT_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </div>
    </div>
    <div class="group">
      <button type="button" class="button secondary" @click="orders.refresh()">Refresh</button>
      <button type="button" class="button primary" @click="emit('newOrder')">New order</button>
    </div>
  </div>
</template>

<style scoped>
/* Selects left, buttons right, 12 px apart. On a narrow screen the groups wrap onto two lines. */
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}

/* The label sits beside its select, 8 px apart, so the toolbar stays one 36 px line. */
.field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.label {
  color: var(--text-secondary);
}

/* 36 px like the buttons beside it; the grey border holds 3.4:1 on white (17.10). The native
   arrow stays, so no icon is drawn. */
.select {
  height: 36px;
  padding: 0 var(--space-2);
  border: 1px solid var(--line-control);
  border-radius: var(--radius-control);
  background-color: var(--surface-card);
  color: var(--text-primary);
  cursor: pointer;
}

.select:hover {
  border-color: var(--text-secondary);
}

.button {
  height: 36px;
  padding: 0 var(--space-4);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
  cursor: pointer;
}

.secondary {
  background-color: var(--surface-card);
}

.secondary:hover {
  background-color: var(--surface-raised);
}

/* The one primary action: amber fill with dark text (8.8:1). The transparent border shows as a
   real one in forced-colours mode. */
.primary {
  border-color: transparent;
  background-color: var(--accent);
}

.primary:hover {
  background-color: var(--accent-hover);
}
</style>
