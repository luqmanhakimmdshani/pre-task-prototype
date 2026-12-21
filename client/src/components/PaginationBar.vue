<script setup lang="ts">
// Paging under the order list (design 10.4 and 10.5, requirements 5.4-5.6): where the list is,
// how many orders match, and Previous and Next. The view hides it while the list is empty.
import { computed } from 'vue';
import { formatQuantity } from '../lib/format.js';
import { useOrdersStore } from '../stores/orders.js';

const orders = useOrdersStore();

const pages = computed(() => Math.max(1, Math.ceil(orders.total / orders.limit)));
const onFirst = computed(() => orders.page <= 1);
const onLast = computed(() => orders.page >= pages.value);
const count = computed(() =>
  orders.total === 1 ? '1 order' : `${formatQuantity(orders.total)} orders`,
);

// At the ends the buttons are aria-disabled, not disabled, so a focused Next stays focused when
// it takes the list to the last page. Every press there is ignored.
function previous(): void {
  if (!onFirst.value) void orders.goToPage(orders.page - 1);
}

function next(): void {
  if (!onLast.value) void orders.goToPage(orders.page + 1);
}
</script>

<template>
  <nav class="pagination" aria-label="Pagination">
    <p class="summary">
      <span>Page {{ orders.page }} of {{ pages }}</span>
      <span>{{ count }}</span>
    </p>
    <div class="buttons">
      <button
        type="button"
        class="button"
        :aria-disabled="onFirst ? 'true' : undefined"
        @click="previous"
      >
        Previous
      </button>
      <button
        type="button"
        class="button"
        :aria-disabled="onLast ? 'true' : undefined"
        @click="next"
      >
        Next
      </button>
    </div>
  </nav>
</template>

<style scoped>
.pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.summary {
  display: flex;
  gap: var(--space-4);
  margin: 0;
  color: var(--text-secondary);
}

.buttons {
  display: flex;
  gap: var(--space-2);
}

/* Secondary buttons, 32 px like the row actions. */
.button {
  height: 32px;
  padding: 0 var(--space-3);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background-color: var(--surface-card);
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.button:hover {
  background-color: var(--surface-raised);
}

/* At an end: muted text (4.7:1 on white) and no hover, so it reads as unavailable. */
.button[aria-disabled='true'] {
  color: var(--text-muted);
  cursor: default;
}

.button[aria-disabled='true']:hover {
  background-color: var(--surface-card);
}
</style>
