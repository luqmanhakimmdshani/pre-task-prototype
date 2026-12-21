<script setup lang="ts">
// The overdue flag (design 10.4 and 10.6, requirements 6.1-6.3): the stamp `Overdue 3 d` for the
// eye and `Overdue 3 days` for assistive technology, shown only while the order is overdue. It is
// text first; its colour only repeats what the words say.
import { daysBetween, isOverdue } from '@sudu/shared';
import type { IsoDate, Order } from '@sudu/shared';
import { computed } from 'vue';
import { overdueShort, overdueSpoken } from '../lib/format.js';

const props = defineProps<{
  order: Pick<Order, 'dueDate' | 'status'>;
  /** The client's UTC date. */
  today: IsoDate;
}>();

const overdue = computed(() => isOverdue(props.order, props.today));
// Days overdue: the days until due, priorityParts()'s daysUntilDue, negated.
const days = computed(() => -daysBetween(props.today, props.order.dueDate));
</script>

<template>
  <span v-if="overdue" class="overdue-flag">
    <span class="stamp mono" aria-hidden="true">{{ overdueShort(days) }}</span>
    <span class="visually-hidden">{{ overdueSpoken(days) }}</span>
  </span>
</template>

<style scoped>
/* Set like the stamp on a paper traveller (design 10.6). */
.stamp {
  display: inline-block;
  padding: 0 var(--space-1);
  border: 1px solid var(--negative-ink);
  border-radius: var(--radius-stamp);
  color: var(--negative-ink);
  font-size: var(--font-size-12);
  line-height: var(--line-height-12);
  white-space: nowrap;
}
</style>
