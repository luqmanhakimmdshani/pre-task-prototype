<script setup lang="ts">
// The app shell (design 10.4, requirements 1.1, 1.8, 2.4, 7.2, 17.5). The login view shows while
// the session holds no token, else the orders view; a 401 clears the token, which brings the
// login view back. The waking notice and the toast region stay mounted across both, so their
// live regions exist before any text is added to them.
import ToastRegion from './components/ToastRegion.vue';
import WakingNotice from './components/WakingNotice.vue';
import { useSessionStore } from './stores/session.js';
import LoginView from './views/LoginView.vue';
import OrdersView from './views/OrdersView.vue';

const session = useSessionStore();
</script>

<template>
  <WakingNotice />
  <LoginView v-if="!session.token" />
  <OrdersView v-else />
  <ToastRegion />
</template>
