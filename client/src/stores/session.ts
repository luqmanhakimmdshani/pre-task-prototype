// The Manager's session in the SPA: the token and the notice shown on the login view (design
// §10.3, requirements 1.7, 1.8, 2.4, 2.5). The token lives in memory and in sessionStorage, so a
// reload in the same tab stays signed in (FR-15). sessionStorage is readable by any script on the
// page; the control is that the SPA runs no third-party script and renders no HTML from data
// (design §10.6). The token is never logged and never put in a URL or an error message.
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { login } from '../api/client.js';
import { useOrdersStore } from './orders.js';

// The one sessionStorage key the SPA writes.
const TOKEN_KEY = 'pod.token';
// 2.4: shown on the login view after a 401 ended the session.
const SESSION_ENDED = 'Your session has ended, sign in again';

export const useSessionStore = defineStore('session', () => {
  /** The signed-in token, or null when signed out. Read from sessionStorage at start (1.8). */
  const token = ref<string | null>(sessionStorage.getItem(TOKEN_KEY) || null);
  /** A message for the login view, or null. */
  const notice = ref<string | null>(null);

  /**
   * Signs in and keeps the token in memory and in sessionStorage (1.7). A failure is thrown
   * unchanged, so the login view can show the API's message (1.9); nothing is stored then.
   */
  async function signIn(username: string, password: string): Promise<void> {
    const answer = await login({ username, password });
    token.value = answer.token;
    sessionStorage.setItem(TOKEN_KEY, answer.token);
    notice.value = null;
  }

  /** Removes the token from memory and sessionStorage and clears the orders (2.5). */
  function signOut(): void {
    token.value = null;
    sessionStorage.removeItem(TOKEN_KEY);
    notice.value = null;
    useOrdersStore().reset();
  }

  /** Ends the session after a 401 and says so on the login view (2.4). */
  function expire(): void {
    signOut();
    notice.value = SESSION_ENDED;
  }

  return { token, notice, signIn, signOut, expire };
});
