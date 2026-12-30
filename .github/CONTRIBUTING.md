# Contributing to TTS

Thank you for contributing to **[TTS — Time Table Selector](https://tts.niaefeup.pt)**, developed and maintained by [NIAEFEUP](https://ni.fe.up.pt).

---

## Table of Contents

- [Before You Start](#before-you-start)
- [Repository Structure](#repository-structure)
- [Workflow Overview](#workflow-overview)
- [Milestones & Issues](#milestones--issues)
- [Branching](#branching)
- [Commits](#commits)
- [PR Titles](#pr-titles)
- [Pull Request Workflow](#pull-request-workflow)
- [Code Standards](#code-standards)
- [Useful Commands](#useful-commands)
- [Getting Help](#getting-help)

---

## Before You Start

- Read the **[README](../README.md)** — it covers the full setup, the monorepo layout, authentication, and troubleshooting.
- Make sure your local environment runs before starting. You should be able to run both `apps/backend` and `apps/frontend` locally.
- **Never target `main` directly with a PR.** All work flows through milestone branches into `develop`.

---

## Repository Structure

This is a **Bun workspace monorepo** with two apps:

| Path            | Stack                   | Dev URL               |
| --------------- | ----------------------- | --------------------- |
| `apps/backend`  | Bun + Elysia + Prisma 8 | http://localhost:3000 |
| `apps/frontend` | React + Vite + Tailwind | http://localhost:3100 |

The legacy Django backend lives in `apps/backend/legacy/` and is no longer actively developed.

```
.
├── apps/
│   ├── backend/          # Bun + Elysia + Prisma 8 API
│   │   ├── src/
│   │   │   ├── application/   # Use-cases (business logic)
│   │   │   ├── core/          # Auth, config, utils
│   │   │   ├── domain/        # Entities, ports, value objects
│   │   │   ├── infrastructure/ # Database, external services
│   │   │   └── interface/     # Routes, middleware, validators
│   │   ├── docs/              # API docs (endpoints.md, tech-stack.md)
│   │   ├── legacy/            # Old Django backend (deprecated)
│   │   └── .env.schema        # Env vars with defaults (varlock)
│   └── frontend/         # React + Vite SPA
│       ├── src/
│       └── .env.schema        # Env vars with defaults (varlock)
├── docker-compose.yaml   # PostgreSQL for local dev
└── package.json          # Workspace root (lint, format, scripts)
```

---

## Workflow Overview

```
Find an issue → get assigned by PM → branch from milestone branch
     → implement → PR into milestone branch → review → merge
                                                          ↓
                              milestone branch → develop (when milestone is stable)
                                                          ↓
                                               develop → main (release)
```

1. **Find an issue** in the issue tracker. If your idea doesn't have one, open it first so it can be discussed and prioritised.
2. **Get assigned** — the **project manager assigns issues**. Do not self-assign. Comment on the issue or ask in the team channel to be assigned.
3. **Identify the milestone branch** for your issue (e.g. `feature/exchange`, `feature/collaborative-sessions`). This is the branch your PR will target.
4. **Branch** from that milestone branch using the naming convention below.
5. **Implement**, keeping commits small and descriptive.
6. **Open a PR** targeting the **milestone branch** — not `develop`, not `main`.
7. Fill the PR template: link the issue (`Closes #<number>`) and assign a reviewer. The milestone is assigned to the issue, not the PR.
8. **Address feedback**, then merge once approved.
9. Coordinators merge milestone branches into `develop` when the milestone is considered stable.

---

## Milestones & Issues

Every PR **must** be linked to an issue — use `Closes #<number>` (or `Fixes`/`Resolves`) in the PR description. GitHub will close the issue automatically on merge.

**Milestones belong to issues only.** Assign the linked issue to the relevant milestone in the sidebar — never assign a milestone to a PR.

### Active Milestones & Their Branches

| Milestone      | Branch to target |
| -------------- | ---------------- |
| Backend Remake | `beta`           |

> If your work doesn't fit any milestone, discuss with a coordinator before creating a new one. Those PRs may target `develop` directly.

### Issue Labels

> Labels are for issues by default. Do not label a PR unless the label is explicitly documented as PR-only (see [PR Labels](#pr-labels)).
>
> Most of these labels are specific to the current main milestone (Backend Remake)

| Label              | Meaning                      |
| ------------------ | ---------------------------- |
| `backend`          | Backend endpoint / feature   |
| `frontend`         | Frontend API migration       |
| `infra`            | Infrastructure / integration |
| `good first issue` | Good for newcomers           |
| `blocked`          | Waiting on another issue     |
| `T1`               | Read-only / simple CRUD      |
| `T2`               | Writes / mutations           |
| `T3`               | Complex domain / admin       |
| `week-1`           | Assign in first week         |
| `week-2`           | Assign in second week        |
| `week-3`           | Assign in third week         |
| `cutover`          | Final integration / cutover  |

### PR Labels

PRs must not carry labels, except for the labels below, which are explicitly **PR-only**:

| Label            | Meaning                             |
| ---------------- | ----------------------------------- |
| `DO NOT MERGE`   | The PR must not be merged yet       |
| `has-migrations` | The PR includes database migrations |

---

## Branching

Branch **from the milestone branch** (see table above). Use this naming convention:

```text
<your-name>/<issue-number>-<short-description>
```

> **Note:** Branch names must be lowercase. Avoid using `#` in branch names, as it causes syntax conflicts in shell environments (Bash / Zsh).

**Examples:**

```bash
# Frontend UI task
git checkout -b francisca/499-fix-navbar-overflow

# Backend endpoint task
git checkout -b pedro/512-add-sessions-endpoint

# Full-stack task
git checkout -b francisca/530-exchange-filter-fullstack
```

## Commits

We follow the [Conventional Commits](https://www.conventionalcommits.org/) standard:

```text
<type>(<scope>): <imperative description>
```

### Commit Types

| Type       | Use Case                                          |
| :--------- | :------------------------------------------------ |
| `feat`     | A new user-facing feature or backend endpoint     |
| `fix`      | A bug fix                                         |
| `refactor` | Code restructuring without changing behavior      |
| `style`    | Formatting, CSS changes with no logic alterations |
| `perf`     | A change that improves performance                |
| `chore`    | Tooling, package updates, configuration           |
| `build`    | Build system or external dependency changes       |
| `ci`       | CI configuration and workflow changes             |
| `docs`     | Documentation changes only                        |
| `test`     | Adding or updating tests                          |
| `revert`   | Reverts a previous commit                         |

The PR title check accepts exactly this list, so a type that is valid in a commit is valid in a title.

### Scopes

Use scopes to indicate which part of the monorepo is affected:

- `fe`: Changes isolated to the frontend app.
- `be`: Changes isolated to the backend service.
- `api` / `db`: API route changes, migrations, or database queries.
- `deps` / `ci`: Dependencies, Docker, or GitHub Actions.

> **Scope Disclaimer**: Scopes are optional. If a change affects the entire repository (such as root configuration, tooling) or does not cleanly belong to any specific domain (e.g., updating general documentation), omit the scope entirely (e.g., docs: update contributing guide).

**Examples:**

```text
feat(be): add session invitation route and validation
feat(fe): add invitation acceptance modal
fix(fe): adjust mobile timetable grid scrolling
chore(deps): bump vite to 5.4.0
fix(db): correct foreign key constraint on exchange requests
```

- Write in the **imperative, present tense** ("add" instead of "added" or "adds").
- Keep the subject line concise (under 72 characters).

---

## PR Titles

PR titles must use the **same Conventional Commits format as commits**. This is enforced, not cosmetic: an organization-level ruleset (`Enforce PR Name`) requires the `Validate PR Title` workflow to pass, and a non-conforming title fails the `check-title` check and blocks the merge.

The rule applies to **PRs targeting `beta`**, the default branch. PRs into `develop` are not gated, but keep the format anyway — the title becomes the squash commit message.

```text
<type>(<scope>): <subject>
```

| Part        | Required | Rules                                                          |
| ----------- | -------- | -------------------------------------------------------------- |
| `<type>`    | yes      | Lowercase, one of the [commit types](#commit-types) above      |
| `<scope>`   | no       | Free-form; use the [scopes](#scopes) above (`fe`, `be`, `db`…) |
| `<subject>` | yes      | Imperative, present tense, under 72 characters                 |

- The colon and the single space after it are mandatory: `feat(be): add …`, not `feat(be):add …`.
- **Breaking changes** use `!` before the colon, because a title is a single line: `feat(be)!: drop the v0 planner payload`.
- The subject is not case-checked, but we write it lowercase to match the history.

**Valid:**

```text
feat(fe): migrate student lookup to v1
fix(be): keep the schedule refresh inside the proxy timeout
docs: document the PR title convention
ci: run database tests on pull requests
```

**Rejected:**

```text
[FE] Feat: Migrate student lookup to v1   # [FE] prefix → no release type found
[BE] Test: Replace fake-driven tests      # [BE] prefix → no release type found
Feat: Migrate student lookup to v1        # Feat        → unknown release type
feat(be) add the students endpoint        # no ": "     → no release type found
```

> The area belongs in the scope, inside the parentheses — never as a `[FE]` / `[BE]` prefix. A prefix stops the title from parsing at all, which is why the failing run reports _no release type found_ rather than an unknown type. The full list of accepted types is printed in the failed run's log.

> Renaming a PR does not reliably re-trigger the check, so `check-title` can stay green while the title is invalid. If you rename a PR, re-run **Validate PR Title** from the Actions tab.

---

## Pull Request Workflow

### 1. Open as a Draft Early

Open your PR as a **Draft** as soon as your first commit is pushed.

- Draft PRs provide visibility into ongoing work without triggering review notifications.
- Link the issue in the description using `Closes #<number>` (or `Fixes #<number>`).

### 2. PR Review & Reviewers

- Code owners (`@franpts2` and `@PedroLunet`) are automatically assigned when your PR is marked ready.
- For full-stack PRs, ensure you describe both frontend and backend testing steps.

### 3. Making it Ready for Review

Before clicking **Ready for Review**:

- [ ] Ensure your branch is rebased / up-to-date with your target branch.
- [ ] Verify there are no merge conflicts.
- [ ] Run both frontend and backend lint/test checks locally.
- [ ] For UI changes, attach screenshots or recordings.
- [ ] For backend/API changes, provide sample request/response payloads or describe migration steps.

### PR Size Guidelines

| Size   | Lines changed | Expectation             |
| ------ | ------------- | ----------------------- |
| Small  | < 100         | Fast review, same day   |
| Medium | 100–400       | Review within 2 days    |
| Large  | > 400         | Break it up if possible |

---

## Code Standards

### Backend Architecture

The backend follows a **domain-driven layered** pattern:

```
interface/       ← HTTP routes, middleware, validators (thin)
application/     ← Use-cases — orchestrate business logic
domain/          ← Entities, ports (interfaces), value objects
infrastructure/  ← Database repositories, external service adapters
```

- **Routes** should be thin — delegate all logic to use-cases.
- **Use-cases** own business logic, calculations, and rules.
- **Domain** defines entities and ports (interfaces) — no framework dependencies.
- **Infrastructure** implements ports and contains framework-specific code.

### Backend / TypeScript

- Follow the project's `oxlint` and `oxfmt` configuration — run `bun run lint` and `bun run format` from the repo root.
- Use the Prisma client (`db` from `infrastructure/database/prisma.ts`) — avoid raw SQL unless strictly necessary.
- After editing `contract.prisma`, **always** run `bun run contract:emit` in `apps/backend`. The generated `contract.json` and `contract.d.ts` are git-ignored.
- After editing either app's `.env.schema`, run `bun run env:check` from the repo root to regenerate and verify the generated `env.d.ts` files. Do not edit `env.d.ts` by hand.
- New API endpoints must follow existing naming patterns in `src/interface/routes/`.
- Document new endpoints in `apps/backend/docs/endpoints.md`.

### Frontend / React

- Use functional components with hooks — no class components.
- Use the project's design system (shadcn/ui components in `components/ui/`).
- Read environment variables through varlock's typed `ENV` object (`import { ENV } from 'varlock/env'`), not `import.meta.env`.
- Only `VITE_`-prefixed variables are exposed to the browser.
- Use SWR for data fetching and socket.io-client for real-time features.

### Tests

- **Backend**: Add or update tests in `apps/backend/tests/`. Run with `bun run test`.
- **Frontend**: No test suite is configured yet.
- **Regression tests**: bugs should include a `regression #<issue>` test; `bun run test:regression` in `apps/backend` fails if no tests match the tag.
- Backend test layout, shared helpers, and conventions: see [tech-stack.md §10 Testing](../apps/backend/docs/tech-stack.md#10-testing-bun-test) and [AGENTS.md § Testing](../AGENTS.md#testing).
- Run the test suite before pushing. PR CI runs parallel `static`, `unit`, `db-tests`, and `prod-smoke` jobs gated by `ci-ok` (displayed as `Required`); docs-only PRs skip the code jobs.

### Do's and Don'ts

| Do                               | Don't                                         |
| -------------------------------- | --------------------------------------------- |
| Keep routes thin                 | Put business logic in routes                  |
| Use use-cases for business logic | Duplicate logic across routes                 |
| Write tests for logic changes    | Change schema without re-emitting contract    |
| Use varlock `ENV` for config     | Hard-code environment values                  |
| Follow existing patterns         | Introduce new abstractions without discussion |

---

## Useful Commands

```bash
# repo root
bun install              # install all workspace dependencies
bun run lint             # lint all apps (oxlint)
bun run lint:fix         # lint + auto-fix
bun run format           # format all apps (oxfmt)
bun run format:check     # check formatting
bun run env:check        # verify generated env.d.ts files match .env.schema

# backend (apps/backend)
bun run dev              # start dev server with hot reload
bun run start            # start production server
bun run test             # run tests
bun run test:regression  # run regression tests tagged regression #<issue>
bun run typecheck        # emit contract + typecheck
bun run contract:emit    # generate Prisma contract (required after schema changes)
bun run db:init          # create database tables (empty DB only)
bun run db:seed          # seed catalog only
bun run db:seed:demo     # seed catalog + demo data (makes ADMIN_UP an admin)
bun run db:studio        # open Prisma Studio
bun run migration:plan -- --name <slug>  # plan a migration
bun run migrate          # apply migrations
bun run db:sync          # emit contract + apply/verify pending local migrations

# frontend (apps/frontend)
bun run dev              # start Vite dev server
bun run build            # typecheck + build
bun run typecheck        # typecheck only
bun run preview          # preview production build

# docker (from the repo root)
docker compose up -d --wait   # start PostgreSQL
docker compose down           # stop (keeps data)
docker compose down -v        # stop and wipe data

# app images (from the repo root)
docker build --target backend-prod  -t tts-be .
docker build --target frontend-prod -t tts-fe .
```

---

## Getting Help

- Check the [README](../README.md) and [backend docs](../apps/backend/docs/) first.
- Ask in the team channel.
- Comment on the relevant issue.
