<script setup lang="ts">
// An order's status as quiet text with a dot in its colour (design 10.4 and 10.6, requirements
// 3.4, 17.9). The words carry the status; the dot only repeats it, so it is hidden from
// assistive technology.
import { STATUS_LABELS } from '@sudu/shared';
import type { OrderStatus } from '@sudu/shared';

defineProps<{ status: OrderStatus }>();

// The dot of each status takes --status-pending, --status-progress or --status-completed.
const DOT_CLASS: Record<OrderStatus, string> = {
  PENDING: 'pending',
  IN_PROGRESS: 'progress',
  COMPLETED: 'completed',
};
</script>

<template>
  <span class="status-badge">
    <span class="dot" :class="DOT_CLASS[status]" aria-hidden="true"></span>
    {{ STATUS_LABELS[status] }}
  </span>
</template>

<style scoped>
/* The label sets the baseline, so it lines up with the text around it; the dot stays centred. */
.status-badge {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-2);
  white-space: nowrap;
}

.dot {
  flex: none;
  align-self: center;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.pending {
  background-color: var(--status-pending);
}

.progress {
  background-color: var(--status-progress);
}

.completed {
  background-color: var(--status-completed);
}
</style>
