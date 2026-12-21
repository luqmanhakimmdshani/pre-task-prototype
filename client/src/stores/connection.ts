// The waking signal (design 10.3, requirement 7.2). The api client owns the 3-second timer of
// each request: it calls slowStart when a request has waited 3 seconds and slowEnd when that
// request ends. WakingNotice shows its text while waking is true. This store has no timers.
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

export const useConnectionStore = defineStore('connection', () => {
  /** Requests that have waited more than 3 seconds and have not ended yet. */
  const slowCount = ref(0);
  /** True while at least one request is slow. */
  const waking = computed(() => slowCount.value > 0);

  /** One more request has waited 3 seconds. */
  function slowStart(): void {
    slowCount.value += 1;
  }

  /** A slow request has ended. An extra call never takes the count below 0. */
  function slowEnd(): void {
    if (slowCount.value > 0) slowCount.value -= 1;
  }

  return { slowCount, waking, slowStart, slowEnd };
});
