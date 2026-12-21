# PRD — Production Order Dashboard (SuDu AI Full Stack Pre-Task)

## 1. Document Control

| Field | Value |
|---|---|
| Title | Production Order Dashboard — Product Requirement Document |
| Author | LUQMAN HAKIM BIN MD SHANI |
| Date | 2026-12-18 |
| Version | 1.0 |
| Status | Draft, ready to build |
| Source | `Full Stack Developer Pre-Task 🚀.txt` (SuDu AI) |
| Deadline | 5 days from receiving the brief; about 4–6 hours of build time |

## 2. Executive Summary

This is a Production Order Dashboard for SuDu AI's ERP/MES platform. On one page, manufacturing managers can list, create and move production orders through their lifecycle. Each order gets a rule-based **priority score**, so the most urgent work rises to the top without anyone sorting it by hand. The build is a Vue 3 + Pinia SPA and an Express REST API backed by SQLite, with JWT auth and a live deployment. It is also the candidate's evidence of senior-level architecture, testing and stakeholder communication.

## 3. Problem Statement & Background

Managers on the shop floor track production orders in spreadsheets or paper travellers. Status drifts out of date, nobody can see which orders are at risk of missing their due date, and choosing what to run next is a manual judgement call repeated every shift. Because of this, orders ship late, capacity is spent on the wrong orders, and the status meetings exist mainly to find out what state things are in.

SuDu AI aims to automate 80% of routine operations. Order tracking and prioritisation are high-frequency, low-judgement tasks, which makes them a good first module to automate.

## 4. Goals & Non-Goals

### Goals
- **G1:** Meet every mandatory requirement in the brief: list, create, update status, validation, error handling, a SQLite database, Pinia, and at least 2 backend unit tests.
- **G2:** Make the scalability design concrete. The API paginates and indexes from day one, and the README shows how to move to Postgres and a separate order service.
- **G3:** Ship all three bonus features: JWT auth, an AI priority score, and a live deployment.
- **G4:** The README lets a reviewer go from clone to a running app in 3 commands or fewer and includes the stakeholder paragraph.
- **G5:** The UI is fully usable by keyboard and has no critical axe-core violations.

### Non-Goals (v1)
- Multiple users, roles or permissions (one seeded manager account only).
- Deleting orders, or editing fields other than status.
- Bills of materials, work centres, scheduling or inventory.
- A real ML model. The priority score is deterministic and rule-based, as the brief allows ("mock").
- Real-time push (WebSockets). The list refreshes after each change and on demand.
- Internationalisation.

## 5. Target Users & Personas

| Persona | Needs |
|---|---|
| **Manufacturing Manager** (primary) | See every order at a glance, add new orders quickly, move orders forward, and know what to run next. |
| **SuDu AI Reviewer** (evaluator) | Run the app locally in minutes, read clean and justified code, check the tests, and assess the architecture thinking. |

## 6. User Stories

| # | Story | Priority |
|---|---|---|
| US-1 | As a manager, I want to see all production orders with ID, product, quantity, status and due date, so that I know the current state of production. | Must |
| US-2 | As a manager, I want to create an order with product, quantity and due date, so that new work enters the system immediately. | Must |
| US-3 | As a manager, I want to advance an order's status with one click, so that the dashboard reflects the floor. | Must |
| US-4 | As a manager, I want clear error messages when I enter invalid data, so that I can fix it without guessing. | Must |
| US-5 | As a manager, I want orders ranked by a priority score, so that I know what to run next. | Should (bonus) |
| US-6 | As a manager, I want to filter by status and page through large lists, so that thousands of orders stay usable. | Should |
| US-7 | As a manager, I want to log in, so that only authorised staff can change orders. | Should (bonus) |
| US-8 | As a reviewer, I want a live URL, so that I can evaluate without installing anything. | Should (bonus) |

## 7. Functional Requirements

### Order list
- **FR-1:** The dashboard shows a table with these columns: Order ID, Product Name, Quantity, Status (badge), Due Date, and Priority (0–100).
- **FR-2:** The list is server-paginated (default 20 per page, max 100) and can be filtered by status and sorted by `dueDate`, `priority` or `createdAt`, ascending or descending. The default sort is priority descending.
- **FR-3:** Overdue orders that aren't Completed are visually flagged, using text and not colour alone.
- **FR-4:** The list has empty, loading and error states.

### Create order
- **FR-5:** The create form has these fields: Product Name (text, 1–120 characters, trimmed), Quantity (whole number, 1–1,000,000), and Due Date (native `<input type="date">`, today or later).
- **FR-6:** The form validates on the client before submitting. The server validates again with the same shared schema and is the authority.
- **FR-7:** A new order starts as `PENDING` and appears in the list without a page reload. Pinia updates the list after the server confirms the order.

### Update status
- **FR-8:** Each row has an action button labelled with the next status ("Start" → In Progress, "Complete" → Completed). Completed orders show no button.
- **FR-9:** Status changes only move forward: `PENDING → IN_PROGRESS → COMPLETED`. The server rejects any other move with `409 Conflict`.
- **FR-10:** `PATCH` takes the expected current status in the request body (`{ status, expectedStatus }`). If two managers act on the same order at once, the second request gets `409` instead of silently overwriting the first.

### Priority score (AI bonus)
- **FR-11:** `priority = round(100 × (0.6 × urgency + 0.4 × volume))`, where
  - `urgency = 1` if the order is overdue, otherwise `clamp(1 − daysUntilDue / 30, 0, 1)`
  - `volume = clamp(log10(quantity) / 4, 0, 1)`, which reaches its maximum at 10,000 units
  - Completed orders score `0`.
- **FR-12:** The score is computed when orders are read, not stored, because it changes every day. A single pure function holds the formula and is unit-tested. Hovering or focusing the cell shows a tooltip that explains the score.

### Authentication (bonus)
- **FR-13:** `POST /api/auth/login` takes `{ username, password }` and returns a JWT (HS256, valid for 8 hours). One manager user is seeded, and its credentials come from environment variables and are listed in the README.
- **FR-14:** Every `/api/orders*` route requires `Authorization: Bearer <token>`. A missing or invalid token gets `401`.
- **FR-15:** The SPA shows a login view, keeps the token in memory and `sessionStorage`, and returns to the login view when it gets a `401`.

### API errors
- **FR-16:** Every error uses the same shape, `{ error: { code, message, details? } }`, with these status codes: `400` validation error, `401` not signed in, `404` order not found, `409` invalid transition or stale status, `500` unexpected error (logged on the server, not shown to the user).

## 8. Technical Architecture & Tech Stack

### Stack
| Layer | Choice | Status | Rationale |
|---|---|---|---|
| Language | TypeScript (strict) on both client and server | Proposed and accepted ("pick the best") | One set of shared types and validation schemas stops the client and server drifting apart. |
| Frontend | Vue 3 (Composition API, `<script setup>`), Vite | Mandated | Vue 3 is preferred in the brief. Vite is the standard Vue tooling. |
| State | Pinia | Mandated (Vuex or Pinia) | The official Vue 3 store. It is typed and simpler than Vuex. |
| Styling | Plain CSS with custom properties, no UI library | Proposed | There is no dependency to justify, and the accessibility work stays explicit. |
| Backend | Node 24 LTS + Express 5 | Mandated | Express is recommended in the brief. Express 5 passes errors from async handlers to the error middleware without wrapper code. |
| Validation | Zod, in the shared package | Proposed | One schema serves client forms, server validation and the TypeScript types. |
| Database | SQLite through `better-sqlite3` | Confirmed | Recommended by the brief and needs no setup. It is synchronous and fast, and it ships prebuilt binaries for Windows, macOS and Linux. |
| Auth | `jsonwebtoken`; password hashed with Node's built-in `crypto.scrypt` | Confirmed (bonus) | Uses the standard library for hashing so bcrypt isn't needed. |
| Testing | Vitest + Supertest (server); Vitest + Vue Test Utils (client) | Proposed | One test runner for both packages, with native TypeScript and ESM support. |
| Hosting | Frontend on Vercel, API on Render free tier | Confirmed (bonus) | Both are named in the brief. |

### Repository layout (npm workspaces)
```
/shared   zod schemas, types, priority() function
/server   Express app: routes → service → repository → SQLite
/client   Vue 3 SPA: views, components, Pinia store, api client
```

### System architecture
```mermaid
graph TD
    U[Manager browser] --> SPA[Vue 3 SPA on Vercel<br/>Pinia store + api client]
    SPA -- HTTPS JSON + JWT --> API[Express API on Render]
    subgraph API process
      API --> MW[Middleware: CORS, helmet, auth, zod validate, error handler]
      MW --> R[Routes /api/auth, /api/orders]
      R --> S[OrderService<br/>transitions + priority]
      S --> Repo[OrderRepository]
    end
    Repo --> DB[(SQLite file)]
    SH[/shared: schemas, types, priority/] -.imported by.-> SPA
    SH -.imported by.-> S
```

The server is split into **routes → service → repository** layers. The repository is the only code that knows SQL, so moving to Postgres means swapping that one module (see §10).

### Status update flow
```mermaid
sequenceDiagram
    participant M as Manager
    participant C as Pinia store
    participant A as API
    participant D as SQLite
    M->>C: click "Start"
    C->>A: PATCH /api/orders/42 {status: IN_PROGRESS, expectedStatus: PENDING}
    A->>A: verify JWT, validate body, check transition
    A->>D: UPDATE ... WHERE id=42 AND status='PENDING'
    alt 1 row changed
        D-->>A: ok
        A-->>C: 200 updated order (+priority)
        C-->>M: row updates
    else 0 rows changed
        A-->>C: 409 stale or invalid
        C-->>M: error toast, refetch row
    end
```

## 9. Data Model / API Design

### Schema
```mermaid
erDiagram
    USERS {
        integer id PK
        text username UK
        text password_hash
    }
    ORDERS {
        integer id PK
        text product_name
        integer quantity
        text status
        text due_date
        text created_at
        text updated_at
    }
```

```sql
CREATE TABLE orders (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  product_name TEXT    NOT NULL CHECK (length(product_name) BETWEEN 1 AND 120),
  quantity     INTEGER NOT NULL CHECK (quantity > 0),
  status       TEXT    NOT NULL DEFAULT 'PENDING'
               CHECK (status IN ('PENDING','IN_PROGRESS','COMPLETED')),
  due_date     TEXT    NOT NULL,            -- ISO date YYYY-MM-DD
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_orders_status_due ON orders(status, due_date);
CREATE INDEX idx_orders_created    ON orders(created_at);
```

The database's CHECK constraints are a second layer behind Zod. Seed data is 50 realistic orders spread across all statuses, including some overdue ones. The server runs migrations and seeds the database on boot when it is empty.

### API
| Method | Path | Body / Query | Success | Errors |
|---|---|---|---|---|
| POST | `/api/auth/login` | `{username, password}` | `200 {token}` | 400, 401 |
| GET | `/api/orders` | `?status=&sort=priority\|dueDate\|createdAt&order=asc\|desc&page=1&limit=20` | `200 {data: Order[], page, limit, total}` | 400, 401 |
| POST | `/api/orders` | `{productName, quantity, dueDate}` | `201 Order` + `Location` header | 400, 401 |
| PATCH | `/api/orders/:id` | `{status, expectedStatus}` | `200 Order` | 400, 401, 404, 409 |
| GET | `/api/health` | — | `200 {ok:true}` | — |

`Order = { id, productName, quantity, status, dueDate, createdAt, updatedAt, priority }`

When sorting by priority, the score is computed in SQL with a `CASE`/`julianday` expression that matches the shared function, so pagination stays correct on the server. A test checks that the SQL and TypeScript versions return the same results.

## 10. Non-Functional Requirements

| Area | Requirement |
|---|---|
| Performance | `GET /api/orders` p95 under 100 ms with 10,000 seeded orders on a laptop. Checked with a seed script and a quick autocannon run, with results recorded in the README. |
| Scalability (v1) | Server-side pagination and filtering, indexed queries, a stateless API (JWT, no sessions), and the repository layer isolates the database. |
| Scalability (documented path) | (1) Replace SQLite with Postgres by swapping the repository implementation. (2) Run several API instances behind a load balancer, which works because the API is stateless. (3) Cache `GET` lists in Redis with a short TTL and clear the cache on writes. (4) Split out an **Order Service** that owns its own database, and publish `OrderCreated`/`OrderStatusChanged` events to a broker (Kafka or NATS) so the MES, inventory and notification services can consume them. (5) Use cursor pagination instead of offset beyond about 100,000 rows. (6) Add an API gateway in front for auth and rate limiting. |
| Security | Run `helmet`; allow CORS only from the deployed frontend's origin; rate-limit login (`express-rate-limit`); only parameterised SQL; secrets in `.env` (with `.env.example` committed); never return stack traces to the client. |
| Accessibility | Semantic `<table>` with `<th scope>`; every input has a `<label>`; errors are linked with `aria-describedby`; toasts use `aria-live="polite"`; focus outlines are visible; the whole UI works by keyboard; status is shown in text as well as colour; colour contrast meets WCAG AA. |
| Responsive | Usable from 360 px wide upward. On narrow screens the table becomes stacked cards. |
| Code quality | ESLint + Prettier; TypeScript strict mode; no `any` in domain code. |
| Availability | Best effort only (free tier). The Render instance sleeps when idle, and the README warns about the slow first request. |

## 11. Integrations & Dependencies

| Dependency | Purpose |
|---|---|
| Vercel | Hosts the SPA. `VITE_API_URL` points it at Render. |
| Render (free web service) | Hosts the API. |
| GitHub (public repo) | Submission, plus CI through GitHub Actions: lint, type-check and test on every push. |
| npm packages | express, better-sqlite3, zod, jsonwebtoken, helmet, cors, express-rate-limit, vue, pinia, vite, vitest, supertest, @vue/test-utils. Each one is justified in the README. |

## 12. Milestones

| Phase | Scope | Estimate | Goal |
|---|---|---|---|
| M1 Foundation | Workspaces, shared schemas and `priority()`, database migrations and seed, CI | 0.75 h | G1, G2 |
| M2 API | Orders endpoints, error middleware, transition rules, backend tests | 1.5 h | G1 |
| M3 Frontend | Pinia store, table, form, status buttons, accessibility, responsive layout, one component test | 1.5 h | G1, G5 |
| M4 Bonus | JWT login, priority sort, deploy to Vercel and Render | 1 h | G3 |
| M5 Docs | README (setup, choices, architecture, scalability, assumptions, stakeholder paragraph), live URL | 0.75 h | G4 |
| **Total** | | **about 5.5 h** | |

### Test plan (minimum)
- **Server (Vitest + Supertest, against an in-memory SQLite database):**
  - creating a valid order returns `201` with status `PENDING`
  - quantity of `0` or less, a past due date, or a blank name returns `400`, and no row is written
  - `PENDING→COMPLETED` returns `409`
  - a stale `expectedStatus` returns `409`
  - an unknown id returns `404`
  - a request without a token returns `401`
  - `priority()` edge cases: overdue, Completed, quantity 1 and quantity 10,000
  - the SQL priority expression matches `priority()`
- **Client (Vue Test Utils):** the order list renders its rows and empty state from a stubbed store; the form blocks submission when quantity is invalid.
- **Strategy (in the README):** most tests target domain rules and API contracts, where bugs are costly. The database runs in memory, so tests are fast and need no mocks. Testing the UI end to end is out of scope for the time box; Playwright smoke tests would be the next step.

## 13. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Render's free disk is wiped on every redeploy or restart, so SQLite data is lost. | The server re-runs migrations and seeds on boot, and the README says data in the live demo resets. Production would use Postgres (§10). |
| Render's free instance sleeps, so the first request takes about 30 seconds. | The SPA shows a "waking server" state; the README warns about the delay. |
| `better-sqlite3` native build fails on some reviewer machines. | Pin a Node LTS version that has prebuilt binaries (`.nvmrc`, `engines`). Fallback: Node's built-in `node:sqlite`, which needs only a one-file change in the repository layer. |
| The SQL and TypeScript priority formulas drift apart. | A parity test covers it (§12). |
| Scope creep beyond the 6-hour time box. | The non-goals in §4 are firm. The bonus features come after the core requirements pass CI. |

## 14. Open Questions / Assumptions

**Confirmed with the candidate**
- Database: SQLite.
- Bonus scope: JWT auth, AI priority score, live deployment.
- Status flow: forward-only (`PENDING → IN_PROGRESS → COMPLETED`).
- Language and UI: TypeScript and plain CSS.

**Assumptions (correct me if any are wrong)**
- A1: Order ID is an auto-increment integer shown as `PO-000042`. A user-facing code was preferred over a UUID.
- A2: The due date must be today or later when an order is created. Existing orders can become overdue.
- A3: There is one manager role and no sign-up. The credentials are seeded from environment variables.
- A4: Status is the only field that can be edited after creation. Orders are never deleted.
- A5: Quantity has an upper limit of 1,000,000 as a sanity check. The brief only requires it to be positive.
- A6: The priority weights (60% urgency, 40% volume) and the 30-day window are judgement calls. They are documented and kept in one function so they are easy to tune.
- A7: Dates are calendar dates with no time and use the server's timezone, UTC.
- A8: The brief says "Order ID … Status … Due Date" but gives no data format. The ISO formats in §9 are assumed.

**Open questions**
- None block the build. The candidate's name and contact details for the README are still to be added.

## 15. Appendix

- **Glossary:** *ERP*: enterprise resource planning. *MES*: manufacturing execution system, which tracks work on the shop floor. *Production order*: an instruction to manufacture a quantity of a product by a due date.
- **Stakeholder paragraph (draft for the README):** Every day, production managers spend time on routine bookkeeping: writing down new orders, chasing status updates, and deciding which job to run next. This dashboard does that bookkeeping for them. Orders are entered once, their status is visible to everyone at once, and the system ranks the work automatically by how close each deadline is and how big each order is, so the most urgent jobs are always at the top. The time managers used to spend tracking and sorting goes back into running the floor, which is a direct step toward SuDu AI's goal of automating 80% of routine operations. Because it is built as a separate module with a standard API, the same order data can later feed scheduling, inventory and AI forecasting.
- **Source:** SuDu AI, *Full Stack Developer Pre-Task 🚀*. Submit at the assessment link or https://hr.sudu.ai/pretask-submission.
