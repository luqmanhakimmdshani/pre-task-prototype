// Vite and Vitest config for the SPA (design §3.2, §10.2, §12.1).
import vue from '@vitejs/plugin-vue';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: [
      {
        // Dev, build and tests read the shared TypeScript source, not shared/dist (design §3.2).
        // Anchored, so only the bare package name is replaced. fileURLToPath gives a real file
        // path on Windows too, where the URL pathname would start with /D:/.
        find: /^@sudu\/shared$/,
        replacement: fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
      },
    ],
  },
  // .env files live at the repo root. The path is relative to the project root, client/, where
  // every npm -w client script runs. Vite exposes only VITE_ variables to the bundle (22.2).
  envDir: '..',
  server: {
    // In dev the SPA calls /api on its own origin and Vite forwards it, so no CORS is needed.
    proxy: { '/api': 'http://localhost:3000' },
  },
  test: { environment: 'jsdom' },
});
