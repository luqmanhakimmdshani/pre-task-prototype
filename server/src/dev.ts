// Dev entry, run by `npm run dev` (design §6.1; requirements 16.8, 24.1). It fills the environment
// from the repo-root .env and .env.example, then boots the production entry, so a fresh clone runs
// with no file to create by hand.
import { fileURLToPath } from 'node:url';
import { loadDevEnv } from './dev-env.js';

// The repo root, two levels up from server/src/ or server/dist/.
const root = fileURLToPath(new URL('../../', import.meta.url));

loadDevEnv(root);

// A dynamic import, so index.ts and config.ts run after the env is filled. A static import would
// be hoisted and run before loadDevEnv.
await import('./index.js');
