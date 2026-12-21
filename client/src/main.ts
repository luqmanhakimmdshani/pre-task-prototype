// The composition root (design §10.1). It creates the app and Pinia, then binds the api client's
// callbacks to the session and connection stores, so the api client imports no store. baseUrl is
// left out: the api client reads VITE_API_URL itself (22.2).
import './styles/tokens.css';
import './styles/base.css';
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { configureApi } from './api/client.js';
import { useConnectionStore } from './stores/connection.js';
import { useSessionStore } from './stores/session.js';

const app = createApp(App);
app.use(createPinia());

// The stores are created only after Pinia is installed.
const session = useSessionStore();
const connection = useConnectionStore();

configureApi({
  getToken: () => session.token,
  onUnauthorized: () => session.expire(),
  onSlowStart: () => connection.slowStart(),
  onSlowEnd: () => connection.slowEnd(),
});

app.mount('#app');
