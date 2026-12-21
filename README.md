# Production Order Dashboard

One page of SuDu AI's ERP/MES platform where a manufacturing manager signs in, lists production orders, creates them and moves them forward (`PENDING → IN_PROGRESS → COMPLETED`). A rule-based Priority from 0 to 100 ranks the orders, so the job to run next sits at the top. The SPA is Vue 3 with Pinia, the API is Express 5 on Node 24, and the data lives in SQLite.

Live demo: **https://pre-task-prototype.vercel.app** (the API runs on Render's free tier, so the first request after a quiet spell can take about 30 seconds; see [Deploy](#deploy)).

## Setup

Needs Node 24. `.nvmrc` pins 24.24.0 and every `engines` field asks for `24.x`. Use Node 24.18.0 or later: its bundled npm reads the `allowScripts` policy in the root `package.json`, which stops npm from trying to compile `better-sqlite3`, whose prebuilt binary is used instead.

```sh
git clone <repo-url>
npm install
npm run dev
```

Run the last two commands inside the cloned folder. There is no file to create and no seed step:

- `npm run dev` starts the API on http://localhost:3000 and the SPA on http://localhost:5173, which forwards `/api` to the API.
- The dev server reads `.env` if you create one, then `.env.example` for every variable still unset, so a fresh clone runs on the committed demo values.
- On start the API runs the migrations, inserts 50 seed orders when the `orders` table is empty, and creates or updates the Manager account.

**Manager credentials.** Sign in with the values of `MANAGER_USERNAME` and `MANAGER_PASSWORD`. Their local demo values are in [`.env.example`](.env.example). They are for local use only; a deployed instance gets its own values (see [Deploy](#deploy)).

Other commands, all run from the repo root:

| Command                                  | What it does                                                                                                |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `npm test`                               | Runs the Vitest suites of `shared`, `server` and `client`                                                   |
| `npm run lint`                           | ESLint, then `prettier --check .`                                                                           |
| `npm run typecheck`                      | `tsc --noEmit` in `shared` and `server`, `vue-tsc` in `client`                                              |
| `npm run build`                          | Builds `shared`, `server` and `client`                                                                      |
| `npm run perf:seed` / `npm run perf:run` | Seeds 10,000 orders into a separate database, then measures the list endpoint ([Performance](#performance)) |

## Technical choices

| Topic                    | Choice                                                                                                                            | Reason                                                                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Repository               | One npm-workspaces repo: `shared`, `server`, `client`                                                                             | The client and the API import the same schemas, types and Priority function, so they cannot drift                                      |
| Module format            | ESM everywhere (`"type": "module"`)                                                                                               | Vite, Vitest, zod, Pinia and express-rate-limit are ESM-first; one format avoids dual-package problems                                 |
| How `shared` is consumed | Dev, tests and type-checks read its TypeScript source through path mapping; the production server reads `shared/dist`             | Source in dev gives instant feedback with no watch build; `dist` in production means Node runs plain JavaScript                        |
| Server TypeScript        | Dev: `tsx watch src/dev.ts`. Production: `tsc` build, then `node dist/index.js`                                                   | No TypeScript loader in production                                                                                                     |
| Node                     | `.nvmrc` 24.24.0, `engines.node` `24.x`                                                                                           | Node 24 is the LTS the PRD names, and better-sqlite3 13 ships prebuilt binaries for it                                                 |
| Exact versions           | Every dependency pinned without a range, `save-exact=true` in `.npmrc`, lockfile committed                                        | Reproducible installs                                                                                                                  |
| Router                   | None. `App.vue` shows the login view or the orders view from the session state                                                    | There is one page, and `vue-router` is not in the PRD package list                                                                     |
| Fonts                    | IBM Plex Sans and Mono, weights 400 and 500, self-hosted WOFF2 files with the OFL licence                                         | No package and no third-party request                                                                                                  |
| Icons                    | None. Every control has a text label                                                                                              | Nothing needs an icon, and no icon package is in the PRD list                                                                          |
| Login rate limit         | `express-rate-limit`: 10 failed attempts per IP per 15 minutes, then `429 RATE_LIMITED`                                           | Slows password guessing without locking the one account                                                                                |
| Proxy trust              | `TRUST_PROXY_HOPS`, default 0; `render.yaml` sets it for Render's proxy                                                           | The limiter counts the client's IP behind Render, and trusts no forwarded header locally                                               |
| Local env                | `npm run dev` loads `.env`, then `.env.example`; production reads only the real environment                                       | Clone to running in 3 commands with no file to create, while production still refuses to start without its secrets                     |
| Priority                 | `priority(order, today)` in `shared` is the only TypeScript formula; a SQL mirror in `OrderRepository` is used in `ORDER BY` only | Sorting and paging stay in the database, and a parity test keeps the two copies equal                                                  |
| Status change            | One guarded `UPDATE … WHERE id = ? AND status = ?`                                                                                | Checking and writing is one atomic step, so of two changes from the same status exactly one wins and the other gets `409 STALE_STATUS` |
| Migrations               | Numbered SQL files in `server/migrations/`, applied in order and recorded in `schema_migrations`                                  | Plain SQL with no tool; outside `src/`, so the `tsc` build needs no copy step                                                          |
| Layout switch            | `matchMedia('(min-width: 640px)')` renders the table or the cards, never both                                                     | One set of ids and focus targets, and tests can pick a layout by stubbing `matchMedia`                                                 |
| Create form              | Native `<dialog>` opened with `showModal()`                                                                                       | The browser makes the rest of the page inert and handles Escape                                                                        |

## Architecture

```mermaid
graph TD
    M[Manager browser] --> SPA
    subgraph Vercel
      SPA[Vue 3 SPA<br/>views → Pinia stores → api client]
    end
    SPA -- "HTTPS JSON, Authorization: Bearer JWT" --> API
    subgraph Render web service
      API[Express 5 app] --> MW[helmet → cors → route-level parsers]
      MW --> H[GET /api/health]
      MW --> RL[login rate limiter] --> AR[auth routes] --> AS[AuthService]
      MW --> RA[requireAuth] --> OR[order routes] --> OS[OrderService]
      AS --> UR[UserRepository]
      OS --> ORP[OrderRepository<br/>SQL + priority SQL mirror]
      UR --> DB[(SQLite via better-sqlite3)]
      ORP --> DB
      EH[error handler → FR-16 envelope]
    end
    SH[/"@sudu/shared: schemas, types, status rules, priority()"/] -. imported by .-> SPA
    SH -. imported by .-> OR
    SH -. imported by .-> OS
```

- **Routes** parse and validate input with the shared zod schemas, call one service method and send the result. They hold no SQL.
- **Services** hold the rules: status transitions, credentials and Priority. They take typed input and one request time from a `Clock`, so the date rule, the timestamps, the sort and the returned Priority of a request all use the same instant.
- **Repositories** in `server/src/db/` are the only server code with SQL. Replacing SQLite with Postgres, or `better-sqlite3` with Node's built-in `node:sqlite`, touches only `server/src/db/` and `server/migrations/`.
- **The API keeps no session.** Every request is authorised by its JWT alone, so any number of instances can serve traffic. The one exception is the in-memory login limiter, covered in step 6 of the scalability path.
- **Errors** of every kind leave the API in one envelope, `{ error: { code, message, details? } }`, with no stack trace, SQL or file path.
- **The SPA** sends every request through one api client, which adds the token, shows the waking notice after 3 seconds, gives up after 90 seconds and returns to the login view on any `401` outside sign-in. Stores update the list only after the API confirms a change.

## Scalability path

Version 1 already filters, sorts and pages in the database, fetches only the requested page, indexes `(status, due_date)` and `created_at`, keeps the API stateless and keeps SQL behind the repository layer. Beyond that, the path is:

1. Replace SQLite with Postgres behind the same repository interface.
2. Run several stateless API instances behind a load balancer.
3. Cache `GET` lists in Redis with a short TTL and clear the cache on writes.
4. Split out a separate Order Service that owns its own database and publishes `OrderCreated` and `OrderStatusChanged` events to Kafka or NATS, so the MES, inventory and notification services can consume them.
5. Use cursor pagination instead of offset pagination beyond about 100,000 rows.
6. Put an API gateway in front for auth and rate limiting. This also moves the login limiter out of process memory, where it would otherwise count separately on each instance.

## Assumptions

- **A1:** An Order ID is an auto-increment integer shown as `PO-000042`. A user-facing code was preferred over a UUID.
- **A2:** The due date must be today or later when an order is created. Existing orders can become overdue.
- **A3:** There is one manager role and no sign-up. The credentials are seeded from environment variables.
- **A4:** Status is the only field that can be edited after creation. Orders are never deleted.
- **A5:** Quantity has an upper limit of 1,000,000 as a sanity check. The brief only requires it to be positive.
- **A6:** The priority weights (60% urgency, 40% volume) and the 30-day window are judgement calls. They are kept in one function so they are easy to tune.
- **A7:** Dates are calendar dates with no time and use the server's timezone, UTC.
- **A8:** The brief gives no data format, so the ISO formats are used: dates as `YYYY-MM-DD`, timestamps as ISO 8601 in UTC.

## Test strategy

- **Most tests target domain rules and API contracts**, where bugs are costly: the Priority formula and its worked examples, the date and status rules, the shared schemas and their messages, and every API status code from `201` to `500`.
- **The database runs in memory.** Server tests drive the real Express app with Supertest against an in-memory SQLite database built by the same migrations as production, so they are fast and need no mocked database or repository.
- **A parity test** checks that the SQL priority expression and the shared `priority()` function give the same score over about 380,000 combinations of quantity and due date.
- **Client tests** mount components with Vue Test Utils in jsdom with a stubbed Pinia store: the order list renders its rows and its empty state, the create form blocks submission when the quantity is invalid, and axe-core finds no critical violation in the login view, both list layouts and the open form.
- **End-to-end UI tests are out of scope** for the time box. Playwright smoke tests are the next step.

Tests sit next to the code they cover as `*.test.ts`. `npm test` runs every workspace and fails if any test fails; GitHub Actions runs lint, type-check and tests on every push.

## Performance

The requirement is a p95 under 100 ms for `GET /api/orders` with 10,000 orders. autocannon reports p90 and p97.5 but no p95, so p97.5 is the bound: a run passes when p97.5 is under 100 ms.

**How it was measured**

- **Date:** 2026-12-18
- **Machine:** Windows 11 Home Single Language (Windows_NT 10.0.26300, x64), Intel Core i5-10300H CPU @ 2.50GHz, 8 logical cores
- **Node:** v24.19.0
- **Data:** `npm run perf:seed`, 10,000 orders in `server/data/perf.db`, a database used only for this check
- **Load:** `npm run perf:run`, autocannon in the same process as the API on 127.0.0.1, 10 connections, 5 s warm-up (not measured), then 20 s measured, `GET /api/orders` with default parameters (Priority descending, page 1, limit 20) and a valid token

**Results** (three consecutive runs, copied from the command output)

| Run | p50     | p90     | p97.5    | p99      | Requests/s          | Verdict                                    |
| --- | ------- | ------- | -------- | -------- | ------------------- | ------------------------------------------ |
| 1   | 52.0 ms | 94.0 ms | 122.0 ms | 138.0 ms | 168.0 (3,360 total) | Fail, exit code 1                          |
| 2   | 48.0 ms | 64.0 ms | 82.0 ms  | 92.0 ms  | not recorded        | Under the bound; verdict line not recorded |
| 3   | 51.0 ms | 75.0 ms | 89.0 ms  | 106.0 ms | 180.5 (3,610 total) | Pass                                       |

Run 2's output was cut short by the command that captured it, so its requests per second and its verdict line were lost; its latency lines are as printed.

**Reading.** The bound is not met reliably on this machine: one run in three failed, and p97.5 ranged from 82 to 122 ms. No code was changed or profiled for these runs. The first place to look is the default sort: SQLite cannot index the computed Priority expression, so each request computes it for every matching row and sorts all of them before taking 20. That cause is inferred from the query design, not measured.

## Packages

Every package in the four `package.json` files, with its reason. All versions are pinned exactly.

**Root (`package.json`), development only**

- `typescript`: the compiler for strict TypeScript in every workspace. Pinned to 6.0.3, because typescript-eslint 8.76.0 supports only versions below 6.1.0.
- `eslint`: lints all workspaces.
- `@eslint/js`: ESLint's recommended JavaScript rules.
- `typescript-eslint`: ESLint parser and strict rules for TypeScript, including `no-explicit-any` as an error.
- `eslint-plugin-vue`: ESLint rules for `.vue` files, including `vue/no-v-html` as an error.
- `vue-eslint-parser`: lets ESLint parse `.vue` files; a required peer of eslint-plugin-vue.
- `eslint-config-prettier`: turns off ESLint rules that conflict with Prettier.
- `prettier`: formats the code and fails lint when a file is not formatted.

**`shared`**

- `zod` (runtime): the schemas both the SPA and the API validate with, and the source of the shared TypeScript types.
- `vitest` (development): runs the unit tests of the Priority function, dates, status rules and schemas.

**`server`, runtime**

- `@sudu/shared`: this repo's shared workspace, linked by npm; gives the API the same schemas and `priority()` as the SPA.
- `express`: the HTTP framework; version 5 forwards rejected promises to the error handler.
- `better-sqlite3`: synchronous SQLite driver with prebuilt binaries for Node 24 and math functions built in, which the priority SQL needs.
- `jsonwebtoken`: signs and verifies the HS256 tokens.
- `helmet`: sets security headers on every response.
- `cors`: allows cross-origin requests only from the configured frontend origin.
- `express-rate-limit`: limits failed sign-in attempts per client IP.

**`server`, development only**

- `vitest`: runs the server tests.
- `supertest`: sends HTTP requests to the Express app in tests without opening a port.
- `tsx`: runs the TypeScript server in dev with file watching, and runs the perf scripts.
- `autocannon`: the load generator for the performance check.
- `@types/node`: Node 24 API types.
- `@types/express`: Express 5 types.
- `@types/better-sqlite3`: better-sqlite3 types.
- `@types/jsonwebtoken`: jsonwebtoken types.
- `@types/cors`: cors types.
- `@types/supertest`: supertest types.
- `@types/autocannon`: autocannon types; autocannon 9 ships none.

**`client`, runtime**

- `@sudu/shared`: the same shared workspace, so the create form validates with the API's own schema and messages.
- `vue`: the UI framework, Vue 3 with the Composition API and `<script setup>`.
- `pinia`: client state (session, orders, toasts, connection).
- `@vue/devtools-api`: a required peer of Pinia 4 that must be installed with it; listed so its version is pinned.

**`client`, development only**

- `vite`: dev server with the `/api` proxy, and the production build.
- `@vitejs/plugin-vue`: lets Vite compile Vue single-file components.
- `vue-tsc`: type-checks `.vue` files, which plain `tsc` cannot read.
- `vitest`: runs the client tests.
- `@vue/test-utils`: mounts Vue components in tests.
- `jsdom`: the browser DOM the component tests run in.
- `axe-core`: the accessibility scan that must find no critical violation.

## Deploy

The SPA goes to Vercel and the API to a free Render web service. The build itself deploys nothing; the repo holds `vercel.json` and `render.yaml`. Production values go into the Render and Vercel dashboards and never into the repo.

**Where each variable is set**

| Variable           | Set in                                      | Value                                                                             |
| ------------------ | ------------------------------------------- | --------------------------------------------------------------------------------- |
| `JWT_SECRET`       | Render dashboard (`sync: false`)            | A long random string, at least 32 characters; the server will not start with less |
| `MANAGER_USERNAME` | Render dashboard (`sync: false`)            | The Manager's username                                                            |
| `MANAGER_PASSWORD` | Render dashboard (`sync: false`)            | The Manager's password, not the local demo one                                    |
| `CORS_ORIGIN`      | Render dashboard (`sync: false`)            | The Vercel origin, such as `https://<project>.vercel.app`                         |
| `NODE_VERSION`     | `render.yaml`                               | `24.24.0`                                                                         |
| `DATABASE_PATH`    | `render.yaml`                               | `data/orders.db`, on Render's ephemeral disk                                      |
| `TRUST_PROXY_HOPS` | `render.yaml`                               | `1`, to be confirmed after the first deploy (see below)                           |
| `PORT`             | Set by Render                               | Render's own port                                                                 |
| `VITE_API_URL`     | Vercel project, build environment variables | The Render URL, such as `https://<service>.onrender.com`                          |

**Steps**

1. In Render, create a Blueprint from this repository. Render reads `render.yaml`: a free Node web service named `sudu-orders-api`, built with `npm ci && npm run build -w shared && npm run build -w server`, started with `npm run start -w server`, with `/api/health` as its health check.
2. Enter the four `sync: false` values when Render asks for them. `CORS_ORIGIN` needs the Vercel origin, which does not exist yet: enter any `https://` origin for now and correct it in step 5.
3. Deploy, then open `https://<service>.onrender.com/api/health`. It answers `{"ok":true}`.
4. In Vercel, import the same repository with the repo root as the root directory. `vercel.json` sets the install command (`npm ci`), the build (`npm run build -w client`), the output folder (`client/dist`) and the SPA rewrite. Before the first build, set `VITE_API_URL` to the Render URL in the project's environment variables. Vite writes the value into the bundle at build time, so changing it later needs a new Vercel deploy, and it must never hold a secret.
5. Set `CORS_ORIGIN` on Render to the Vercel origin and redeploy the API.
6. Open the Vercel URL, sign in with the Render values of `MANAGER_USERNAME` and `MANAGER_PASSWORD`, and replace `[LIVE URL]` in this README with the address.

**Free-tier warnings**

- The free Render instance spins down after 15 minutes without traffic.
- The next request waits while the instance starts again. The SPA shows "Waking the server, the first request can take about 30 seconds" after 3 seconds and waits up to 90 seconds, because Render documents a spin-up of about one minute.
- The live-demo data resets on every redeploy, restart or spin-down, because the free disk is not kept. The server then runs the migrations again and reseeds the 50 demo orders. Production would use Postgres (step 1 of the scalability path).

**Open after the first deploy**

- **Proxy hop count.** Render documents no hop count, so `TRUST_PROXY_HOPS` starts at 1. If the Render logs show express-rate-limit's `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR` warning, or every visitor shares one sign-in limit, the value is wrong and needs adjusting. Locally it stays 0, so a spoofed `X-Forwarded-For` header changes nothing.
- **Token storage.** The token is kept in memory and in `sessionStorage`, as FR-15 requires. Any script on the page can read `sessionStorage`, so the SPA loads only its own bundle and self-hosted fonts and never renders HTML from data. A production follow-up is a cookie-based session (an `HttpOnly` cookie), which removes this exposure but differs from FR-15.

## Stakeholder summary

Every day, production managers spend time on routine bookkeeping: writing down new orders, chasing status updates, and deciding which job to run next. This dashboard does that bookkeeping for them. Orders are entered once, their status is visible to everyone at once, and the system ranks the work automatically by how close each deadline is and how big each order is, so the most urgent jobs are always at the top. The time managers used to spend tracking and sorting goes back into running the floor, which is a direct step toward SuDu AI's goal of automating 80% of routine operations. Because it is built as a separate module with a standard API, the same order data can later feed scheduling, inventory and AI forecasting.

**Submission details**

- Candidate: **LUQMAN HAKIM BIN MD SHANI**
- Contact: **013-9328761**
- Live demo: **https://pre-task-prototype.vercel.app**
