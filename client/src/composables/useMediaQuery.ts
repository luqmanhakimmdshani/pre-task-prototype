// Whether a CSS media query matches, kept up to date while the calling component lives (design
// 10.4, requirement 18.1). The order list uses it for `(min-width: 640px)`: the table at that width
// and up, the stacked cards below it.
import { getCurrentScope, onScopeDispose, readonly, ref } from 'vue';
import type { Ref } from 'vue';

/** True while `query` matches. The listener is removed when the calling scope ends. */
export function useMediaQuery(query: string): Readonly<Ref<boolean>> {
  const list = window.matchMedia(query);
  const matches = ref(list.matches);

  function onChange(event: MediaQueryListEvent): void {
    matches.value = event.matches;
  }

  list.addEventListener('change', onChange);
  if (getCurrentScope()) {
    onScopeDispose(() => list.removeEventListener('change', onChange));
  }
  return readonly(matches);
}
