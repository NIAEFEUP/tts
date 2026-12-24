# TTS — Manual Test Pack

> Scope: the **backend remake** (Elysia `/v1`) plus the React frontend as it exists on
> `franpts2/869-update-revalidate-exchange` (HEAD `9591f73f`, 2026-12-12).
> Focus: **every path a student can take**, especially `/exchange` (Turmas / class exchange).

This pack is meant to be the single source of truth for a team doing manual testing. It is
**code-derived**, not invented from the UI: every control, route, state and API call below was
read from the source.

| File                    | What it is                                                               | Who uses it         |
| ----------------------- | ------------------------------------------------------------------------ | ------------------- |
| `README.md` (this file) | Strategy, setup, data matrix, execution protocol                         | Test lead           |
| `01-path-map.md`        | The complete navigation/state tree with node IDs and a control inventory | Test lead + testers |
| `02-cases.csv`          | 576 minimal interactions, one per row (open in Google Sheets/Excel)      | Testers             |
| `03-scenarios.md`       | Multi-user / multi-browser choreographies, API recipes, state setup      | Test lead           |
| `04-api-checklist.md`   | Backend endpoint + state-machine + error-code checklist                  | Backend testers     |

---

## 0. READ THIS FIRST — the exchange UI is not wired to the new backend

This is the most important finding of the audit and it changes the whole test plan.

The frontend still calls **legacy Django URLs**, while this backend only mounts `/v1`. Examples:

| Frontend call                            | File                                                          | New backend equivalent                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `GET /exchange/marketplace/`             | `hooks/useMarketplaceRequests.tsx`                            | `GET /v1/exchanges?type=MARKETPLACE`                                                                                 |
| `GET /student/exchange/sent/`            | same                                                          | `GET /v1/users/me/exchanges?role=sent`                                                                               |
| `GET /student/exchange/received/`        | same                                                          | `GET /v1/users/me/exchanges?role=received`                                                                           |
| `POST /exchange/marketplace/`            | `api/services/exchangeRequestService.ts`                      | `POST /v1/exchanges` (`type: MARKETPLACE`)                                                                           |
| `POST /exchange/direct/`                 | same                                                          | **no equivalent yet** — `POST /v1/exchanges` rejects `DIRECT` with `400 type-not-supported`                          |
| `POST /exchange/related/`                | same                                                          | **not implemented**                                                                                                  |
| `GET /course_unit/:id/exchange/metadata` | `hooks/useRequestCardCourseMetadata.tsx`                      | `GET /v1/occurrences/:id/exchange-metadata`                                                                          |
| `PUT /exchange/direct/:id`               | `exchangeRequestService.ts`                                   | `POST /v1/exchanges/:id/accept`                                                                                      |
| `PUT /exchange/marketplace/:id/cancel/`  | same                                                          | `DELETE /v1/exchanges/:id`                                                                                           |
| `PUT /exchange/urgent/`                  | `components/exchange/requests/view/cards/MineRequestCard.tsx` | `PUT /v1/exchanges/:id/message`                                                                                      |
| `POST /exchange/verify/:token`           | `exchangeRequestService.ts`                                   | **not implemented**                                                                                                  |
| `GET /exchange/direct/validate/:id`      | `hooks/useDirectExchangeValidation.tsx`                       | `POST /v1/exchanges/:id/revalidate`                                                                                  |
| `/student/:nmec/photo`                   | `api/services/studentInfo.ts`                                 | `GET /v1/students/:nmec/photo`                                                                                       |
| All admin exchange/enrollment URLs       | `api/services/adminService.ts`, hooks                         | Mostly **not implemented**; only `/v1/admin/courses`, `/v1/admin/occurrences`, `/v1/admin/enrollment-requests` exist |

Empirically verified on this branch with the backend running (`bun run dev` in `apps/backend`):

```
GET /health                              -> 200
GET /exchange/marketplace/?limit=10      -> 404   (route does not exist)
GET /v1/exchanges?type=MARKETPLACE       -> 401   (exists; anonymous rejected as expected)
```

### Consequences

- **Exchange list / create / accept / cancel / verify / request-card metadata all fail** against
  the new backend. The UI does not show an error: most helpers swallow 404s and render empty
  states. That is why "the page looks fine" is not evidence that it works.
- **Planner catalog, schedule, eligible occurrences, enrollment creation, admin scope** are
  migrated to `/v1` and _can_ be tested end-to-end today.
- Enrollment **listing/withdrawal** and admin exchange operations have no v1 UI at all.

### What the test lead must decide before execution

**Track A (recommended, new stack).**
Finish/migrate the exchange frontend to `/v1` first (or test a branch where it is migrated), then
execute `02-cases.csv` on the real stack. Until then, exercise the exchange API directly with
`03-scenarios.md` and `04-api-checklist.md`.

**Track B (UI parity, legacy stack).**
Run the legacy Django backend for the exchange UI, execute the UI cases to document current
behaviour, and re-run every `EX-*` case after migration. This validates the product, not the
remake, so it cannot be the only track.

> Do **not** accept an "all green" exchange sign-off produced on this branch against the new
> backend: the happy paths cannot succeed. Treat a green report as evidence that the tester was
> looking at empty states, not at working flows.

---

## 1. The recommended way to test "everything" without missing a path

Trying to click every combination of UI state explodes combinatorially. The reliable method is
four layers, each with a completeness rule:

### Layer 1 — Path tree (`01-path-map.md`)

A tree of **states** (`EX.CR.3.2`) and the **transitions** between them (click, hover, submit,
network response). Every screen, dialog, tab, menu, empty state and error state is a node.
Completeness rule: every route and every conditional render branch in the code is a node.

### Layer 2 — Atomic case catalog (`02-cases.csv`)

One row = one minimal interaction on one node (open a menu, check one box, submit, press
browser-back, throttle the network). Completeness rule:

> every interactive control (button, link, input, checkbox, switch, tab, menu item, drag handle,
> form) × every state it can be in (enabled/disabled/loading/empty/error) has at least one row.

The control inventory in `01-path-map.md` is the audit list for this. If a control is not in the
inventory, the map is incomplete.

### Layer 3 — Scenario scripts (`03-scenarios.md`)

Exchange is a **multi-user state machine**: creator, claimer, counterpart, admin, and time
(period opening/closing, revalidation) all matter. These cannot be tested one click at a time.
Each script names the actors, the exact seeded data, the order of actions, and the expected DB/UI
state after each step.

### Layer 4 — Dimensions matrix (`03-scenarios.md` §5)

Every case is executed across the dimensions that can change behaviour:

| Dimension     | Values                                                                                  |
| ------------- | --------------------------------------------------------------------------------------- |
| Session       | signed out, USER, ADMIN, SUPERUSER, expired, backend down                               |
| Data          | loading, empty, one item, many pages, stale, malformed, 4xx, 5xx, timeout               |
| Period        | open now, starts in future, ended, overlapping, none                                    |
| Request state | OPEN, MATCHED, PENDING cycle, ACCEPTED, CANCELLED, EXPIRED, INVALID item                |
| Viewport      | 360 px, 768 px, 1024 px, 1440 px, 200% zoom                                             |
| Env flag      | `VITE_APP_T_CLASS_CONFLICTS` on/off, `VITE_APP_FEDERATED_AUTH` on/off, prod/dev/staging |
| Browser       | Chromium, Firefox, Safari (desktop + iOS/Android)                                       |

### Layer 5 — Coverage tracking

Import `02-cases.csv` into a spreadsheet and add `status`, `tester`, `date`, `evidence`, `bug`.
Use pivot tables by `area`, `node`, `kind`, `priority`. Exit criteria are in §7.

Current catalog: **576 cases** — exchange 192 · planner 131 · API 90 · admin 64 · cross-cutting 43 ·
auth 23 · system 18 · static 15. Every row has 11 columns; IDs are unique.

> Why CSV: it opens directly in Sheets/Excel, imports into any QA tool, and diffs in git. Keep the
> committed file read-only; testers work on a copy.

---

## 2. Environment setup

### 2.1 Local stack

```bash
# from repo root
bun install
docker compose up -d --wait

cp apps/backend/.env.schema apps/backend/.env      # if missing
cp apps/frontend/.env.schema apps/frontend/.env    # if missing

# backend .env: set ADMIN_UP to your NMEC if you want your real account as admin
# frontend .env: default dev flags are fine (VITE_APP_FEDERATED_AUTH=false)

cd apps/backend
bun run contract:emit
bun run db:init          # only on an empty database
bun run db:seed:demo     # truncates everything; catalog + demo users/offers/requests
bun run dev              # http://localhost:3000

cd ../frontend
bun run dev              # http://localhost:3100
```

Useful checks:

```bash
curl -s localhost:3000/health                      # {"status":"ok"}
curl -s -o /dev/null -w '%{http_code}\n' localhost:3000/v1/auth/me   # 401 when signed out
```

Reset between test rounds:

```bash
cd apps/backend && bun run db:seed:demo
# or, to wipe all browser state too: DevTools > Application > Clear site data for :3100
```

### 2.2 Accounts and multi-user sessions

`db:seed:demo` creates these **users** (NMEC = login id):

| NMEC                                                         | Name           | Course | Role  |
| ------------------------------------------------------------ | -------------- | ------ | ----- |
| `202300999`                                                  | Alice Ferreira | L.EIC  | USER  |
| `202301999`                                                  | Bruno Matos    | L.EIC  | USER  |
| `202302999`                                                  | Carla Nunes    | L.EIC  | USER  |
| `202303999`                                                  | Diogo Alves    | L.EIC  | USER  |
| `202304999`                                                  | Eduarda Rocha  | L.EIC  | USER  |
| `202305999`                                                  | Filipe Sousa   | L.EIC  | USER  |
| `202306999`                                                  | Gabriela Lima  | M.EIC  | USER  |
| `202307999`                                                  | Henrique Pinto | M.EIC  | USER  |
| `202308999`                                                  | Inês Carvalho  | M.EIC  | USER  |
| `ADMIN_UP` (default `202600000`; this checkout: `202303640`) | Admin TTS      | —      | ADMIN |

The demo students are **opposites** on every seeded unit, which is ideal for exchanges:

| Pair                                        | Opposites on                                  |
| ------------------------------------------- | --------------------------------------------- |
| Alice `202300999` ↔ Bruno `202301999`       | ALGA, FP, FSC, MD (occurrences 586980–586983) |
| Alice ↔ Diogo `202303999`                   | same four                                     |
| Gabriela `202306999` ↔ Henrique `202307999` | AC, DS, PRI, SDLE (occurrences 586780–586783) |

All 77 seeded `ExchangePeriod` rows are open **now**; existing `ExchangeRequest` / cycle /
enrollment-request states are listed in §4.

**Logging in as a demo student.** These NMECs are fictional, so `POST /v1/auth/dev-login` (which
validates real Sigarra credentials) cannot log in as them. Mint a session directly. The DB stores
`sha256(token)`; the cookie is named `session`.

```bash
# pick a user
NMEC=202301999
TOKEN=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')
HASH=$(printf %s "$TOKEN" | shasum -a 256 | awk '{print $1}')
docker exec tts-postgres-1 psql -U tts -d tts -c \
  "insert into \"Session\" (\"tokenHash\",\"userId\",\"createdAt\",\"expiresAt\")
   values ('$HASH','$NMEC',now(),now()+interval '30 days');"
echo "session cookie value: $TOKEN"
```

Mint tokens **after** seeding: `db:seed:demo` truncates every table, including `Session`.

Then, in a **separate browser profile/container** for that actor, open DevTools → Application →
Cookies → `http://localhost:3100` → add cookie `session` = `$TOKEN` (HttpOnly, path `/`), reload.
Use one profile per actor; otherwise the cookie is overwritten and you cannot test multi-user
flows. Clean up with:

```bash
docker exec tts-postgres-1 psql -U tts -d tts -c 'delete from "Session";'
```

Alternatively log in normally with real Sigarra accounts (one browser profile each), or use
**Chrome profiles / Firefox containers** for concurrent actors.

### 2.3 What works on this branch (as of HEAD `9591f73f`)

| Area                                                                | UI -> backend                       | Status                                                  |
| ------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------- |
| Auth (dev + OIDC), session, logout                                  | `/v1/auth/*`                        | works                                                   |
| Planner catalog (`/courses`, occurrences, classes, hashes)          | `/v1/*`                             | works                                                   |
| Schedule + refresh                                                  | `/v1/users/me/schedule*`            | works                                                   |
| Eligible occurrences                                                | `/v1/users/me/eligible-occurrences` | works                                                   |
| Enrollment **create**                                               | `POST /v1/enrollment-requests`      | works                                                   |
| Enrollment **list/withdraw**, admin enrollment list/decide          | legacy URLs or missing UI           | **not wired**                                           |
| Exchange **everything** (list/create/accept/cancel/verify/metadata) | legacy URLs                         | **404 on new backend**                                  |
| Admin exchange operations / statistics / period **writes**          | legacy URLs                         | **404 / not mounted**; period **reads** are v1 and work |
| Collaboration sockets                                               | —                                   | backend has no Socket.IO server                         |

---

## 3. Test data baseline (what `db:seed:demo` gives you)

Catalog: 3 courses (L.EIC `22841`, M.EIC `22862`, MESW `10861`), 97 occurrences, 40 enrollments.

Exchange offers (`ExchangeRequest`):

| Type        | Status    | Count |
| ----------- | --------- | ----- |
| DIRECT      | MATCHED   | 2     |
| DIRECT      | CANCELLED | 1     |
| MARKETPLACE | OPEN      | 1     |
| MARKETPLACE | MATCHED   | 1     |
| MARKETPLACE | CANCELLED | 1     |
| URGENT      | MATCHED   | 2     |
| URGENT      | CANCELLED | 1     |

Cycles: 8 total — `ACCEPTED/TREATED` (DIRECT, MARKETPLACE), `PENDING/UNTREATED` (DIRECT),
`PENDING/TREATED` (URGENT), `PENDING/AWAITING_INFORMATION` (URGENT), `CANCELLED/REJECTED`
(MARKETPLACE, URGENT), `CANCELLED/UNTREATED` (DIRECT).
Items: 6 PENDING, 4 ACCEPTED, 6 CANCELLED.

Enrollment requests: 4 — `PENDING/UNTREATED`, `PENDING/AWAITING_INFORMATION`,
`ACCEPTED/TREATED`, `CANCELLED/REJECTED`.

All 77 exchange periods contain `now()`, so every seeded occurrence is eligible.

> The seeded exchange data uses the **new** model (UUID offers). The legacy exchange UI cannot
> read it. It is intended for API-level tests.

---

## 4. Preparing specific states

All commands assume the local Postgres container and database `tts`.

```bash
# Close every exchange period (UI: no eligible units, create/claim fail)
docker exec tts-postgres-1 psql -U tts -d tts -c \
  'update "ExchangePeriod" set "startsAt"=now()-interval '\''10 days'\'', "endsAt"=now()-interval '\''1 day'\'';'

# Re-open every period (restore)
docker exec tts-postgres-1 psql -U tts -d tts -c \
  'update "ExchangePeriod" set "startsAt"=now()-interval '\''1 day'\'', "endsAt"=now()+interval '\''30 days'\'';'

# Make one occurrence's periods future-only
docker exec tts-postgres-1 psql -U tts -d tts -c \
  'update "ExchangePeriod" set "startsAt"=now()+interval '\''1 day'\'', "endsAt"=now()+interval '\''10 days'\'' where "occurrenceId"=586982;'
```

Creating offers/claims/accepts by API: see `03-scenarios.md` §4 (curl recipes with cookies).

### Legacy-stack note

If you run Track B (legacy Django), configure its own database and seed equivalent users/classes.
Do not mix the two databases: the schemas are different and the legacy UI expects legacy rows.

---

## 5. Execution protocol

### 5.1 Case IDs

- `SYS-*` boot, routing, global chrome
- `AUTH-*` login/logout/session
- `PL-*` planner
- `EX-*` exchange (deeper: `EX-CR-*` create, `EX-VI-*` view, `EX-EN-*` enrollments, `EX-SC-*` schedule, `EX-VF-*` email verify)
- `AD-*` admin
- `ST-*` static pages / 404
- `XC-*` cross-cutting (network, storage, responsive, a11y, flags)
- `API-*` direct backend checks

Every row has: `id`, `area`, `node`, `precondition`, `steps`, `expected`, `kind`
(`happy|alt|error|edge`), `priority` (`P0|P1|P2`), `actors` (`1|2|3|admin`), `bug_hint`, `notes`,
plus empty result columns `status`, `tester`, `date`, `evidence`, `bug`.

`node` refers to a node in `01-path-map.md`; if a row has no node, the map is incomplete.

### 5.2 Status values

`NOT RUN`, `PASS`, `FAIL`, `BLOCKED`, `N/A`, `FLAKY`.

- **BLOCKED** requires a reason and a link to the blocker (e.g. "EX blocked by legacy endpoints").
- **FAIL** requires: build/commit, browser/OS, viewport, account, exact steps, expected, actual,
  screenshot/video, console/network HAR, and whether it reproduces after `db:seed:demo`.
- A pass with "looks fine" but an empty list is not a pass: check the Network tab for the expected
  status code and response shape.

### 5.3 Bug template

```
Title: [AREA] short imperative
Commit/build:
Environment: local | staging | prod ; OS/browser/viewport ; flags
Account(s): NMEC/role
Preconditions (DB periods/requests):
Steps:
Expected:
Actual:
Evidence: screenshot / video / HAR / console
Repro after reseed? yes/no
Severity: S1 data loss/security · S2 blocked flow · S3 wrong result · S4 visual/copy
```

### 5.4 Priority

- **P0** auth/session, create/accept/cancel exchange, enrollment submit, schedule refresh, data
  integrity, admin decisions.
- **P1** filters, pagination, previews, conflict gating, validation/error copy, responsive core.
- **P2** hover-only affordances, tooltips, exports, analytics, cosmetic.

### 5.5 Recommended order

1. Smoke gate (`SYS`, `AUTH`, API health + route existence). Stop if exchange routes are missing.
2. Exchange API state machine (`API-EX-*`).
3. Exchange UI if migrated (`EX-*`), in this order: view -> create -> enrollments -> schedule.
4. Planner (`PL-*`).
5. Admin (`AD-*`).
6. Static (`ST-*`) and cross-cutting (`XC-*`).
7. Multi-user scenarios and race/expiry tests.
8. Full regression after reseed.

---

## 6. High-risk behaviours the tests must target

These came out of reading the code. They are the places where a normal happy-path click-through
will miss a defect or where the current implementation is known to be surprising.

### Exchange

1. **Legacy endpoint mismatch** (§0) — every exchange action 404s on the new backend.
2. `isDirectExchange` returns `true` for an **empty** request map; mixed maps go to marketplace
   and silently drop `other_student`.
3. Switching "Tenho pessoas com quem trocar" **off** re-adds `other_student` via a card effect, so
   the visible switch and the submitted endpoint can disagree.
4. Switching sidebar tabs unmounts the whole draft (requests, selected units, dialog).
5. Removing a course unit from `Disciplina +` does **not** delete its entry from the `requests`
   map; the preview can still show/submit it.
6. Class menu hover preview can stay applied after closing with Esc; conflict warnings then
   describe a class the user never chose.
7. Metadata failure (legacy 404 today) produces an **empty class/student dropdown with no error**.
8. The confirmation dialog does **not** disable submit on severe conflicts (the `disabled` line is
   commented out); the marketplace "Propôr troca" button _does_.
9. `currentView` is not reset when the dialog closes, so a FAILURE screen can reappear after the
   problem is fixed unless the request map changes or the page reloads.
10. Cancel-success only flips the local badge; the Cancel button stays clickable and the list is
    not revalidated. Cancel errors are silent.
11. Accept success always shows "pending"; no list revalidation. A non-JSON response makes
    `res.json()` throw and the button/status is left inconsistent.
12. State filter is applied only to already-loaded pages, lives in shared state across
    Enviados/Recebidos, and the Select is uncontrolled, so the visible placeholder can lie.
13. Received filters (course/class) are ignored by the legacy endpoint; Todos vs Enviados apply
    different filters.
14. The "Esconder" button and the hide flow are unreachable (`hideAbility=false` everywhere).
15. Enrollment submit succeeds but the UI stays on Inscrições, does not revalidate eligible
    occurrences, and leaves picker checkboxes stale. "Limpar" clears the planner, not the picker.
16. Verify link uses `atob` + a **POST**; reload re-posts; "Revalidar" fires-and-forgets and toasts
    success even if the request fails.

### Planner / schedule

17. `localStorage.clear()` runs whenever the school year/semester changes or on first visit with
    empty options — it wipes planner options, collab sessions, theme, sidebar position, `enrollMajor`.
18. Conflict severity arrays accumulate and are only reset when the `slots` array identity
    changes; hidden lesson types can leave `hasSomeConflict`/`conflictSeverity` stuck and wrongly
    disable exchange actions.
19. Conflict severity uses the **last** overlapping pair, not the max.
20. Desktop and mobile schedules are both mounted; conflicts are computed twice and PNG export
    silently does nothing on mobile (<1024 px) because it looks for a visible `.schedule-area`.
21. The first click on a conflicting lesson can open the inspect modal instead of the conflict
    popover (conflict state is set in an effect).
22. Planner has no loading state; `/exchange` has no schedule error state (a failed schedule GET
    looks like an empty timetable).
23. `useMarketplaceRequests` / admin hooks swallow non-OK responses: errors look like empty data
    or an infinite spinner.
24. Admin page has no header/footer and no mobile navigation; `/admin/vacancies` renders nothing.

### Global

25. Session expiry mid-action: many mutations do not check `res.ok` and may show success anyway.
26. `VITE_APP_T_CLASS_CONFLICTS` changes only the exchange schedule; planner always forces off.
27. Collaboration is dev-only and there is no server: socket path becomes `/undefined/socket.io`
    in dev; `?session=` is ignored in prod.
28. No error boundary: corrupt `localStorage` JSON can blank the app.
29. Date/time and weekday conversions are a common off-by-one source (`dayOfWeek` 0=Sunday vs
    planner 0=Monday); test Sunday and DST boundaries.
30. Two browser tabs share localStorage with no `storage` listener: last write wins, and a stale
    tab can trigger the year/semester wipe.

---

## 7. Definition of done

A test round is complete only when all of the following are true:

- [ ] Every route in `01-path-map.md` §2 was loaded signed-out, signed-in and (where applicable)
      as admin.
- [ ] Every control in the control inventory has at least one executed case.
- [ ] Every endpoint in `04-api-checklist.md` has happy path + each listed error.
- [ ] Every error code in §6 of `04-api-checklist.md` was triggered at least once and its UI copy
      checked.
- [ ] All 5 viewports and both auth modes were exercised on the core flows.
- [ ] All multi-user scenarios in `03-scenarios.md` ran with two independent browser profiles and
      an admin profile.
- [ ] Every `FAIL` has an evidence bundle and a linked issue.
- [ ] Every `BLOCKED` has an owner and a plan.
- [ ] A reseed + replay of all P0 cases passes.
- [ ] The exchange UI is actually calling `/v1` (Network tab) before its cases are marked PASS.

---

## 8. File map

```
docs/manual-testing/
├── README.md              this file: strategy, setup, data, protocol, risks
├── 01-path-map.md         route/state tree + control inventory
├── 02-cases.csv           atomic test catalog (open in a spreadsheet)
├── 03-scenarios.md        multi-user scripts, API curl recipes, dimensions matrix
└── 04-api-checklist.md    endpoint/state-machine/error-code checklist
```
