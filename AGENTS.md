# AGENTS.md

This file provides guidance to AI coding assistants working on this project.

## Project Overview

**TTS (Time Table Selector)** — a platform where students experiment with class schedule combinations. Developed by [NIAEFEUP](https://ni.fe.up.pt) (FEUP student organization).

- **Production**: https://tts.niaefeup.pt
- **Monorepo**: Bun workspace with `apps/backend`, `apps/frontend` and `packages/sigarra`

## Tech Stack

| Layer              | Stack                                                    |
| ------------------ | -------------------------------------------------------- |
| Runtime            | Bun >= 1.4                                               |
| Backend            | Bun + Elysia + Prisma 8 (contract-first) + PostgreSQL 16 |
| Frontend           | React 19 + Vite 5 + Tailwind CSS v4 + React Router v6    |
| Data fetching      | SWR + Eden Treaty (type-safe API client)                 |
| Real-time          | Socket.IO                                                |
| UI primitives      | Radix UI, Headless UI                                    |
| Validation         | Zod + varlock (env vars)                                 |
| Formatting/Linting | Oxfmt + Oxlint (NOT Prettier/ESLint)                     |
| SIGARRA SDK        | OpenAPI 3.1 spec + Fern-generated TypeScript client      |

## Commands

### Root

```bash
bun install              # Install all workspace dependencies
bun run lint             # Lint both apps
bun run lint:fix         # Lint + auto-fix
bun run format           # Format both apps
bun run format:check     # Check formatting only
bun run env:check        # Verify generated env.d.ts files match .env.schema
```

### Backend (`apps/backend`)

```bash
bun run dev              # Dev server (http://localhost:3000)
bun run test             # Run tests
bun run typecheck        # contract:emit + tsc
bun run contract:emit    # Regenerate contract.json + contract.d.ts
bun run db:init          # Create tables on empty DB
bun run db:seed          # Seed catalog only (truncates all tables)
bun run db:seed:demo     # Seed catalog + demo data (truncates all tables)
bun run db:sync          # Emit contract, apply migrations, advance ref, verify
bun run catalog:ingest  # Upsert the scraper's v5 database.db into Postgres (non-destructive, production-safe)
bun run catalog:sync-years # Repair CourseUnit.courseUnitYear from the fixture (non-destructive)
bun run catalog:sync-classes --year 2026 # Fetch classes + weekly slots from Sigarra (prunes stale slots)
bun run db:verify        # Verify live DB matches contract
bun run db:studio        # Open Prisma Studio
bun run migrate          # Apply pending migrations
```

### Frontend (`apps/frontend`)

```bash
bun run dev              # Dev server (http://localhost:3100)
bun run build            # typecheck + production build
bun run typecheck        # Typecheck only
bun run test             # Run tests
bun run preview          # Preview production build
```

### SIGARRA SDK (`packages/sigarra`)

```bash
bun run typecheck        # Typecheck only
bun run generate         # Regenerate src/generated from openapi.json (needs Docker)
```

### Docker

```bash
docker compose up -d --wait   # Start PostgreSQL
docker compose down           # Stop (keeps data)
docker compose down -v        # Stop and wipe data
```

## Project Structure

```
apps/
├── backend/
│   ├── src/
│   │   ├── application/     # Use-cases (business logic)
│   │   ├── core/            # Auth, config, utils
│   │   ├── domain/          # Entities, ports, value objects (framework-free)
│   │   ├── infrastructure/  # Prisma, external adapters
│   │   └── interface/       # Routes, middleware, validators
│   ├── docs/                # endpoints.md, tech-stack.md, database.md
│   ├── contract.prisma      # Prisma 8 contract (single source of truth)
│   ├── tests/               # Bun test files
│   └── legacy/              # Old Django backend (DEPRECATED, do not modify)
└── frontend/
    └── src/
        ├── @types/          # TypeScript type definitions
        ├── api/             # API client, services, storage
        ├── components/      # React components (ui/, admin/, exchange/, planner/)
        ├── contexts/        # React Context providers
        ├── hooks/           # Custom React hooks
        ├── pages/           # Page components
        ├── styles/          # CSS (Tailwind + custom)
        ├── utils/           # Utility functions
        └── config/          # App config (local.json, prod.json)
packages/
└── sigarra/
    ├── openapi.json         # Hand-written OpenAPI spec of SIGARRA (single source of truth)
    ├── fern/                # Fern config and SDK-only spec overrides
    ├── scripts/             # Patches applied to the generated SDK
    └── src/generated/       # Fern-generated TypeScript SDK (committed, do not edit)
```

### Backend Architecture (Clean Architecture)

Layered, domain-driven pattern — **respect the layer boundaries**:

- **Interface layer**: Thin routes, middleware, validators — no business logic here
- **Application layer**: Use-cases — orchestrates domain objects
- **Domain layer**: Entities, ports, value objects — must stay framework-free
- **Infrastructure layer**: Prisma, external adapters — only layer that talks to DB/external services

Dependencies point inward. Domain must never import from Application, Interface, or Infrastructure.

## Code Conventions

### Linting & Formatting

- **Linter**: Oxlint (not ESLint)
- **Formatter**: Oxfmt (not Prettier)
- **Pre-commit hook**: Husky runs `oxfmt --check` and `oxlint` automatically

### TypeScript

- **Backend**: Strict mode, target ES2022
- **Frontend**: Strict mode disabled, target ES2015
- **Path alias**: `@/*` maps to `./src/*` in both apps

### Naming

- **Components**: PascalCase (`TimeTableSelector.tsx`)
- **Hooks**: camelCase with `use` prefix (`useSession.tsx`)
- **Contexts**: PascalCase with `Context` suffix (`SessionContext.tsx`)
- **API services**: camelCase with `Service` suffix (`authService.ts`)
- **Utility files**: camelCase (`dateUtils.ts`)

### Style

- Single quotes for strings
- Semicolons at end of statements
- Trailing commas in multi-line structures
- 2-space indentation
- Tailwind utility classes for styling; custom CSS only for complex components
- Use `cn()` utility for conditional class merging (never hand-merge Tailwind classes)

### Testing

**Runner**: `bun:test` only — never `node:test` or `node:assert`. Run with `bun run test` in `apps/backend`.

**Structure**:

- One top-level `describe` per file, named after the unit under test (e.g. `'courses routes'`), with `it` for each case — `it` and `test` are aliases in `bun:test`; use `it` for consistency.
- Use `expect` matchers (`toBe`, `toEqual`, `toMatch`), not `assert`.

**Backend route tests**:

- Group route tests by feature under `tests/interface/routes/` — `auth/`, `catalog/`, `users/`, …. The grouping is tests-side for now: `src/interface/routes/` still keeps catalog routes flat (`courses.routes.ts`, `faculties.routes.ts`), so don't expect a 1:1 mirror. Shared helpers live in `tests/interface/routes/support/` (not test files, so Bun does not run them).
- Drive the real app with `createApp().handle(request)` — no listener and no database. Fake repositories stand in for the database, so tests assert real HTTP behaviour: status codes, error bodies, and query validation.
- Reuse the shared helpers instead of re-declaring fixtures, config, or fakes:
  - `tests/interface/routes/support/http-test-utils.ts` — `request(app, path, { method, body, cookie, authenticated })`, the bound `createRequester(app)` → `get`/`post`/`put`/`patch`/`del`, and `UNAUTHORIZED_BODY`/`VALIDATION_ERROR_BODY`/`FORBIDDEN_BODY`. Requests in the shared harnesses go through here: it sends JSON bodies, skips `response.json()` for `204`/non-JSON, and exposes `location`.
  - `tests/interface/routes/support/catalog-test-utils.ts` — `COURSES`/`FACULTIES`, `createFakeCourseRepository`, `createFakeFacultyRepository`, `createCatalogApp()` → `{ app, get, post, put, patch, del }` (pass `{ user: ADMIN }` for admin routes), `registerCatalogAuthGuard`, `registerAdminGuard`.
  - `tests/interface/routes/support/auth-test-utils.ts` — `TEST_USER`/`ADMIN`, `TEST_SESSION_TOKEN`, `createTestAuthConfig`, `createFakeIdentityProvider`/`createFakeUsers`/`createFakeSessions`/`createFakeDevAuthenticator`, `getCookie`.
- Do not hand-roll `new Request(...)` or copy fixtures/config/user/session fakes into a route test. When a new catalog route group lands (`course-units`, `occurrences`), add its fixtures and fake repository to `support/catalog-test-utils.ts` and default it in `createCatalogApp()`; add new auth fakes to `support/auth-test-utils.ts`.
- Call `registerCatalogAuthGuard` inside the file's `describe`; for an admin-only route also call `registerAdminGuard` (it asserts the `403`) and prove the allowed path with `createCatalogApp({ user: ADMIN })`.

**Backend repository tests**:

- Query and mutation semantics live in `tests/integration/` against real PostgreSQL: run `bun run test:db` (needs `bun run db:seed:demo`); the default `bun run test` skips them, and CI's `db-tests` job runs them.
- Cover filters, joins, ordering, pagination, transactions/locks, rollback and cascades there — not only through route fakes.
- A fake in `tests/interface/routes/support/` must not be the only owner of a repository rule. If the fake implements filtering, sorting, dedupe, joins or a state transition, the real rule needs DB coverage or the fake must stop implementing it.
- Route tests assert HTTP behaviour and that the route forwards the right input; they do not re-prove the fake's query semantics.
- Reuse the shared DB fixtures in `tests/integration/support/db-test-utils.ts` instead of hand-rolling setup.

```ts
import { describe, expect, it } from 'bun:test'

import { COURSES, createCatalogApp, registerCatalogAuthGuard } from '../support/catalog-test-utils'

const { app, get } = createCatalogApp()

describe('courses routes', () => {
  registerCatalogAuthGuard(app, ['/v1/courses', '/v1/courses/22841'])

  it('lists every course with the faculties that offer it', async () => {
    const { status, contentType, body } = await get('/v1/courses')

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toEqual(COURSES)
  })
})
```

**Regression tests**: a bug fix that doesn't reproduce the bug first is only half a fix. Add a test that fails on the pre-fix commit and passes after, so the bug cannot come back.

- Name it `regression #<issue>` — a nested `describe` when the whole case is the regression, or an `it('regression #<issue>: …')` title when one case in a suite is. Link the issue in a comment and keep the top-level `describe` named after the unit under test.
- Keep it in the test's normal layer folder (`tests/domain`, `tests/application`, `tests/interface`, `tests/infrastructure`). `tests/regression/` is only for cross-cutting tests that boot the whole app, e.g. `tests/regression/frontend-integration.test.ts`.
- Run the subset with `bun run test:regression`; `bun run test` still runs everything and is what CI runs. A run printing `0 pass` means the tag is missing or misspelled, and the command now exits non-zero in that case.

### CI

Pull request CI (`.github/workflows/codeanalysis.yaml`) classifies changed files first, then runs independent jobs in parallel:

- `changes` — docs-only PRs skip the code jobs; drafts skip heavy jobs until ready for review.
- `static` — `bun run env:check` (env.d.ts drift), backend/frontend/sigarra typechecks, the frontend test suite, `bun run lint` (includes the backend layer-boundary and `process.env` rules), and `bun run format:check`.
- `unit` — backend test suite plus the `test:regression` zero-match guard.
- `db-tests` — Postgres 16, replays committed migrations from an empty DB with `db:verify --strict`, seeds demo data, and runs `tests/integration`.
- `prod-smoke` — builds the `backend-prod` Docker image and boots it against seeded Postgres with `NODE_ENV=production`, checking `/health`, auth protection, CORS, disabled dev login/OpenAPI docs, and non-root execution.
- `sigarra.yaml` — separate path-filtered check that the generated SIGARRA SDK is up to date.

The aggregate `ci-ok` job (displayed as the `Required` check) is the single required status in branch protection: it passes when jobs are skipped (docs-only or frontend-only PRs) and fails on any failure/cancellation. Deploy preview and CodeQL also skip draft/docs-only PRs where practical.

## State Management

React Context API with `CombinedProvider` pattern:

- **SessionContext**: Auth state
- **ThemeContext**: Dark/light mode
- **MajorContext**: Available majors
- **CourseContext**: Picked courses
- **ScheduleContext**: Current schedule data
- **PreviewContext**: Preview mode state
- **CollabSessionContext**: Collaborative session state
- **CoursePickerContext / ClassSelectorContext**: Selection state

**Persistence split**:

- **localStorage**: Per-device settings (theme, language, locked toggles)
- **Backend**: Cross-device planner state (picked courses, class choices)

## Environment Setup

```bash
# 1. Clone and install
bun install

# 2. Start PostgreSQL
docker compose up -d --wait

# 3. Create env files
cp apps/backend/.env.schema apps/backend/.env
cp apps/frontend/.env.schema apps/frontend/.env

# 4. Set ADMIN_UP in backend .env to your NMEC

# 5. Initialize database
cd apps/backend
bun run contract:emit
bun run db:init
bun run db:seed:demo
cd ../..

# 6. Run
cd apps/backend && bun run dev   # Terminal 1
cd apps/frontend && bun run dev   # Terminal 2
```

## Critical Gotchas

### DO NOT

- **Do NOT modify `apps/backend/legacy/`** — deprecated Django code kept for reference only
- **Do NOT use Prettier or ESLint** — project uses Oxfmt and Oxlint
- **Do NOT follow Prisma 6/7 docs** — this project uses Prisma 8 (contract-first), a full rewrite. Read `apps/backend/docs/schema-migration.md` and load the `prisma-8` skill for guidance
- **Do NOT edit `packages/sigarra/src/generated/` by hand** — it is generated by Fern. Change `openapi.json` (or `scripts/patch-generated.ts`), then run `bun run generate` in `packages/sigarra` and commit the result. CI fails if the committed SDK is out of date
- **Do NOT edit `contract.json` or `contract.d.ts` directly** — they are git-ignored and generated. Edit `contract.prisma` then run `bun run contract:emit`
- **Do NOT run `db:seed` or `db:seed:demo` casually** — they truncate ALL tables
- **Do NOT add business logic to the interface layer** — keep routes thin, logic belongs in application layer
- **Do NOT use `node:test` or `node:assert`** — all backend tests run on `bun:test`
- **Do NOT duplicate fixtures or fake repositories in route tests** — extend `tests/interface/routes/support/catalog-test-utils.ts` or `support/auth-test-utils.ts` instead
- **Do NOT use `import.meta.env` for env vars in frontend** — use `ENV` from `varlock/env` for typed, validated access
- **Do NOT read `process.env` in backend `src/`** — use `ENV` from `varlock/env` too. `.env.schema` plus the generated `apps/backend/src/env.d.ts` are the single source of truth, and `oxlint` rejects `process.env` there. `apps/backend/prisma.config.ts` is the only exception: it must load without `varlock run` so `bun run contract:emit` keeps working
- **Do NOT edit `apps/backend/src/env.d.ts` or `apps/frontend/src/env.d.ts`** — generated by `varlock codegen` from `.env.schema`; edit the schema then run `bun run env:check` to regenerate and verify the types
- **Do NOT run `bun test` directly in the backend** — the test script runs under `varlock run` because app modules read the typed `ENV` at import time; `bun run test` is the supported entry point
- **Do NOT modify `apps/backend/docs/endpoints.md` unless adding/changing routes** — it is the single source of truth for API documentation

### Authentication

- **Dev login** is enabled by default in dev mode, forced off in production
- **Production auth** uses Sigarra OIDC (university SSO) — requires OIDC_CLIENT_ID and OIDC_CLIENT_SECRET
- **User roles** (USER/ADMIN/SUPERUSER) are assigned by seeding the database, never by logging in
- Set `ADMIN_UP` in backend `.env` to grant yourself admin access during development

### Frontend Notes

- **varlock** validates env vars at startup — invalid values will crash the app
- **Sentry** uses a tunnel through `/feedback` endpoint to avoid ad blockers — do not change this
- **Eden Treaty** generates the API client from Elysia routes — if you add backend endpoints, regenerate the frontend types

## Additional Documentation

- **API endpoints**: `apps/backend/docs/endpoints.md`
- **Tech stack**: `apps/backend/docs/tech-stack.md`
- **Database**: `apps/backend/docs/database.md`
- **Schema migrations**: `apps/backend/docs/schema-migration.md`
- **Contributing guide**: `.github/CONTRIBUTING.md`
