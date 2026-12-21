<script setup lang="ts">
// The create order form (design 10.4 and 10.6, requirements 8.1-8.8, 9.5, 9.7, 9.8, 17.3, 17.4).
// It checks the fields with the shared schema before sending anything (8.9), and the store sends
// the order. The dialog around it owns opening and closing, so the form only emits created and
// cancel.
import { createOrderSchema, todayUtc, toFieldErrors } from '@sudu/shared';
import type { FieldError, Order } from '@sudu/shared';
import { nextTick, reactive, ref, useId, useTemplateRef } from 'vue';
import { useOrdersStore } from '../stores/orders.js';

const emit = defineEmits<{ created: [order: Order]; cancel: [] }>();

const orders = useOrdersStore();

// The fields in DOM order, which is also the order focus looks for the first invalid one in.
const FIELDS = ['productName', 'quantity', 'dueDate'] as const;
type Field = (typeof FIELDS)[number];

const id = useId();
const inputId = (field: Field) => `${id}-${field}`;
const errorId = (field: Field) => `${id}-${field}-error`;

const values = reactive<Record<Field, string>>({ productName: '', quantity: '', dueDate: '' });
const errors = reactive<Record<Field, string | null>>({
  productName: null,
  quantity: null,
  dueDate: null,
});
// Why the last request failed when no field is to blame (9.8), or null.
const failure = ref<string | null>(null);
const pending = ref(false);

const minDate = todayUtc(new Date());

const inputs = {
  productName: useTemplateRef<HTMLInputElement>('productName'),
  quantity: useTemplateRef<HTMLInputElement>('quantity'),
  dueDate: useTemplateRef<HTMLInputElement>('dueDate'),
};

// A digits-only quantity becomes a number. Anything else stays a string, which the schema rejects
// with the quantity message (8.4, 9.4).
function check() {
  const quantity = /^[0-9]+$/.test(values.quantity) ? Number(values.quantity) : values.quantity;
  return createOrderSchema(todayUtc(new Date())).safeParse({ ...values, quantity });
}

function messagesOf(fieldErrors: readonly FieldError[]): Partial<Record<Field, string>> {
  return Object.fromEntries(fieldErrors.map(({ field, message }) => [field, message]));
}

async function showErrors(fieldErrors: readonly FieldError[]): Promise<void> {
  const messages = messagesOf(fieldErrors);
  for (const field of FIELDS) errors[field] = messages[field] ?? null;
  await nextTick();
  const first = FIELDS.find((field) => errors[field] !== null);
  if (first) inputs[first].value?.focus();
}

// 8.8: only a field that shows a message is checked again as it is edited.
function recheck(field: Field): void {
  if (errors[field] === null) return;
  const result = check();
  errors[field] = result.success
    ? null
    : (messagesOf(toFieldErrors(result.error.issues))[field] ?? null);
}

async function submit(): Promise<void> {
  if (pending.value) return;
  failure.value = null;

  const result = check();
  if (!result.success) {
    await showErrors(toFieldErrors(result.error.issues));
    return;
  }

  pending.value = true;
  try {
    const outcome = await orders.create(result.data);
    if (outcome === undefined) return;
    if (outcome.ok) emit('created', outcome.order);
    else if ('fieldErrors' in outcome) await showErrors(outcome.fieldErrors);
    else failure.value = outcome.formError;
  } finally {
    pending.value = false;
  }
}

/** Moves focus to Product name, for the dialog to call when it opens (8.1). */
function focus(): void {
  inputs.productName.value?.focus();
}

defineExpose({ focus });
</script>

<template>
  <form class="form" novalidate @submit.prevent="submit">
    <div class="field">
      <label :for="inputId('productName')" class="label">Product name</label>
      <input
        :id="inputId('productName')"
        ref="productName"
        v-model="values.productName"
        class="input"
        type="text"
        name="productName"
        autocomplete="off"
        :aria-invalid="errors.productName !== null ? 'true' : undefined"
        :aria-describedby="errors.productName !== null ? errorId('productName') : undefined"
        @input="recheck('productName')"
      />
      <p v-if="errors.productName !== null" :id="errorId('productName')" class="error">
        {{ errors.productName }}
      </p>
    </div>

    <div class="field">
      <label :for="inputId('quantity')" class="label">Quantity</label>
      <input
        :id="inputId('quantity')"
        ref="quantity"
        v-model="values.quantity"
        class="input mono"
        type="text"
        inputmode="numeric"
        name="quantity"
        autocomplete="off"
        :aria-invalid="errors.quantity !== null ? 'true' : undefined"
        :aria-describedby="errors.quantity !== null ? errorId('quantity') : undefined"
        @input="recheck('quantity')"
      />
      <p v-if="errors.quantity !== null" :id="errorId('quantity')" class="error">
        {{ errors.quantity }}
      </p>
    </div>

    <div class="field">
      <label :for="inputId('dueDate')" class="label">Due date</label>
      <input
        :id="inputId('dueDate')"
        ref="dueDate"
        v-model="values.dueDate"
        class="input mono"
        type="date"
        name="dueDate"
        :min="minDate"
        :aria-invalid="errors.dueDate !== null ? 'true' : undefined"
        :aria-describedby="errors.dueDate !== null ? errorId('dueDate') : undefined"
        @input="recheck('dueDate')"
      />
      <p v-if="errors.dueDate !== null" :id="errorId('dueDate')" class="error">
        {{ errors.dueDate }}
      </p>
    </div>

    <!-- Inserted fresh after each failed request, so a screen reader announces it. -->
    <p v-if="failure !== null" role="alert" class="error">{{ failure }}</p>

    <div class="actions">
      <button type="button" class="button secondary" @click="emit('cancel')">Cancel</button>
      <button type="submit" class="button primary" :aria-disabled="pending ? 'true' : undefined">
        Create order
      </button>
    </div>
  </form>
</template>

<style scoped>
/* Fields 16 px apart; the buttons sit 8 px further down, set apart as their own group. */
.form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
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

/* 40 px tall; the grey border holds 3.4:1 on white (17.10). */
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

/* The text carries the meaning; the colour only repeats it. */
.error {
  margin: 0;
  color: var(--negative-ink);
  font-size: var(--font-size-13);
  line-height: var(--line-height-13);
}

/* Cancel, then the primary Create order at the right edge, in Tab order. */
.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-3);
  margin-top: var(--space-2);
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

/* Amber fill with dark text (8.8:1). The transparent border shows as a real one in
   forced-colours mode. */
.primary {
  border-color: transparent;
  background-color: var(--accent);
}

.primary:hover {
  background-color: var(--accent-hover);
}

/* While the request is pending the button keeps its focus and label; only the cursor says it is
   busy, and hover gives no feedback. */
.primary[aria-disabled='true'] {
  cursor: progress;
}

.primary[aria-disabled='true']:hover {
  background-color: var(--accent);
}
</style>
