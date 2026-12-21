<script setup lang="ts">
// The waking notice (design 10.4, requirement 7.2). The api client counts the requests that have
// waited more than 3 seconds; the text shows while that count is above 0. The live region is in
// the page from the start, so a screen reader is already watching it when the text appears and
// announces it politely. The notice sits in normal flow, never over the content.
import { useConnectionStore } from '../stores/connection.js';

const connection = useConnectionStore();
</script>

<template>
  <div aria-live="polite">
    <p v-if="connection.waking" class="notice">
      Waking the server, the first request can take about 30 seconds
    </p>
  </div>
</template>

<style scoped>
/* Secondary text on the raised surface (7.1:1); muted text would fail there (design 10.6).
   A full-width band above the page with a bottom hairline, so it has no corners. The text starts
   where the page content starts: 24 px in, or the 1440 px shell's edge on wider screens, and
   16 px in under 640 px. */
.notice {
  margin: 0;
  padding: var(--space-2) max(var(--space-6), calc((100% - 1440px) / 2 + var(--space-6)));
  border-bottom: 1px solid var(--line);
  background-color: var(--surface-raised);
  color: var(--text-secondary);
}

@media (width < 640px) {
  .notice {
    padding-inline: var(--space-4);
  }
}
</style>
