<script setup lang="ts">
// The signed-in dashboard (design 10.4 to 10.6, requirements 2.5, 3.1, 5.1, 7.1, 7.5-7.7, 14.12,
// 17.12): the header with Sign out, the page title, the toolbar, the order list in its current
// state, the paging and the New order dialog. Everything it shows comes from the orders store.
import { STATUS_LABELS, todayUtc } from '@sudu/shared';
import { computed, onMounted, useTemplateRef } from 'vue';
import CreateOrderDialog from '../components/CreateOrderDialog.vue';
import OrderCards from '../components/OrderCards.vue';
import OrderTable from '../components/OrderTable.vue';
import OrdersToolbar from '../components/OrdersToolbar.vue';
import PaginationBar from '../components/PaginationBar.vue';
import { useMediaQuery } from '../composables/useMediaQuery.js';
import { useOrdersStore } from '../stores/orders.js';
import { useSessionStore } from '../stores/session.js';

const emit = defineEmits<{ newOrder: [] }>();

const orders = useOrdersStore();
const session = useSessionStore();
const title = useTemplateRef<HTMLHeadingElement>('title');
const createDialog = useTemplateRef<InstanceType<typeof CreateOrderDialog>>('createDialog');

// The view opens the dialog itself and still passes the event up, as before.
function onNewOrder(): void {
  void createDialog.value?.open();
  emit('newOrder');
}

// The table from 640 px wide, the stacked cards below it, never both (18.1, 18.2).
const isWide = useMediaQuery('(min-width: 640px)');

// The id the table is named by (17.1).
const TITLE_ID = 'orders-title';

// The client's UTC date, read again each time a page of orders arrives, so the overdue flags and
// explanations match the day the API ranked the orders on.
const today = computed(() => {
  void orders.orders;
  return todayUtc(new Date());
});

// What the list region shows. Rows already on screen stay while the next page loads (7.1).
const listState = computed(() => {
  if (orders.phase === 'error') return 'error';
  if (orders.orders.length > 0) return 'rows';
  if (orders.phase === 'ready') return 'empty';
  return 'loading';
});
const busy = computed(() => orders.phase === 'loading');
const emptyText = computed(() =>
  orders.status === '' ? 'No orders yet' : `No orders with status ${STATUS_LABELS[orders.status]}`,
);
const errorText = computed(() =>
  orders.lastErrorStatus === 500
    ? 'Something went wrong on the server, try again'
    : 'Orders could not be loaded',
);

// Focus starts on the page title, so a screen reader announces where sign-in has led (17.12).
onMounted(() => {
  title.value?.focus();
  void orders.load();
});
</script>

<template>
  <div class="orders-view">
    <header class="app-header">
      <div class="shell header-row">
        <span class="wordmark">Production Order Dashboard</span>
        <button type="button" class="sign-out" @click="session.signOut()">Sign out</button>
      </div>
    </header>

    <main class="shell content">
      <h1 :id="TITLE_ID" ref="title" class="title" tabindex="-1">Production orders</h1>

      <OrdersToolbar class="toolbar" @new-order="onNewOrder" />

      <div class="list-region" :aria-busy="busy ? 'true' : undefined">
        <template v-if="listState === 'rows'">
          <OrderTable
            v-if="isWide"
            :orders="orders.orders"
            :labelled-by="TITLE_ID"
            :sort="orders.sort"
            :direction="orders.order"
            :today="today"
          />
          <OrderCards v-else :orders="orders.orders" :today="today" />
        </template>
        <div v-else class="message">
          <p v-if="listState === 'loading'" class="message-text">Loading orders</p>
          <h2 v-else-if="listState === 'empty'" class="message-title">{{ emptyText }}</h2>
          <template v-else>
            <h2 class="message-title">{{ errorText }}</h2>
            <button type="button" class="retry" @click="orders.load()">Try again</button>
          </template>
        </div>
      </div>

      <PaginationBar v-if="orders.total > 0" class="pagination" />
    </main>

    <CreateOrderDialog ref="createDialog" />
  </div>
</template>

<style scoped>
/* Full width, content capped at 1440 px, 24 px from the edges (16 px under 640 px). */
.shell {
  width: 100%;
  max-width: 1440px;
  margin: 0 auto;
  padding: 0 var(--space-6);
}

/* 56 px with a bottom hairline: the wordmark left, Sign out right. */
.app-header {
  border-bottom: 1px solid var(--line);
  background-color: var(--surface-card);
}

.header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 56px;
}

.wordmark {
  color: var(--text-primary);
  font-size: var(--font-size-16);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-16);
}

/* A quiet secondary button, 32 px like the other header-sized controls. */
.sign-out {
  height: 32px;
  padding: 0 var(--space-3);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background-color: var(--surface-card);
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.sign-out:hover {
  background-color: var(--surface-raised);
}

.content {
  padding-top: var(--space-8);
  padding-bottom: var(--space-8);
}

/* 28/32 at 500, 24 px above the toolbar. It takes focus from script only, so it shows no ring. */
.title {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-28);
  line-height: var(--line-height-28);
}

.title:focus {
  outline: none;
}

.toolbar {
  margin-top: var(--space-6);
}

.list-region {
  margin-top: var(--space-4);
}

/* Loading, empty and error read as plain text in the same card the table sits in. */
.message {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-4);
  padding: var(--space-8) var(--space-6);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background-color: var(--surface-card);
}

.message-text {
  margin: 0;
  color: var(--text-secondary);
}

.message-title {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-16);
  line-height: var(--line-height-16);
}

.retry {
  height: 36px;
  padding: 0 var(--space-4);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background-color: var(--surface-card);
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.retry:hover {
  background-color: var(--surface-raised);
}

.pagination {
  margin-top: var(--space-4);
}

@media (width < 640px) {
  .shell {
    padding: 0 var(--space-4);
  }

  .content {
    padding-top: var(--space-6);
    padding-bottom: var(--space-6);
  }
}
</style>
