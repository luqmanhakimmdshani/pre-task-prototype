<script setup lang="ts">
// The login view (design 10.4, requirements 1.1, 1.2, 1.9, 2.4, 17.3, 17.4, 17.12). It only calls
// session.signIn(); App.vue shows the orders view once the store holds a token, so a success
// needs nothing here. Empty fields are caught before any request (1.2). A failed sign-in keeps
// the username, clears the password and says why (1.9).
import { nextTick, ref, useId, useTemplateRef } from 'vue';
import { ApiError } from '../api/client.js';
import { useSessionStore } from '../stores/session.js';

// 1.9: shown when the API did not answer, timed out or answered with a body it cannot read.
const NOT_REACHED = 'The server could not be reached, try again';

const session = useSessionStore();

const id = useId();
const usernameId = `${id}-username`;
const passwordId = `${id}-password`;
const usernameErrorId = `${id}-username-error`;
const passwordErrorId = `${id}-password-error`;

const username = ref('');
const password = ref('');
const usernameError = ref<string | null>(null);
const passwordError = ref<string | null>(null);
// Why the last sign-in failed, or null.
const failure = ref<string | null>(null);
const pending = ref(false);

const usernameInput = useTemplateRef<HTMLInputElement>('usernameInput');
const passwordInput = useTemplateRef<HTMLInputElement>('passwordInput');

// A message clears as soon as its field is filled in; an empty field is only flagged on submit.
function recheckUsername(): void {
  if (usernameError.value !== null && username.value.trim() !== '') usernameError.value = null;
}

function recheckPassword(): void {
  if (passwordError.value !== null && password.value !== '') passwordError.value = null;
}

async function submit(): Promise<void> {
  // One request at a time: the button stays focusable while pending, so submits are ignored here.
  if (pending.value) return;
  failure.value = null;

  const name = username.value.trim();
  usernameError.value = name === '' ? 'Enter your username' : null;
  passwordError.value = password.value === '' ? 'Enter your password' : null;
  if (usernameError.value !== null || passwordError.value !== null) {
    await nextTick();
    (usernameError.value !== null ? usernameInput : passwordInput).value?.focus();
    return;
  }

  pending.value = true;
  try {
    await session.signIn(name, password.value);
  } catch (error) {
    password.value = '';
    failure.value =
      error instanceof ApiError && error.kind === 'http' ? error.message : NOT_REACHED;
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <main class="page">
    <div class="card">
      <h1 class="title">Production Order Dashboard</h1>
      <p v-if="session.notice !== null" class="notice">{{ session.notice }}</p>

      <form class="form" @submit.prevent="submit">
        <div class="field">
          <label :for="usernameId" class="label">Username</label>
          <input
            :id="usernameId"
            ref="usernameInput"
            v-model="username"
            class="input"
            type="text"
            name="username"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            :aria-invalid="usernameError !== null ? 'true' : undefined"
            :aria-describedby="usernameError !== null ? usernameErrorId : undefined"
            @input="recheckUsername"
          />
          <p v-if="usernameError !== null" :id="usernameErrorId" class="error">
            {{ usernameError }}
          </p>
        </div>

        <div class="field">
          <label :for="passwordId" class="label">Password</label>
          <input
            :id="passwordId"
            ref="passwordInput"
            v-model="password"
            class="input"
            type="password"
            name="password"
            autocomplete="current-password"
            :aria-invalid="passwordError !== null ? 'true' : undefined"
            :aria-describedby="passwordError !== null ? passwordErrorId : undefined"
            @input="recheckPassword"
          />
          <p v-if="passwordError !== null" :id="passwordErrorId" class="error">
            {{ passwordError }}
          </p>
        </div>

        <!-- Inserted fresh after each failed request, so a screen reader announces it. -->
        <p v-if="failure !== null" role="alert" class="error">{{ failure }}</p>

        <button type="submit" class="submit" :aria-disabled="pending ? 'true' : undefined">
          Sign in
        </button>
      </form>
    </div>
  </main>
</template>

<style scoped>
/* The card centred on the page background, 16 px from the edges under 640 px so it fits at
   360 px wide (18.3). It fills the height #app leaves below the waking notice (base.css). */
.page {
  display: grid;
  flex: 1;
  place-items: center;
  padding: var(--space-6);
}

.card {
  width: 100%;
  max-width: 360px;
  padding: var(--space-8);
  border: 1px solid var(--line);
  border-radius: var(--radius-dialog);
  background-color: var(--surface-card);
  box-shadow: var(--shadow-1);
}

.title {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-20);
  line-height: var(--line-height-20);
}

/* Secondary text on the raised surface (7.1:1), the same colours as the waking notice. */
.notice {
  margin: var(--space-4) 0 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-control);
  background-color: var(--surface-raised);
  color: var(--text-secondary);
}

.form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  margin-top: var(--space-6);
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.label {
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
}

/* 40 px tall like the dialog's inputs; the grey border holds 3.4:1 on white (17.10). */
.input {
  height: 40px;
  padding: 0 var(--space-3);
  border: 1px solid var(--line-control);
  border-radius: var(--radius-control);
  background-color: var(--surface-card);
  color: var(--text-primary);
}

.input:hover {
  border-color: var(--text-secondary);
}

.input[aria-invalid='true'] {
  border-color: var(--negative-ink);
}

/* Field errors and the sign-in failure share one style. The text carries the meaning; the colour
   only repeats it. */
.error {
  margin: 0;
  color: var(--negative-ink);
  font-size: var(--font-size-13);
  line-height: var(--line-height-13);
}

/* The primary action: amber fill with dark text (8.8:1). The transparent border shows as a real
   one in forced-colours mode. 8 px of extra space sets it apart from the fields. */
.submit {
  height: 36px;
  margin-top: var(--space-2);
  padding: 0 var(--space-4);
  border: 1px solid transparent;
  border-radius: var(--radius-control);
  background-color: var(--accent);
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.submit:hover {
  background-color: var(--accent-hover);
}

/* While the request is pending the button keeps its focus and label; only the cursor says it is
   busy, and hover gives no feedback. */
.submit[aria-disabled='true'] {
  cursor: progress;
}

.submit[aria-disabled='true']:hover {
  background-color: var(--accent);
}

@media (width < 640px) {
  .page {
    padding: var(--space-4);
  }
}
</style>
