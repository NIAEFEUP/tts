# TTS API Endpoints

**This document is the single source of truth for the TTS backend API.** It contains the complete endpoint inventory for the Elysia backend redo, with a description of what each endpoint does, its authentication requirements, and its request/response shapes where relevant.

All routes are served under `/v1` unless noted otherwise. The public URL also carries an `/api` prefix, which the deployment (Niployments) adds — it is **not** part of the route declarations in this codebase.

This document maps the legacy Django routes (`apps/backend/legacy/django/university/urls.py`) to the new resource-oriented API where applicable.

---

## Conventions

- `?` = authenticated user
- `admin` = `User.isAdmin` true, plus relevant `AdminCourse` / `AdminOccurrence` scope for mutations
- List endpoints support pagination:
  - `?page=` and `?page_size=` for admin list endpoints (legacy style)
  - `?page=` and `?limit=` for marketplace/sent/received endpoints
- Admin list endpoints also support filters:
  - `?activeCourse=<courseId>`
  - `?activeCurricularYear=<year>`
  - `?activeStates=untreated,treated,...` (comma-separated)
- Errors return `{ error: string, code: string }` — see [Errors and how to raise them](#errors-and-how-to-raise-them)
- `users/me` aliases to the session owner (NMEC = `User.id`)

### Errors and how to raise them

Every failing response is `{ error, code }`: `error` is written for the caller, `code` is a stable, kebab-case identifier the client branches on. Routes do not build error responses by hand — they throw, and `src/interface/middleware/error-handler.ts` converts the throw into the response (status, content type and logging included).

**Layering** — `HttpError`, `ErrorCode` and `genericErrorForStatus` live in `src/interface/errors/` because every one of them is transport: a wire shape, an HTTP status, or a status-to-body mapping. The directory is the enforcement, so a `domain/` or `application/` file importing from `interface/` is wrong on its face while one importing `core/` would not be. When the domain needs to fail it throws its own error from `domain/errors` — a `FacultyNotFound` that carries an acronym, not a status wearing a domain name — and the handler grows an `instanceof` branch for it next to the `HttpError` one. Nothing above moves when that happens, and the routes already importing `interface/errors` are unaffected.

**Failures — `throw httpError.<x>(...)`**

- `httpError.notFound`, `.badRequest`, `.unauthorized`, `.forbidden`, `.conflict`, `.internal`
- domain codes: `throw new HttpError('faculty-not-found', 'A faculty with acronym FEUP was not found', 404)`
- the status lives at the throw site, so it cannot disagree with the code

**`throw status(...)` — for anything that is not a failure of this contract**

- `status(204)` for an empty success
- a non-standard status, or one with its own body: `status(403, { error, code })`
- a bare `status(404)` does answer `404 not-found`, but it discards the route's message, so it is a poor way to report a missing faculty

**Automatic — the handler decides, the route throws nothing**

- a request that fails a route's `body`/`query`/`param`/`headers` schema, or a malformed JSON body → `422 validation-error`
- a route failing its own `response` schema → logged, then `500 internal-error`
- an unmatched route → `404 not-found`

**Rules that stop the two idioms drifting apart**

- `bad-request` (400) is for a route that read its input and decided it is wrong; `validation-error` (422) is for a request that never matched the declared schema. Reach for `httpError.badRequest` only in the first case — the second answers 422 whether or not the route noticed.
- Codes are the contract, messages are not. Never change a code the frontend already reads — add a new one; `apps/frontend/src/utils/error.ts` maps codes to user-facing copy.
- A 5xx is never described to the caller: it is logged server-side and answered with a fixed message, the code aside.
- A failure the route cannot fix (its own `response` schema, an unmapped status) is treated as a server bug: logged, and answered as a 500 rather than a 4xx.
- Declare the shape on the route — `response: { 404: apiError }` — so the Eden client types the error body on the frontend.

---

## Schema summary (as it affects the API)

- **`Faculty` ↔ `Course`** is many-to-many via `FacultyCourse`.
- **`CourseUnit`** is abstract/year-agnostic (e.g. _“BD”_). It does **not** own classes, periods, semesters, or enrollments.
- **`Occurrence`** is the concrete per-course, per-year, per-semester instance (e.g. _“BD in LEIC, 2025/26, 1st semester”_). It owns `Class`, `ExchangePeriod`, exchange offers and items, `EnrollmentRequestOption`, `AdminOccurrence`.
- `Occurrence` PK is `(id, year)` because Sigarra reuses the same occurrence id across academic years. Uniqueness is per `(courseUnitId, year, courseId, semester)`: a unit taught in both semesters has one occurrence per semester, so two occurrences for one unit/year are legal, but not two in the same semester.
- **`PlannerState`** stores the user’s planner choices and timetable drafts per academic year.
- **`Setting`** is a small key/value store for configuration changed at runtime. The `activeTerm` key holds `{ "year": 2026, "semester": 1 }`, the academic term the API and the schedule sync serve. It is manual (no clock derivation), so it can switch only after the new term's catalog is ingested and classes are synced.

---

## Runtime configuration (active term)

The active term is a superuser-controlled `Setting` row, not an env var: changing
it takes effect without a redeploy (and without a frontend rebuild). The
schedule sync reads the same row, so both agree on `{ year, semester }`.

| Method | Path                                    | Auth        | Purpose                                                                                                                                                                                                                       |
| ------ | --------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/v1/config`                            | public      | The active term: `{ "activeTerm": { "year": 2026, "semester": 1 } }`                                                                                                                                                          |
| `GET`  | `/v1/admin/config/term`                 | `superuser` | Active term plus catalog coverage for the active term (or `?year=&semester=` to preview another): `{ "activeTerm": {...}, "catalog": { "year": 2026, "semester": 1, "courses": 3, "occurrences": 42, "classesSynced": 17 } }` |
| `PUT`  | `/v1/admin/config/term`                 | `superuser` | Set `{ "year": 2026, "semester": 2 }` (year 2000 to 2100, semester 1 or 2); records the admin as updater; returns `{ "activeTerm": {...} }`                                                                                   |
| `POST` | `/v1/admin/config/term/schedules/check` | `superuser` | Checks via Sigarra calendar API whether occurrences in `{ year, semester }` have a published schedule: `{ year, semester, total, withSchedule, withoutSchedule, failed }`                                                     |

`GET /v1/config` is unauthenticated (like `/health`) because the frontend reads
it before requesting catalog data. Invalid bodies on the `PUT` answer
`422 validation-error`; anonymous callers answer `401 unauthorized` and a
signed-in `USER` or `ADMIN` answers `403 forbidden`.

---

## 1. Auth

Sigarra federated authentication (OIDC-style redirect flow) in production, plus a
dev-only username/password login (see `POST /auth/dev-login` below).

| Method | Path              | Auth   | Purpose                                      |
| ------ | ----------------- | ------ | -------------------------------------------- |
| `GET`  | `/auth/login`     | public | Redirect to Sigarra federated login          |
| `GET`  | `/auth/callback`  | public | Sigarra redirects back here after login      |
| `POST` | `/auth/logout`    | `?`    | Clear local session cookie                   |
| `GET`  | `/auth/me`        | `?`    | Current user profile                         |
| `POST` | `/auth/dev-login` | public | Dev-only username/password login (env-gated) |

`POST /auth/dev-login` is enabled by `DEV_LOGIN_ENABLED` (default on, forced off
when `NODE_ENV=production`). With no body it uses the configured
`SIGARRA_USERNAME` / `SIGARRA_PASSWORD`; a `{ username, password }` body overrides
them. It validates against Sigarra and sets the same session cookie as OIDC.

### `GET /auth/me` and `GET /users/me`

Both endpoints require a valid session and return the same profile payload.
`/users/me` is an exact alias of `/auth/me`. With no session, or an invalid or
expired one, they answer `401 unauthorized`:

```json
{ "error": "Authentication required", "code": "unauthorized" }
```

They never return `{ "signed": false }`. `POST /auth/logout` stays public and
continues to return that marker.

### Compatibility-only auth routes

Kept for older clients; the current frontend uses the canonical routes above, so
these can be dropped once nothing references them.

They are mounted at the **root**, not under `/v1`, because clients built their
URLs from `BACKEND_URL` with an empty path prefix.

| Method | Path                       | Auth   | Purpose                                                                |
| ------ | -------------------------- | ------ | ---------------------------------------------------------------------- |
| `GET`  | `/oidc-auth/authenticate/` | public | 302 → `/v1/auth/login`                                                 |
| `POST` | `/oidc-auth/logout/`       | `?`    | Clears the session (ignores the legacy CSRF header)                    |
| `GET`  | `/auth/info/`              | public | Legacy `{ signed, username, name, eligible_exchange, is_admin }` shape |
| `POST` | `/sigarra_login/`          | public | Dev-only local login bypass, gated by `DEV_LOGIN_ENABLED`              |

### Flow

1. Frontend redirects to `GET /v1/auth/login?return_to=<frontend-url>`.
2. Backend redirects to Sigarra’s authorization endpoint with `/v1/auth/callback` as the callback.
3. Sigarra redirects to `GET /v1/auth/callback?code=...&state=...`.
4. Backend exchanges the code for tokens, fetches user info (NMEC, name, email), creates or updates the `User` row, creates a `Session`, sets an HTTP-only cookie, and redirects to `return_to`.

### `GET /auth/me` / `GET /users/me` — response

```json
{
  "id": "202301234",
  "email": "up202301234@up.pt",
  "name": "Ana Silva",
  "signed": true,
  "isAdmin": false,
  "role": "USER"
}
```

`role` is `USER` | `ADMIN` | `SUPERUSER` and is assigned by the seeder, not by
logging in (see `db:seed:demo` / `ADMIN_ROLE`). Replaces legacy `GET /auth/info/`
and `GET /info/`.

---

## 2. Faculties

| Method | Path                          | Auth | Purpose                         |
| ------ | ----------------------------- | ---- | ------------------------------- |
| `GET`  | `/faculties`                  | `?`  | List all faculties              |
| `GET`  | `/faculties/:acronym`         | `?`  | Single faculty                  |
| `GET`  | `/faculties/:acronym/courses` | `?`  | Courses offered by this faculty |

Legacy mapping: `GET /faculty/` → `GET /faculties`.

### `GET /faculties/:acronym/courses` — query params

- `year` — academic year, e.g. `2025`

### `GET /faculties/:acronym/courses` — response

```json
[
  {
    "id": 22841,
    "acronym": "L.EIC",
    "name": "Licenciatura em Engenharia Informática e Computação",
    "courseType": "L",
    "year": 2025,
    "url": "https://sigarra.up.pt/feup/pt/cur_geral.cur_view?pv_curso_id=22841",
    "faculties": ["FEUP"]
  }
]
```

Because a course can belong to multiple faculties, each course lists its faculty acronyms.

---

## 3. Courses

| Method | Path                       | Auth  | Purpose                                                     |
| ------ | -------------------------- | ----- | ----------------------------------------------------------- |
| `GET`  | `/courses`                 | `?`   | List courses                                                |
| `GET`  | `/courses/:id`             | `?`   | Single course                                               |
| `GET`  | `/courses/:id/units`       | `?`   | Abstract course units in this course                        |
| `GET`  | `/courses/:id/occurrences` | `?`   | Occurrences in this course                                  |
| `GET`  | `/courses/:id/periods`     | `?`   | Exchange periods for this course (derived from occurrences) |
| `POST` | `/courses/:id/periods`     | admin | Open exchange window for every occurrence in the course     |

### `GET /courses` — query params

- `year` — academic year
- `faculty` — faculty acronym

### `GET /courses/:id/units` — response

The abstract course units the course offers, ordered by acronym. An unknown course id answers `404 course-not-found`; a course that offers no units answers an empty list.

```json
[
  {
    "id": 42,
    "courseId": 22841,
    "acronym": "BD",
    "name": "Bases de Dados",
    "courseUnitYear": 2
  }
]
```

`courseUnitYear` is the curricular year in the course plan (1..6) — the picker groups its year tabs by it. It is not the academic year: that lives on the occurrence as `year`. If the scraper's metadata lists the same unit under several plan years (electives), catalog extraction keeps the **earliest** year for that unit; the column is a single value, not a list.

### `GET /courses/:id/occurrences` — query params

- `year` — academic year
- `semester` — `1` or `2`

### `GET /courses/:id/occurrences` — response

Every occurrence of the course, enriched with its course unit's `acronym`, `name`, and `courseUnitYear`, newest academic year first. An unknown course id answers `404 course-not-found`; a course with no matching occurrences answers an empty list.

```json
[
  {
    "id": 587177,
    "courseUnitId": 42,
    "courseId": 22841,
    "year": 2025,
    "semester": 1,
    "ects": 6,
    "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587177",
    "hash": "abc...",
    "acronym": "BD",
    "name": "Bases de Dados",
    "courseUnitYear": 2
  }
]
```

`id` is the Sigarra occurrence id and is only unique per academic year — the row's real key is `(id, year)`. `year` is the academic year; `semester` belongs to the occurrence (a unit taught in both semesters has two occurrence rows); `courseUnitYear` is the unit's position in the course plan.

Legacy mapping:

- `GET /course/<int:year>` → `GET /courses?year=`
- `GET /course_units/<int:course_id>/<int:year>/<int:semester>/` → `GET /courses/:id/occurrences?year=&semester=`

### `GET /courses/:id/periods` — response

The exchange windows of the course, derived from all its occurrences. Windows are distinct by `(startsAt, endsAt)`, since several occurrences usually share the same window, and are ordered by `startsAt`. An unknown course id answers `404 course-not-found`; a course with no periods answers an empty list. A non-numeric `id` answers `422 validation-error`.

Each window carries the `id` of its representative period — the smallest id among the occurrences that share it — so the answer is stable regardless of row order. Use `GET /occurrences/:id/periods` when a specific occurrence's period is needed.

```json
[
  {
    "id": "6f1c1b4e-4f3e-4c1a-9f5e-5f0f5a6b7c8d",
    "startsAt": "2025-09-01T00:00:00.000Z",
    "endsAt": "2025-09-15T00:00:00.000Z"
  }
]
```

`startsAt` and `endsAt` are ISO 8601 strings in UTC.

### `POST /courses/:id/periods` — body

```json
{
  "startsAt": "2025-09-15T00:00:00Z",
  "endsAt": "2025-09-30T23:59:59Z"
}
```

Backend resolves all occurrences for the course, validates no overlap, and creates one `ExchangePeriod` per occurrence inside a transaction.

### `POST /courses/:id/periods` — responses

Requires an admin role and either an `AdminCourse` row for the course or a `SUPERUSER` role. An anonymous caller answers `401 unauthorized`; a signed-in non-admin, or an admin without that course scope, answers `403 forbidden`.

`201` returns one full `ExchangePeriod` per occurrence of the course:

```json
[
  {
    "id": "6f1c1b4e-4f3e-4c1a-9f5e-5f0f5a6b7c8d",
    "occurrenceId": 587177,
    "occurrenceYear": 2025,
    "startsAt": "2025-09-15T00:00:00.000Z",
    "endsAt": "2025-09-30T23:59:59.000Z"
  }
]
```

| Status | Code                      | Meaning                                                                        |
| ------ | ------------------------- | ------------------------------------------------------------------------------ |
| `400`  | `invalid-period-range`    | `startsAt` is not earlier than `endsAt`.                                       |
| `401`  | `unauthorized`            | No valid session.                                                              |
| `403`  | `forbidden`               | Not an admin, or no `AdminCourse` scope for this course (and not `SUPERUSER`). |
| `404`  | `course-not-found`        | No course with this id.                                                        |
| `409`  | `exchange-period-overlap` | The window overlaps an existing period of one of the occurrences.              |
| `422`  | `validation-error`        | Invalid `id`, missing/invalid body, or dates that are not ISO 8601.            |

---

## 4. Course units

`CourseUnit` is the abstract template. For schedules, classes, periods, and exchange metadata, see §5 Occurrences.

| Method | Path                            | Auth | Purpose                                       |
| ------ | ------------------------------- | ---- | --------------------------------------------- |
| `GET`  | `/course-units/:id`             | `?`  | Single abstract course unit                   |
| `GET`  | `/course-units/:id/occurrences` | `?`  | Occurrences of this unit across courses/years |

### `GET /course-units/:id` — response

```json
{
  "id": 42,
  "courseId": 22841,
  "acronym": "BD",
  "name": "Bases de Dados",
  "courseUnitYear": 2
}
```

An unknown id answers `404 course-unit-not-found`. Semester is not a unit-level fact: see the occurrence examples below.

### `GET /course-units/:id/occurrences` — response

Every concrete occurrence of the unit, across the courses and academic years it is taught in, newest year first. An unknown id answers `404 course-unit-not-found`; a unit with no occurrences answers an empty list.

```json
[
  {
    "id": 587177,
    "courseUnitId": 42,
    "courseId": 22841,
    "year": 2025,
    "semester": 1,
    "ects": 6,
    "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587177",
    "hash": "abc..."
  }
]
```

`id` is the Sigarra occurrence id and is only unique per academic year — the row's real key is `(id, year)`. A unit taught in both semesters appears twice for the same year, with different occurrence ids and semesters.

---

## 5. Occurrences

Occurrence is the concrete instance that carries classes, schedule, periods, and admin scope.

| Method   | Path                                 | Auth  | Purpose                                                      |
| -------- | ------------------------------------ | ----- | ------------------------------------------------------------ |
| `GET`    | `/occurrences`                       | `?`   | List occurrences                                             |
| `GET`    | `/occurrences/:id`                   | `?`   | Single occurrence                                            |
| `GET`    | `/occurrences/:id/classes`           | `?`   | Classes for this occurrence                                  |
| `GET`    | `/occurrences/:id/students`          | `?`   | Students enrolled in this occurrence (`year` required)       |
| `GET`    | `/occurrences/:id/slots`             | `?`   | Schedule slots for this occurrence                           |
| `GET`    | `/occurrences/:id/periods`           | `?`   | Exchange periods for this occurrence (`year` required)       |
| `POST`   | `/occurrences/:id/periods`           | admin | Create exchange period for this occurrence (`year` required) |
| `PUT`    | `/occurrences/:id/periods/:periodId` | admin | Update period                                                |
| `DELETE` | `/occurrences/:id/periods/:periodId` | admin | Delete period                                                |
| `GET`    | `/occurrences/:id/exchange-metadata` | `?`   | Metadata for the exchange request card                       |
| `GET`    | `/occurrences/hashes`                | `?`   | Hashes for a list of occurrence IDs                          |

### `GET /occurrences` — query params

- `course` — course id
- `year` — academic year
- `semester` — `1` or `2`
- `courseUnit` — course unit id

### `GET /occurrences/hashes` — query and response

Pass comma-separated occurrence IDs in the required `ids` query parameter, for example
`GET /v1/occurrences/hashes?ids=587177,587179`. IDs must be non-negative integers
within the PostgreSQL integer range. A missing or malformed parameter returns
`422 validation-error`.

The response contains the same stored hashes as the full occurrence responses.
It includes one entry per matching `(occurrenceId, year)`, ordered by occurrence
ID and then newest year first. Unknown IDs are omitted and repeated IDs yield
each matching entry once. An empty `ids=` or a list with no matches returns `[]`.
Compare cached entries by both occurrence ID and academic year. For IDs included
in the request, a missing pair means that occurrence is unavailable for that year.

```json
[
  { "occurrenceId": 587177, "year": 2025, "hash": "hash-bd-2025" },
  { "occurrenceId": 587179, "year": 2025, "hash": "hash-comp-2025" }
]
```

### `GET /occurrences/:id/periods` — query params

- `year` — academic year, **required**. The occurrence's key is `(id, year)`, so the same id can have different periods in different years.

### `GET /occurrences/:id/periods` — response

The exchange periods of the occurrence `(id, year)`, ordered by `startsAt`. An unknown `(id, year)` answers `404 occurrence-not-found`; an occurrence with no periods answers an empty list. A non-numeric `id`, or a missing or non-numeric `year`, answers `422 validation-error`.

```json
[
  {
    "id": "6f1c1b4e-4f3e-4c1a-9f5e-5f0f5a6b7c8d",
    "occurrenceId": 587177,
    "occurrenceYear": 2025,
    "startsAt": "2025-09-01T00:00:00.000Z",
    "endsAt": "2025-09-15T00:00:00.000Z"
  }
]
```

`id` is the period's surrogate key; the admin edit/delete routes address a period by it.

`startsAt` and `endsAt` are ISO 8601 strings in UTC.

### `POST /occurrences/:id/periods` — query params and body

- `year` — academic year, **required** (the occurrence key is `(id, year)`).

```json
{
  "startsAt": "2025-09-15T00:00:00Z",
  "endsAt": "2025-09-30T23:59:59Z"
}
```

Requires an admin role and scope over the occurrence `(id, year)`: an `AdminOccurrence` row, an `AdminCourse` row for the occurrence's course, or `SUPERUSER`. `201` returns the created period:

```json
{
  "id": "6f1c1b4e-4f3e-4c1a-9f5e-5f0f5a6b7c8d",
  "occurrenceId": 587177,
  "occurrenceYear": 2025,
  "startsAt": "2025-09-15T00:00:00.000Z",
  "endsAt": "2025-09-30T23:59:59.000Z"
}
```

### `PUT /occurrences/:id/periods/:periodId` — body

No `year` query param: the period is looked up by `periodId` and its `occurrenceYear` is used. A period belonging to a different occurrence than `:id` answers `404 exchange-period-not-found`. Both fields are required.

```json
{
  "startsAt": "2025-10-01T00:00:00Z",
  "endsAt": "2025-10-15T23:59:59Z"
}
```

`200` returns the updated period in the same shape as the `POST` response. A `409 exchange-period-has-pending-requests` answers a window that would leave a pending enrollment request outside it.

### `DELETE /occurrences/:id/periods/:periodId`

No body and no `year` query param; the year comes from the period row. `204` with no body on success. The same `404 exchange-period-not-found` rule applies when `:periodId` belongs to another occurrence.

### Exchange period mutation errors

Applies to `POST`, `PUT`, and `DELETE` above:

| Status | Code                                   | Meaning                                                                                                      |
| ------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `400`  | `invalid-period-range`                 | `startsAt` is not earlier than `endsAt` (POST/PUT).                                                          |
| `401`  | `unauthorized`                         | No valid session.                                                                                            |
| `403`  | `forbidden`                            | Not an admin, or no scope for the resolved occurrence (direct, course-derived, or `SUPERUSER`).              |
| `404`  | `occurrence-not-found`                 | No occurrence for `(id, year)`, or the scoped occurrence no longer exists.                                   |
| `404`  | `exchange-period-not-found`            | Unknown `periodId`, or it belongs to a different occurrence than `:id`.                                      |
| `409`  | `exchange-period-overlap`              | The window overlaps an existing period of the occurrence (POST/PUT).                                         |
| `409`  | `exchange-period-has-pending-requests` | PUT: the new window would leave a pending request outside it; DELETE: pending requests depend on the period. |
| `422`  | `validation-error`                     | Invalid path params, missing/invalid `year` on POST, missing/invalid body, or dates that are not ISO 8601.   |

### `GET /occurrences/:id/classes` — query params, freshness and response shape

`year` is required (the occurrence key is `(id, year)`); an unknown pair answers `404 occurrence-not-found`.

The read path may refresh the occurrence's classes from Sigarra lazily using the
`Occurrence.classesSyncedAt` / `classesSyncAttemptedAt` / `classesSyncLockedUntil` timestamps:

- Within `CLASSES_SYNC_TTL_MINUTES` (default `360` = 6h) of the last successful sync, the endpoint serves
  Postgres only and never contacts Sigarra.
- Stale (older than the TTL, or never synced) **with classes in the database**: the cached classes are
  returned immediately and one refresh runs in the background. Callers never wait on Sigarra.
- Stale **with no classes**: the request waits up to a 10s cold-read deadline (including time in the
  refresh queue and joining an active refresh held by another instance) for one refresh, then
  re-reads the occurrence and classes; if the deadline expires, the cached/empty rows are returned
  while the refresh continues in the background. An upstream failure still answers `200` with
  whatever is cached (empty when nothing is stored).
- Failed or empty Sigarra answers stamp `classesSyncAttemptedAt` and back off for
  `CLASSES_SYNC_RETRY_MINUTES` (default `5`), so a not-yet-published timetable is negative-cached without
  wiping existing rows or changing the schedule hash.
- Concurrent requests and instances collapse into one fetch per occurrence per TTL through an in-process
  single-flight and a DB lease; upstream failures never become a 5xx. When `SIGARRA_USERNAME` /
  `SIGARRA_PASSWORD` are not configured the endpoint serves the database without refreshing.

The response shape is unchanged; a warm-but-stale response can therefore be older than the TTL while
the background refresh runs, and upstream failures keep serving the last cached rows until a later
refresh succeeds. The refreshed timetable appears on a later request or after a planner reload.
`GET /v1/occurrences/hashes` exposes the schedule hash that changes when the refreshed classes/slots
differ.

Matches the frontend’s `CourseInfo` with embedded `ClassInfo`. The `id` here is the occurrence id, and `year` is the academic year.

```json
{
  "id": 123,
  "courseUnitId": 42,
  "courseId": 22841,
  "year": 2025,
  "semester": 1,
  "courseUnitYear": 2,
  "acronym": "BD",
  "name": "Bases de Dados",
  "ects": 6,
  "hash": "abc...",
  "classes": [
    {
      "id": 456,
      "name": "1LEIC01",
      "vacancies": 25,
      "filteredTeachers": [1, 2],
      "slots": [
        {
          "id": 789,
          "lessonType": "T",
          "dayOfWeek": 1,
          "startMinute": 570,
          "duration": 90,
          "location": "B001",
          "professors": [{ "id": 1, "acronym": "JAS", "name": "João Silva" }]
        }
      ]
    }
  ]
}
```

### `GET /occurrences/:id/slots` — query params and response

`year` is required because Sigarra may reuse an occurrence id across academic
years. Each slot appears once and includes all classes of this occurrence
linked through `SlotClass`, so shared lectures remain represented as one slot
with multiple class references.

```json
[
  {
    "id": 789,
    "lessonType": "T",
    "dayOfWeek": 1,
    "startMinute": 570,
    "durationMin": 90,
    "location": "B001",
    "classes": [{ "id": 456, "name": "1LEIC01" }],
    "professors": [{ "id": 1, "acronym": "JAS", "name": "João Silva" }]
  }
]
```

### `GET /occurrences/:id/exchange-metadata` — response

`year` is **required**, as on the other occurrence routes. The response is the
[`GET /occurrences/:id/classes`](#get-occurrencesidclasses--response-shape) shape plus
`period`: the exchange period open now (start and end inclusive; the one closing
first when several are open), else the next one to open, else `null`. The card
uses `classes` to name an offer's `fromClassId` / `toClassId`. An unknown
`(id, year)` answers `404 occurrence-not-found`; a missing `year` or a non-numeric
`id` answers `422 validation-error`.

```json
{
  "id": 587177,
  "courseUnitId": 42,
  "courseId": 22841,
  "year": 2025,
  "semester": 1,
  "ects": 6,
  "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587177",
  "hash": "…",
  "acronym": "BD",
  "name": "Bases de Dados",
  "courseUnitYear": 2,
  "classes": [{ "id": 456, "name": "1LEIC01", "vacancies": 30, "filteredTeachers": [], "slots": [] }],
  "period": {
    "id": "…",
    "occurrenceId": 587177,
    "occurrenceYear": 2025,
    "startsAt": "2025-09-01T00:00:00.000Z",
    "endsAt": "2025-09-15T00:00:00.000Z"
  }
}
```

Legacy returned the unit's students and each student's class, scraped from
Sigarra. The card no longer needs them here; the roster now lives in
[`GET /occurrences/:id/students`](#get-occurrencesidstudents--response), sourced
from `Enrollment` rather than Sigarra scraping.

Legacy mapping:

- `GET /class/<int:course_unit_id>/` → `GET /occurrences/:id/classes`
- `GET /course_unit/<int:course_unit_id>/` → `GET /occurrences/:id` (or `GET /course-units/:id` for the abstract template)
- `GET /course_unit/<int:course_unit_id>/exchange/metadata` → `GET /occurrences/:id/exchange-metadata`
- `GET /course_unit/<int:course_unit_id>/exchange/metadata` (the `students` field) → `GET /occurrences/:id/students`
- `GET /course_unit/hash?ids=...` → `GET /occurrences/hashes?ids=...`

### `GET /occurrences/:id/students` — response

`year` is **required**, like the other occurrence routes, because the
occurrence key is `(id, year)`. Returns the students enrolled in any class of
the occurrence: the roster the direct-exchange picker lists. Each entry names
the class the student is in, so the card can join it with the full class data
from [`GET /occurrences/:id/exchange-metadata`](#get-occurrencesidexchange-metadata--response).

The source is `Enrollment`: only students with local enrollment rows are
listed, which is exactly what direct-exchange creation validates. Until
enrollment sync covers Sigarra's full class listing, the roster may be smaller
than the class list on Sigarra's page.

The session user is excluded, so a student cannot exchange with themselves.
Ordering is deterministic: class name, then student name, then NMEC. A student
who holds several classes in the occurrence (T + TP) appears once, with the
first class in that order.

```json
[
  { "id": "202012345", "name": "Ana Silva", "classId": 501, "className": "1LEIC01" },
  { "id": "202054321", "name": "Bruno Costa", "classId": 501, "className": "1LEIC01" }
]
```

`id` is the student's NMEC as a string, consistent with `User.id` and the
`/students/:nmec` routes. Any signed-in user may read the roster, matching the
legacy `is_authenticated` scope; an existing occurrence with no enrollments
answers `[]`. An unknown `(id, year)` answers `404 occurrence-not-found`; a
missing or non-numeric `year`, or a non-numeric `id`, answers
`422 validation-error`.

---

## 6. Classes and schedule slots

| Method | Path                    | Auth  | Purpose                          |
| ------ | ----------------------- | ----- | -------------------------------- |
| `GET`  | `/classes/:id`          | `?`   | Class detail with slots          |
| `GET`  | `/classes/:id/students` | admin | Students enrolled in this class  |
| `GET`  | `/slots/:id`            | `?`   | Schedule slot detail             |
| `GET`  | `/slots/:id/professors` | `?`   | Professors assigned to this slot |

`GET /slots/:id` returns the slot's schedule fields, professors, and all
classes linked to it. `GET /slots/:id/professors` returns only the assigned
professor array. Both endpoints return `404 slot-not-found` for an unknown id.

`GET /classes/:id/students` stays admin-only. The student-facing roster across
an occurrence's classes is `GET /occurrences/:id/students` (§5).

---

## 7. Users / students

| Method | Path                                         | Auth                | Purpose                                                        |
| ------ | -------------------------------------------- | ------------------- | -------------------------------------------------------------- |
| `GET`  | `/users/me`                                  | `?`                 | Current user (same as `/auth/me`)                              |
| `GET`  | `/users/me/schedule`                         | `?`                 | My current schedule                                            |
| `PUT`  | `/users/me/schedule/refresh`                 | `?`                 | Resync my schedule and enrollments from Sigarra                |
| `GET`  | `/users/me/enrollments`                      | `?`                 | My class enrollments                                           |
| `GET`  | `/users/me/exchanges`                        | `?`                 | My exchange requests (role, status, type, page, limit filters) |
| `GET`  | `/users/me/eligible-occurrences`             | `?`                 | Occurrences I am eligible to take / exchange                   |
| `GET`  | `/students/:nmec`                            | `?`                 | Public student profile (name only)                             |
| `GET`  | `/students/:nmec/schedule`                   | admin / participant | Another student’s schedule                                     |
| `GET`  | `/students/:nmec/photo`                      | `?`                 | Proxy the student photo                                        |
| `GET`  | `/students/:nmec/courses/:courseId/metadata` | admin               | `fest_id` metadata for a student in a course                   |

### `GET /users/me` — response

Exact alias of `GET /auth/me`: same payload and same `401 unauthorized`
semantics (see the Auth section above).

### `GET /users/me/enrollments` — response

Returns an array containing one item per class enrollment. Each item includes
the occurrence year and semester, its Sigarra page (`url`) and course-unit details, plus the
class, schedule slots, and each slot's professors. A missing or invalid session
returns `401 unauthorized`.

```json
[
  {
    "occurrence": {
      "id": 12345,
      "year": 2025,
      "semester": 1,
      "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=12345",
      "courseUnit": {
        "id": 42,
        "acronym": "BD",
        "name": "Bases de Dados"
      }
    },
    "class": {
      "id": 678,
      "name": "1LEIC01",
      "vacancies": 25,
      "slots": [
        {
          "id": 901,
          "lessonType": "TP",
          "dayOfWeek": 2,
          "startMinute": 540,
          "durationMin": 120,
          "location": "B108",
          "professors": [{ "id": 123, "acronym": "AS", "name": "Ana Silva" }]
        }
      ]
    }
  }
]
```

### `GET /users/me/schedule` — response

Returns the authenticated student's class schedule, derived from their
enrollments: one item per enrolled class, with the occurrence year and semester, its Sigarra
page (`url`), the course-unit details and the class's schedule slots (each with its professors).
A missing or invalid session returns `401 unauthorized`.

On a student's first visit (their `User.enrollmentsSyncedAt` marker is unset and
they have no stored enrollments), the route syncs their class assignments from
Sigarra and saves them before answering, so the schedule is populated without a
manual refresh. The marker is stamped by every authoritative local write
(auto-fill, manual refresh — even when it leaves zero rows — and admin-accepted
enrollment requests, which initialize the student before applying the request,
and admin-approved swaps), so a legitimately empty schedule is never re-imported. The auto-fill is also
conditional on the marker/no-rows state being unchanged, so an explicit refresh
or admin decision landing while the Sigarra fetch is in flight is never
overwritten. An empty Sigarra answer is recorded as the initialized empty
schedule (no rows written): a student with no classes is not refetched on every
visit. A sync failure or unmatched catalog class is logged and leaves the
student uninitialized, so the next visit retries.

An initialized student is served from the database while the marker is younger
than `SCHEDULE_SYNC_TTL_MINUTES` (default `60`). Once it is older, or when rows
exist without a marker, the next read refetches the assignments from Sigarra and
replaces the saved rows before answering:

- Reads wait until at most 10 s after the refresh started. After that they answer
  with the saved rows right away, and the refresh finishes in the background for
  a later read.
- A Sigarra failure or unmatched catalog class is logged and still answers `200`
  with the saved rows. The marker does not move, so the next read retries.
- The write is conditional on the marker being unchanged, so a manual refresh or
  admin decision that lands during the fetch is never overwritten.
- Admin decisions are applied in TTS before anyone makes the change in Sigarra.
  A course unit with an approved swap or accepted enrollment request that Sigarra
  has not shown yet keeps its local rows; the other course units are refreshed.
  Once a saved Sigarra answer shows the decision, `seenInSigarraAt` is stamped on
  it and later Sigarra changes to that course unit are followed again. A decision
  Sigarra never shows is kept for `ADMIN_DECISION_KEEP_DAYS` (default `7`) after
  it was made. When several decisions build on each other in one course unit, such
  as swaps A → B and then B → C, they are kept together and the limit counts from
  the latest one. The manual refresh has no such exception and always stores what
  Sigarra returns.

Only script-issued reads trigger a sync: cross-site/top-level document
navigations never write.

Ordering: items follow the order of the student's enrollments (by class id).
Within each item, `slots` are sorted by `dayOfWeek` and then `startMinute`, so
the client can render them without sorting. `dayOfWeek` is `0` for Sunday;
`startMinute` is minutes since midnight (`540` = 09:00).

```json
[
  {
    "classId": 678,
    "className": "1LEIC01",
    "occurrence": {
      "id": 12345,
      "year": 2025,
      "semester": 1,
      "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=12345",
      "courseUnit": {
        "id": 42,
        "acronym": "BD",
        "name": "Bases de Dados"
      }
    },
    "slots": [
      {
        "id": 901,
        "lessonType": "TP",
        "dayOfWeek": 2,
        "startMinute": 540,
        "durationMin": 120,
        "location": "B108",
        "professors": [{ "id": 123, "acronym": "AS", "name": "Ana Silva" }]
      }
    ]
  }
]
```

### `PUT /users/me/schedule/refresh` — response

Resyncs the authenticated student's enrollments from Sigarra. The backend reads
the current semester's timetable as the Sigarra service account. It first reads
the whole-semester calendar (the student schedule page plus the events URL it
embeds); if that page or payload is out of contract it falls back to the weekly
walk, which calls the endpoint once per week of the semester. Both paths keep
only the TP/PL class assignments and replace the student's `Enrollment` rows in
one transaction. The replacement is serialized per student, so two concurrent
refreshes cannot merge into a mixed class set; when they overlap, the
replacement that commits last wins.

The response reports the rows actually written, not the assignments fetched:

```json
{ "refreshed": true, "enrollmentCount": 5 }
```

A missing or invalid session returns `401 unauthorized`. If Sigarra returns a
class that is not in the local catalog, nothing is written and the route answers
`409 schedule-classes-not-found`; the message names the missing classes, so the
catalog can be synced and the refresh retried. A Sigarra failure (network, login
or an out-of-contract response) returns `500 internal-error` and leaves the
enrollments untouched.

The refresh is a convenience snapshot, not a guarantee: exchange actions re-read
Sigarra at action time (see
[enrollment freshness](#enrollment-freshness-at-action-time)). If an action
answers `409 exchange-enrollment-stale`, call this refresh and retry the action;
the server does not retry the action automatically. Schedule reads also refresh
on their own once the saved rows are older than `SCHEDULE_SYNC_TTL_MINUTES`; this
endpoint refreshes immediately, whatever their age.

After a successful enrollment replacement the refresh also refreshes the
authenticated student's `StudentCourseMetadata` cache from their Sigarra
profile, so `GET /v1/students/:nmec/courses/:courseId/metadata` serves fresh
`fest_id` values. The profile fetch is best-effort: a failure, empty profile or
partial catalog mismatch keeps the previous cache and never fails the refresh.
A timed-out profile lookup keeps running and may still update the cache once it
finishes. See
[database.md](database.md#student-course-metadata-festid-from-sigarra).

When either `SIGARRA_USERNAME` or `SIGARRA_PASSWORD` is missing the sync is
not configured: the route fails instead of replacing rows with a mock or an
empty set. Tests inject a fake `ScheduleSync`.

### `GET /users/me/eligible-occurrences` — response

Returns the student’s enrolled occurrences whose exchange period is open. The list is ordered by
academic year (newest first), then occurrence id. A missing or invalid session
returns `401 unauthorized`. Like the schedule route, an uninitialized student is
synced from Sigarra first, and the response waits for that sync to finish or
fail. A schedule older than `SCHEDULE_SYNC_TTL_MINUTES` is refreshed first with
the same 10 s limit and fallback to the saved rows. Neither runs for a
cross-site/document navigation, and a concurrent schedule request shares the
same fetch.

```json
[
  {
    "id": 12345,
    "courseUnitId": 42,
    "courseId": 22841,
    "year": 2025,
    "semester": 1,
    "ects": 6,
    "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=12345",
    "hash": "occurrence-hash",
    "acronym": "BD",
    "name": "Bases de Dados",
    "courseUnitYear": 2
  }
]
```

### `/students/:nmec/*` — student lookup

All four routes require a session (`401 unauthorized` otherwise). `:nmec` accepts
both `202012345` and `up202012345`. For profile, schedule and metadata, checks run
in this order: `401`, then `404 student-not-found` (no such student), then
`403 forbidden`. The photo route is `401`-only: it does not look up a `User` row
and proxies any NMEC (legacy parity). Errors use the usual `{ "error", "code" }`
body.

#### `GET /students/:nmec` — any signed-in user

```json
{ "name": "Ana Silva" }
```

#### `GET /students/:nmec/photo` — any signed-in user

Returns the photo bytes with `200 image/jpeg` and
`Cache-Control: private, max-age=3600`. The backend fetches the photo from
Sigarra using its service-account session (legacy parity) — no `User` row is
required, so legacy exchange participants without an account still get a photo
(Sigarra's placeholder for unknown ids). `404 student-not-found` when Sigarra
answers 404; `502 student-photo-unavailable` when Sigarra is unavailable or the
service account is not configured.

#### `GET /students/:nmec/schedule` — admin, the student, or a classmate

Same response as [`GET /users/me/schedule`](#get-usersmeschedule--response), for
the student in the path. A non-admin may read it when it is their own, or when
they share an occurrence with the student: both have a class in an occurrence
with the same `id` **and** `year` (Sigarra reuses ids across years). Otherwise
`403 forbidden`.

#### `GET /students/:nmec/courses/:courseId/metadata` — admin only

```json
{ "courseId": 22841, "festId": 123456 }
```

`courseId` must be an integer (`422 validation-error` otherwise). Rows are
populated by the student's schedule refresh (`PUT /users/me/schedule/refresh`,
see [database.md](database.md#student-course-metadata-festid-from-sigarra)).
`404 student-course-metadata-not-found` when no `fest_id` was scraped for that
student and course (including an unknown course). Legacy returned a list of at
most one item; this returns the item itself.

### `GET /users/me/exchanges` — query params

- `role` — `sent` | `received` | `all` (default `all`)
- `status` — offer lifecycle: `OPEN` | `MATCHED` | `CANCELLED` | `EXPIRED`
- `type` — `DIRECT` | `MARKETPLACE` | `URGENT`
- `page` — positive page number (default `1`)
- `limit` — number of requests per page, from `1` to `100` (default `10`)

`status` filters the offer, not the swap. Since #966 an `ExchangeRequest` is an
offer (one proposed move), so `PENDING` / `ACCEPTED` no longer exist at this
level; that lifecycle belongs to `cycle.status`.

The response is `{ page: { current, has_next, has_previous }, data }`. Requests
are ordered newest first (`createdAt`, then `id`), and a request is included when
the user is the creator (`sent`), the target (`received`), or either (`all`).

```json
{
  "page": { "current": 1, "has_next": false, "has_previous": false },
  "data": [
    {
      "id": "3f0f2a5e-1c4b-4a4e-9a3e-0f5b6c7d8e9f",
      "creatorId": "202301234",
      "targetUserId": "202301235",
      "type": "DIRECT",
      "status": "MATCHED",
      "message": null,
      "occurrenceId": 587177,
      "occurrenceYear": 2025,
      "fromClassId": 456,
      "toClassId": 457,
      "createdAt": "2025-01-02T00:00:00.000Z",
      "updatedAt": "2025-01-02T00:00:00.000Z",
      "cycle": {
        "id": "8c9d0e1f-2a3b-4c5d-8e9f-0a1b2c3d4e5f",
        "status": "PENDING",
        "adminState": "UNTREATED",
        "origin": "DIRECT",
        "createdAt": "2025-01-02T00:00:00.000Z",
        "updatedAt": "2025-01-02T00:00:00.000Z",
        "items": [
          {
            "userId": "202301234",
            "occurrenceId": 587177,
            "occurrenceYear": 2025,
            "fromClassId": 456,
            "toClassId": 457,
            "status": "PENDING",
            "acceptedAt": null
          }
        ]
      }
    }
  ]
}
```

`cycle` is `null` for an unclaimed offer (`OPEN`), which has no swap and no
items. Each item carries its own `status` (`PENDING` | `ACCEPTED` | `CANCELLED` |
`INVALID`) and `acceptedAt` (ISO 8601 or `null`); the admin decision is
`cycle.adminState`.

Legacy mapping:

- `GET /student/schedule` → `GET /users/me/schedule`
- `PUT /student/schedule` → `PUT /users/me/schedule/refresh`
- `GET /student/exchange/sent/` → `GET /users/me/exchanges?role=sent`
- `GET /student/exchange/received/` → `GET /users/me/exchanges?role=received`
- `GET /student/course_units/eligible` → `GET /users/me/eligible-occurrences`
- `GET /student/exchange/eligible` → `GET /users/me/exchange-eligible-occurrences`
- `GET /student/<str:nmec>/photo` → `GET /students/:nmec/photo` (proxied bytes, no `User` lookup)
- `GET /student/<str:nmec>/<int:course_id>/metadata` → `GET /students/:nmec/courses/:courseId/metadata`

---

## 8. Planner state

Cross-device persistence for the planner. Per-device settings stay in `localStorage`.

The planner state is a string the frontend owns, stored in `PlannerState.state`,
one row per student and academic year. It holds the schedule titles, the options
and the classes picked in each, in a format the frontend chooses. The backend
stores it as sent and never reads it, so there is no schema version. Avatars are
not stored: the frontend generates them from the schedule titles (Blobatar).

| Method   | Path                            | Auth | Purpose                                           |
| -------- | ------------------------------- | ---- | ------------------------------------------------- |
| `GET`    | `/users/me/planner-state`       | yes  | Get my planner state for the active academic year |
| `GET`    | `/users/me/planner-state/:year` | yes  | Get my planner state for an academic year         |
| `PUT`    | `/users/me/planner-state/:year` | yes  | Save my planner state for an academic year        |
| `DELETE` | `/users/me/planner-state/:year` | yes  | Clear my planner state for an academic year       |

`:year` is the calendar year the academic year starts in (`2026` = 2026/27), an
integer between 2000 and 2100; anything else is a `422 validation-error`. Without
`:year`, `GET` uses the year of the active term (`GET /v1/config`), never the
date.

### Planner state — response

`GET` and `PUT` answer `200` with:

```json
{
  "year": 2026,
  "state": "{\"selectedOption\":0,\"options\":[{\"name\":\"Horário 1\",…}]}",
  "updatedAt": "2026-12-11T15:00:00.000Z"
}
```

`updatedAt` moves forward on every save. The frontend compares it with its local
last-write timestamp to decide which state is newer.

`GET` answers `404` with `code: "planner-state-not-found"` when nothing was
saved for that year.

### `PUT /users/me/planner-state/:year` — body

```json
{
  "state": "{\"selectedOption\":0,\"options\":[{\"name\":\"Horário 1\",…}]}"
}
```

`state` is a string of 1 to 65 536 characters (not bytes), room for every option
of a planner. A second save for the same year replaces the first. Any other field is ignored and never stored.

### `DELETE /users/me/planner-state/:year`

Answers `204` with no body, also when nothing was saved for that year.

---

## 9. Exchanges

> **Post-#966 model.** `ExchangeRequest` is an **offer**: exactly one proposed
> move, with `ExchangeOfferStatus` (`OPEN | MATCHED | CANCELLED | EXPIRED`).
> A `ExchangeCycle` is created only when the offer is claimed or assigned
> (`PENDING | ACCEPTED | CANCELLED`); it owns the participants, their moves
> (`ExchangeItem`), the offers that produced it (`ExchangeCycleSource`) and the
> admin decision (`adminState`). Browse (#865), create and detail (#866),
> claim, cancel and accept (#868), direct creation (#867), and related offers
> and email verification (#870) are implemented. The remaining routes are
> finalised by #869 and #871–#874. A `DIRECT` exchange is the one flow whose
> cycle is created together with the offer.

Unified resource for direct, marketplace, and urgent exchanges. `type` is a discriminator on `ExchangeRequest`.

All paths in this section are relative to `/v1`. In production the service is
mounted under `/api` (`PUBLIC_API_PREFIX`), so the public path is
`/api/v1/exchanges`; locally it is `/v1/exchanges`.

| Method   | Path                        | Auth    | Purpose                                        |
| -------- | --------------------------- | ------- | ---------------------------------------------- |
| `GET`    | `/exchanges`                | `?`     | List exchange requests                         |
| `POST`   | `/exchanges`                | `?`     | Create a direct exchange or an offer           |
| `GET`    | `/exchanges/:id`            | `?`     | Single exchange offer                          |
| `DELETE` | `/exchanges/:id`            | `?`     | Cancel the whole offer                         |
| `PUT`    | `/exchanges/:id/message`    | `?`     | Update the message of my URGENT request        |
| `POST`   | `/exchanges/:id/accept`     | `?`     | Accept my side of a claimed exchange           |
| `POST`   | `/exchanges/:id/claim`      | `?`     | Claim a marketplace offer                      |
| `DELETE` | `/exchanges/:id/claim`      | `?`     | Withdraw the claim, reopening the offer        |
| `POST`   | `/exchanges/:id/revalidate` | `?`     | Revalidate request against current enrollments |
| `GET`    | `/exchanges/:id/related`    | session | Related conflicts or compatible offers         |
| `POST`   | `/exchanges/verify`         | public  | Confirm participation from an email link       |

### Enrollment freshness at action time

Before any action that moves an exchange toward accepted, the server re-reads
the participants' class assignments from Sigarra using the service account and
confirms they still hold the classes they give up. This check is the authority;
the stored `Enrollment` rows and the manual schedule refresh are conveniences,
not a guarantee.

The check runs before the write, in the same protected flow, and reads Sigarra
once per participant per action. It applies to:

- creating a `MARKETPLACE` or `URGENT` offer (the creator's `fromClassId`);
- creating a `DIRECT` exchange (both participants' outgoing classes);
- claiming or assigning an offer / materialising a cycle (both participants);
- accepting a cycle or confirming participation from an email link (every
  participant's outgoing classes);
- revalidating a cycle (every participant's outgoing classes);
- approving a cycle as an admin (every move).

If the check cannot confirm the classes, the action is refused and no exchange,
cycle or item is written. For each participant checked before an error or a
successful verdict, the fresh snapshot is applied to cached `Enrollment` rows
through the same conditional automatic-refresh path described for
[`GET /users/me/schedule`](#get-usersmeschedule--response), even when the rows
already match so decisions Sigarra has now shown are marked as seen: the write
uses the sync marker read before the Sigarra fetch, repairs differing rows,
preserves unseen admin decisions for their course units, and stops protecting a
decision once Sigarra shows it. When the class set already matches and no
decision was newly settled, the repair skips rewriting the enrollment rows and
sync marker. Healing runs in participant order and stops at the first Sigarra
failure, so earlier participants may be repaired while later ones are not read.
The server never auto-retries the action or fetches Sigarra a second time; the
client should show the message and let the user refresh and retry. Error
messages are participant-neutral and never expose another participant's class
names or occurrence ids.

| Status | Code                         | Meaning                                                                                                                               |
| ------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `409`  | `exchange-enrollment-stale`  | A participant no longer holds a class the swap expects in Sigarra. Refresh the schedule (`PUT /users/me/schedule/refresh`) and retry. |
| `409`  | `schedule-classes-not-found` | Sigarra returned a class missing from the local catalog; sync the catalog and retry.                                                  |
| `503`  | `sigarra-unavailable`        | Sigarra could not be reached or returned an unusable response; retry once it is available.                                            |

### `GET /exchanges` — query params

Browses other students' marketplace offers. Only `MARKETPLACE` is listable:
`DIRECT` and `URGENT` requests are private to their participants (an `URGENT`
request carries a justification), so they are read through
[`GET /users/me/exchanges`](#get-usersmeexchanges--query-params). As in the legacy
marketplace, the caller's own offers are always left out, and an offer is listed
only when the caller is enrolled in its `toClassId`, since only a student of that
class can take the swap. Admins (`ADMIN`/`SUPERUSER`) skip that second rule and see
every offer.

- `type` — **required**, must be `MARKETPLACE`
- `status` — offer lifecycle: `OPEN` | `MATCHED` | `CANCELLED` | `EXPIRED` (default `OPEN`)
- `occurrence` — keep offers of this occurrence id only
- `courseUnitNameFilter` — comma-separated **occurrence** ids (the legacy name is
  kept for the frontend); an offer is kept when its occurrence is in the list.
  Empty means no filter. Since #966 an offer has exactly one move, so the list is
  matched with OR, not legacy's "every listed unit".
- `classesFilter` — base64 of a JSON list of `[acronym, classNames]` pairs, the
  encoding the marketplace screen sends. An offer whose course unit has a
  listed acronym is kept only when its `fromClass` name is in that acronym's
  list; offers of other acronyms are unaffected. Base64 of `[]` means no filter.
- `page` — positive page number (default `1`)
- `limit` — offers per page, from `1` to `100` (default `10`)

A value outside these shapes — another `type`, a non-numeric id, `page=0`,
`limit=101`, or a `classesFilter` that is not base64 JSON of that shape — answers
`422 validation-error`. Anonymous callers get `401 unauthorized`.

### `GET /exchanges` — response

`{ page: { current, has_next, has_previous }, data }`, newest first (`createdAt`,
then `id`). An offer carries ids only; the card names the classes and the course
unit through [`GET /occurrences/:id/exchange-metadata`](#get-occurrencesidexchange-metadata--response).

```json
{
  "page": { "current": 1, "has_next": true, "has_previous": false },
  "data": [
    {
      "id": "975d5855-723d-4b8d-bd07-9c3975b35ef2",
      "creator": { "id": "202303999", "name": "Diogo Alves" },
      "status": "OPEN",
      "occurrenceId": 586982,
      "occurrenceYear": 2026,
      "fromClassId": 6,
      "toClassId": 5,
      "createdAt": "2026-11-23T16:06:41.910Z"
    }
  ]
}
```

### `POST /exchanges` — body

Creates one offer of type `MARKETPLACE` or `URGENT`. The creator is always the
session user; `userId` is never trusted from the body. Both types carry exactly
**one** proposed move in `items`, which is flattened onto the offer. No
`ExchangeItem` and no `ExchangeCycle` is created — those appear only when the
offer is claimed or assigned (#1002).

Marketplace offer:

```json
{
  "type": "MARKETPLACE",
  "items": [
    {
      "occurrenceId": 586982,
      "occurrenceYear": 2026,
      "fromClassId": 6,
      "toClassId": 5
    }
  ]
}
```

Urgent request, with its justification:

```json
{
  "type": "URGENT",
  "message": "Overlapping mandatory lab",
  "items": [
    {
      "occurrenceId": 586982,
      "occurrenceYear": 2026,
      "fromClassId": 6,
      "toClassId": 5
    }
  ]
}
```

- `type` — **required**, `MARKETPLACE` or `URGENT` here; `DIRECT` has its own
  body, see [`POST /exchanges` with `type: DIRECT`](#post-exchanges-with-type-direct--body).
- `items` — **required**, exactly one move.
  - `occurrenceId` / `occurrenceYear` — the occurrence the move belongs to.
  - `fromClassId` / `toClassId` — the classes the creator leaves and joins.
    They must differ and both must belong to the occurrence.
  - `userId` — optional, for symmetry with direct exchanges. When present it
    must equal the session user; anything else is `403 forbidden`.
- `message` — required for `URGENT` (1–2048 characters); omitted or `null` for
  `MARKETPLACE`.
- `replace` (query, `?replace=true`) — cancel an identical open offer before
  creating the new one. Without it, a duplicate is `409 duplicate-request`.

Creation also requires the occurrence to exist, an `ExchangePeriod` covering
`now`, a fresh Sigarra read confirming the creator still holds `fromClassId`,
and the creator to be enrolled in `fromClassId` locally after that read repairs
any stale cache (see
[enrollment freshness](#enrollment-freshness-at-action-time)). The new offer has
`status = OPEN`.

### `POST /exchanges` — response

`201` with the flat offer. The move lives on the offer, so there is no `items`
array, no cycle, and no `adminState`:

```json
{
  "id": "975d5855-723d-4b8d-bd07-9c3975b35ef2",
  "type": "URGENT",
  "status": "OPEN",
  "message": "Overlapping mandatory lab",
  "createdAt": "2026-11-23T16:06:41.910Z",
  "occurrenceId": 586982,
  "occurrenceYear": 2026,
  "fromClassId": 6,
  "toClassId": 5
}
```

Errors use the standard `{ error, code }` body:

| Status | Code(s)                                                                        |
| ------ | ------------------------------------------------------------------------------ |
| `400`  | `invalid-class`, `exchange-period-closed`, `not-enrolled`                      |
| `401`  | `unauthorized`                                                                 |
| `403`  | `forbidden` (a body `userId` other than the session user)                      |
| `404`  | `not-found` (unknown occurrence)                                               |
| `409`  | `duplicate-request`, `exchange-enrollment-stale`, `schedule-classes-not-found` |
| `422`  | `validation-error` (bad type/body shape, zero or two items, message rules)     |
| `503`  | `sigarra-unavailable`                                                          |

### `POST /exchanges` with `type: DIRECT` — body

Proposes a swap between the session user and one named student. Unlike
`MARKETPLACE` and `URGENT`, the swap is known at creation, so the offer, its
`ExchangeCycle` (`origin = DIRECT`, `status = PENDING`,
`adminState = UNTREATED`), one `ExchangeParticipant` per student and every
`ExchangeItem` are written **in one transaction**: either all of them exist or
none does.

`items` lists **every** move: one per participant per course unit. A
two-student swap over one course unit is two items, over two course units four.
A move without `userId` belongs to the session user.

```json
{
  "type": "DIRECT",
  "items": [
    { "occurrenceId": 586982, "occurrenceYear": 2026, "fromClassId": 6, "toClassId": 5 },
    { "userId": "202303999", "occurrenceId": 586982, "occurrenceYear": 2026, "fromClassId": 5, "toClassId": 6 }
  ]
}
```

- `type` — **required**, `DIRECT`.
- `items` — **required**, 2 to 32 moves (`userId?`, `occurrenceId`,
  `occurrenceYear`, `fromClassId`, `toClassId`).
- `message` — omitted or `null`.
- `replace` (query, `?replace=true`) — cancel an identical pending direct
  exchange **you created** (offer, cycle and items → `CANCELLED`) before
  creating the new one.

Every move is validated against live data, and one failing move rejects the
whole request — no exchange, cycle or item is written, so with two course units
the valid one is not applied either. Stale cached `Enrollment` rows may still
be repaired from the fresh Sigarra read (see
[enrollment freshness](#enrollment-freshness-at-action-time)). The checks, in
order:

1. The moves involve exactly two students, one of them the session user
   (`400 invalid-participants`). Swaps between more students belong to #993.
2. No move leaves and joins the same class (`400 invalid-class`).
3. Every occurrence exists (`404 not-found`).
4. Both classes of every move belong to its occurrence (`400 invalid-class`).
5. The moves are a closed swap per occurrence: every class given up is taken
   by the other student, nobody moves twice in one occurrence
   (`400 invalid-permutation`).
6. Every occurrence involved has an `ExchangePeriod` covering `now`
   (`400 exchange-period-closed`, naming the occurrence).
7. The other student exists (`404 not-found`).
8. Every participant still holds every class they give up in Sigarra
   (`409 exchange-enrollment-stale`, `409 schedule-classes-not-found`,
   `503 sigarra-unavailable`; see
   [enrollment freshness](#enrollment-freshness-at-action-time)). This fresh
   read also repairs stale cached `Enrollment` rows before the local checks.
9. Each student is enrolled in every class they give up (`400 not-enrolled`).
   A class absent both locally and in Sigarra reports this error instead of
   `exchange-enrollment-stale`.
10. Basic overlap check: no student ends up with two lessons of different course
    units at the same time. Lectures (`T`) and optional lessons (`O`) are
    ignored, as in the legacy backend (`400 classes-overlap`).

A pending direct exchange involving the session user with exactly the same
moves (in any order, whoever created it) is a duplicate:
`409 duplicate-request` when the session user created it, or
`409 duplicate-request-by-other-student` when the other student did (the
session user should accept that proposal instead). `replace=true` never cancels
the other student's request.

### `POST /exchanges` with `type: DIRECT` — response

`201` with the offer (`status = MATCHED`, the session user's first move flat on
it), the other student as `targetUserId`, and the cycle with every item:

```json
{
  "id": "1f0c7c2e-5a55-4c1e-9d0b-0d4f3b8a2a10",
  "type": "DIRECT",
  "status": "MATCHED",
  "message": null,
  "occurrenceId": 586982,
  "occurrenceYear": 2026,
  "fromClassId": 6,
  "toClassId": 5,
  "createdAt": "2026-12-13T16:06:41.910Z",
  "targetUserId": "202303999",
  "cycle": {
    "id": "8a1d2f9e-3b7c-4e0a-a6d1-5c2b9f7e4d33",
    "status": "PENDING",
    "adminState": "UNTREATED",
    "origin": "DIRECT",
    "lastValidatedAt": null,
    "createdAt": "2026-12-13T16:06:41.910Z",
    "updatedAt": "2026-12-13T16:06:41.910Z",
    "items": [
      {
        "userId": "202301234",
        "occurrenceId": 586982,
        "occurrenceYear": 2026,
        "fromClassId": 6,
        "toClassId": 5,
        "status": "PENDING",
        "acceptedAt": null,
        "statusReason": null
      },
      {
        "userId": "202303999",
        "occurrenceId": 586982,
        "occurrenceYear": 2026,
        "fromClassId": 5,
        "toClassId": 6,
        "status": "PENDING",
        "acceptedAt": null,
        "statusReason": null
      }
    ]
  }
}
```

Both students then accept with
[`POST /exchanges/:id/accept`](#post-exchangesidaccept): one acceptance covers
all of that student's items, and the cycle becomes `ACCEPTED` only once every
item is. The creator, the recipient or an admin cancels it with
[`DELETE /exchanges/:id`](#delete-exchangesid); a direct exchange has no claim
to withdraw.

| Status | Code(s)                                                                                                                     |
| ------ | --------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `invalid-participants`, `invalid-class`, `invalid-permutation`, `exchange-period-closed`, `not-enrolled`, `classes-overlap` |
| `401`  | `unauthorized`                                                                                                              |
| `404`  | `not-found` (unknown occurrence or student)                                                                                 |
| `409`  | `duplicate-request`, `exchange-enrollment-stale`, `schedule-classes-not-found`                                              |
| `422`  | `validation-error` (fewer than 2 or more than 32 items, a message, bad shape)                                               |
| `503`  | `sigarra-unavailable`                                                                                                       |

### `GET /exchanges/:id`

Authentication is required. A `MARKETPLACE` or `URGENT` offer returns the flat
offer representation. A `DIRECT` exchange returns the same representation as
[`POST /exchanges` with `type: DIRECT`](#post-exchanges-with-type-direct--response):
the flat offer plus `targetUserId` and the `cycle` with every move, so a
participant reloading by id can see the other student and the moves.

- The creator, the target user (`targetUserId`), and admins (`ADMIN`/`SUPERUSER`)
  may read it.
- Any other signed-in caller gets `403 forbidden`, even when the offer is a
  marketplace offer they can browse from `GET /exchanges`.
- An unknown id returns `404 not-found`; an anonymous caller returns
  `401 unauthorized`.

### `PUT /exchanges/:id/message` — body

```json
{
  "message": "Updated justification for the urgent request"
}
```

Only the creator of an `URGENT` offer may update its justification, and only
while the offer is still `OPEN`. Edits are the student's act, exactly as
accepting their side of a swap is: an admin cannot rewrite somebody else's
justification, just as they cannot accept on a student's behalf.

- `message` — **required**, 1–2048 characters. There is no way to clear it:
  omitting it, sending `null`, or sending an empty string answers
  `422 validation-error`.
- The offer must be `URGENT`. A `MARKETPLACE` offer carries no justification, so
  it answers `409 not-urgent`.
- The offer must still be `OPEN`. An offer that is already `MATCHED` is waiting
  for approval, and a `CANCELLED` or `EXPIRED` one is closed; both answer
  `409 offer-not-open`.

The response is the same flat offer as `GET /exchanges/:id`, carrying the new
message. Nothing else changes: the move, the status, the target user and any
cycle stay as they were.

| Status | Code(s)                                                  |
| ------ | -------------------------------------------------------- |
| `401`  | `unauthorized`                                           |
| `403`  | `forbidden` (not the creator, admins included)           |
| `404`  | `not-found`                                              |
| `409`  | `not-urgent`, `offer-not-open`                           |
| `422`  | `validation-error` (missing, empty or over-long message) |

### `POST /exchanges/:id/claim`

Claims an open `MARKETPLACE` offer for the session user. There is no body: the
claimer is always the session user, and their move is the reverse of the
offer's (they leave `toClassId` and join `fromClassId`).

On success the offer gets `targetUserId` = the claimer and `status = MATCHED`,
and a `PENDING` exchange cycle is created for an admin to review. It holds both
participants and both moves, and its `items` start as `PENDING`. Claiming
requires an `ExchangePeriod` covering `now` for the offer's occurrence, a fresh
Sigarra read confirming both participants' classes and repairing stale cached
enrollments, and then the creator to be enrolled in `fromClassId` and the
claimer to be enrolled in `toClassId` locally (see
[enrollment freshness](#enrollment-freshness-at-action-time)). The period is
checked first: once it closes, every claim on a marketplace offer answers
`exchange-period-closed`.

### `POST /exchanges/:id/claim` — response

`201` with the new cycle:

```json
{
  "id": "0c6e2f1a-5b8e-4d0c-9a51-3f1f6a2b7d10",
  "status": "PENDING",
  "adminState": "UNTREATED",
  "origin": "MARKETPLACE",
  "lastValidatedAt": null,
  "createdAt": "2026-11-30T10:00:00.000Z",
  "updatedAt": "2026-11-30T10:00:00.000Z",
  "items": [
    {
      "userId": "up202301234",
      "occurrenceId": 586982,
      "occurrenceYear": 2026,
      "fromClassId": 6,
      "toClassId": 5,
      "status": "PENDING",
      "acceptedAt": null,
      "statusReason": null
    },
    {
      "userId": "up202301235",
      "occurrenceId": 586982,
      "occurrenceYear": 2026,
      "fromClassId": 5,
      "toClassId": 6,
      "status": "PENDING",
      "acceptedAt": null,
      "statusReason": null
    }
  ]
}
```

The cycle carries `lastValidatedAt`, which stays `null` until a successful
[revalidation](#post-exchangesidrevalidate) and is shared by every route that
returns a cycle (claim, accept, revalidate). Each item carries `statusReason`:
`null` while the move is pending or accepted, otherwise the sentence saying why
it was cancelled or invalidated.

Errors use the standard `{ error, code }` body:

| Status | Code(s)                                                                                                                |
| ------ | ---------------------------------------------------------------------------------------------------------------------- |
| `400`  | `exchange-period-closed`, `own-offer`, `not-enrolled` (claimer not in `toClassId`)                                     |
| `401`  | `unauthorized`                                                                                                         |
| `404`  | `not-found` (unknown offer, one that is not a marketplace offer, or a claimer whose account no longer exists)          |
| `409`  | `already-claimed`, `offer-not-open`, `creator-not-enrolled`, `exchange-enrollment-stale`, `schedule-classes-not-found` |
| `503`  | `sigarra-unavailable`                                                                                                  |

### `DELETE /exchanges/:id`

Cancels an offer and the swap it produced, if any. There is no body. The
creator or an admin may cancel any offer; the recipient of a `DIRECT` exchange
may also cancel (decline) it. A claimer/assignee of a `MARKETPLACE` or `URGENT`
offer gets `403`. No row is deleted: everything ends with a `CANCELLED` status.

| Offer state                                           | Result                                                  |
| ----------------------------------------------------- | ------------------------------------------------------- |
| `OPEN`                                                | offer → `CANCELLED`                                     |
| `MATCHED`, cycle `PENDING`                            | cycle and every item → `CANCELLED`; offer → `CANCELLED` |
| `MATCHED`, cycle `ACCEPTED` or `adminState` `TREATED` | `409 cycle-accepted`                                    |
| `CANCELLED` / `EXPIRED`                               | `409 offer-closed`                                      |

Each cancelled item gets a `statusReason`: `Cancelled by the offer creator`,
`Cancelled by the direct exchange recipient` or `Cancelled by an admin`.

### `DELETE /exchanges/:id` — response

`200` with the offer, in the same shape as `GET /exchanges/:id`:

```json
{
  "id": "6f1c2a4e-1b7d-4d2a-9f0e-2c5b8a7d3e11",
  "type": "MARKETPLACE",
  "status": "CANCELLED",
  "message": null,
  "occurrenceId": 586982,
  "occurrenceYear": 2026,
  "fromClassId": 6,
  "toClassId": 5,
  "createdAt": "2026-11-29T10:00:00.000Z"
}
```

| Status | Code(s)                                                                  |
| ------ | ------------------------------------------------------------------------ |
| `401`  | `unauthorized`                                                           |
| `403`  | `forbidden` (not the creator, the direct exchange recipient or an admin) |
| `404`  | `not-found`                                                              |
| `409`  | `offer-closed`, `cycle-accepted`                                         |

### `DELETE /exchanges/:id/claim`

Withdraws the claim (or assignment) on an offer: the swap it produced is
cancelled and the offer goes back to `OPEN` with `targetUserId = null`, so it
can be claimed again while its exchange period is open. There is no body. The
claimer, the creator or an admin may withdraw; anyone else gets `403`. No row
is deleted: the old cycle and its items stay as `CANCELLED`. To cancel the
offer itself, use [`DELETE /exchanges/:id`](#delete-exchangesid).

| Offer state                                           | Result                                             |
| ----------------------------------------------------- | -------------------------------------------------- |
| `DIRECT` (any state)                                  | `409 direct-exchange` (cancel it instead)          |
| `MATCHED`, cycle `PENDING`                            | cycle and every item → `CANCELLED`; offer → `OPEN` |
| `MATCHED`, cycle `ACCEPTED` or `adminState` `TREATED` | `409 cycle-accepted`                               |
| `OPEN` / `CANCELLED` / `EXPIRED`                      | `409 no-pending-cycle`                             |

A direct exchange has no claim: its creator, target or an admin gets
`409 direct-exchange`, and anyone else still gets `403`. For the other offer
types, `no-pending-cycle` is checked before who is asking, so a claimer who
withdraws twice gets `409` the second time, not `403`.

Each cancelled item gets a `statusReason`: `Claim withdrawn by the claimer`,
`Claim rejected by the offer creator` or `Claim withdrawn by an admin`.

If the claim is withdrawn or replaced by another request while this one runs,
it answers `409 claim-changed` and changes nothing, so a claimer who was just
replaced cannot cancel the new claimer's swap.

### `DELETE /exchanges/:id/claim` — response

`200` with the offer, in the same shape as `GET /exchanges/:id`, now `OPEN`.

| Status | Code(s)                                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `401`  | `unauthorized`                                                                                                                 |
| `403`  | `forbidden` (not the claimer, the creator or an admin)                                                                         |
| `404`  | `not-found`                                                                                                                    |
| `409`  | `claim-changed`, `no-pending-cycle`, `cycle-accepted`, `direct-exchange` (a `DIRECT` exchange has no claim; cancel it instead) |

### `POST /exchanges/:id/accept`

Accepts the caller's side of the swap the offer produced. There is no body. The
optional `cycleId` query parameter names the swap to accept; if another claim has
replaced it, the route answers `409 claim-changed` and changes nothing. The
acceptance is always bound to the cycle whose enrollments were checked, so a
replacement during the check answers `409 claim-changed` even without a
`cycleId`. Only the creator or the claimer/assignee may accept; admins cannot
accept on a student's behalf. This is checked against the current swap before
`cycleId`, so a claimer who was replaced by another student gets `403`.

One acceptance covers all of the caller's moves: it sets `acceptedAt` on their
`ExchangeParticipant` row and sets their items to `ACCEPTED` with the same
timestamp. The cycle's status is then derived from its items: it becomes
`ACCEPTED` only once every item is `ACCEPTED` and stays `PENDING` until then.
Accepting again answers `200` with the cycle unchanged. Before writing a pending
acceptance, the server confirms every participant still holds the class they
give up in a fresh Sigarra read (see
[enrollment freshness](#enrollment-freshness-at-action-time)); a failure leaves
the cycle untouched. A retry after the caller already accepted, or a cycle that
is already `ACCEPTED` or `TREATED`, skips the Sigarra check so the unchanged
cycle is still returned when Sigarra is unavailable.

### `POST /exchanges/:id/accept` — response

`200` with the cycle, in the same shape as the claim response. After the first
of two participants accepts:

```json
{
  "id": "0c6e2f1a-5b8e-4d0c-9a51-3f1f6a2b7d10",
  "status": "PENDING",
  "adminState": "UNTREATED",
  "origin": "MARKETPLACE",
  "lastValidatedAt": null,
  "createdAt": "2026-11-30T10:00:00.000Z",
  "updatedAt": "2026-11-30T10:00:00.000Z",
  "items": [
    {
      "userId": "up202301234",
      "occurrenceId": 586982,
      "occurrenceYear": 2026,
      "fromClassId": 6,
      "toClassId": 5,
      "status": "ACCEPTED",
      "acceptedAt": "2026-12-01T10:00:00.000Z",
      "statusReason": null
    },
    {
      "userId": "up202301235",
      "occurrenceId": 586982,
      "occurrenceYear": 2026,
      "fromClassId": 5,
      "toClassId": 6,
      "status": "PENDING",
      "acceptedAt": null,
      "statusReason": null
    }
  ]
}
```

| Status | Code(s)                                                                                                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `401`  | `unauthorized`                                                                                                                                                                             |
| `403`  | `forbidden` (not a participant)                                                                                                                                                            |
| `404`  | `not-found`                                                                                                                                                                                |
| `409`  | `no-pending-cycle` (the offer was never claimed, or its swap was cancelled), `claim-changed` (another claim replaced `cycleId`), `exchange-enrollment-stale`, `schedule-classes-not-found` |
| `503`  | `sigarra-unavailable`                                                                                                                                                                      |

### `GET /exchanges/:id/related`

Lists visible `OPEN` offers in the same occurrence and academic year that share
at least one of the reference offer's classes. The reference offer itself is
excluded. A move in the exact opposite direction has `relation: "compatible"`.
Any other move that shares a class has `relation: "conflicting"`.

The caller can use their own offers, offers addressed to them, or marketplace
offers whose destination class they are enrolled in. The same visibility rules
apply to results. Admins can read all offer types. The cards omit justifications
and cycle details.

The response uses the marketplace `{ page, data }` shape and adds `type` and
`relation` to each card. Results are ordered newest first by `createdAt` and
`id`. Query parameters are `page` (default `1`) and `limit` (default `10`,
maximum `100`).

| Status | Code               |
| ------ | ------------------ |
| `401`  | `unauthorized`     |
| `403`  | `forbidden`        |
| `404`  | `not-found`        |
| `422`  | `validation-error` |

### `POST /exchanges/verify`

Confirms the email recipient's participation in the cycle. The link token is
the credential. Send it as JSON `{ "token": "…" }`. The route is public. A successful
confirmation returns `200 { "verified": true }` and sets the recipient's
pending items to `ACCEPTED` with the same timestamp as their participant row.
The cycle becomes `ACCEPTED` when every item has been accepted.

The link issuer generates a token for the recipient and deadline and stores
its digest on `ExchangeParticipant.verificationTokenHash` before delivery. Each
participant has one current link per cycle. A resend replaces only that
participant’s link, and the replaced link returns `404 verification-token-not-found`.
The verification page reads the credential from the email URL fragment
(`/exchange/verify#<token>`) and posts it in the body. Issuance and delivery are separate from redemption.

A current link returns `409 verification-token-used` if its recipient already
accepted, including through their session, even after expiry or cancellation.
A replay leaves timestamps and statuses unchanged.

Before confirming a current link, the server checks that every participant still
holds the class they give up in a fresh Sigarra read (see
[enrollment freshness](#enrollment-freshness-at-action-time)). A freshness
failure leaves the link unused and writes no verification or participation rows
(stale cached `Enrollment` rows may still be repaired).

An expired link also returns `exchangeId`, the offer behind the cycle, and
`cycleId`, the swap the link was sent for. Pass both to
[`POST /exchanges/:id/revalidate`](#post-exchangesidrevalidate) and then
[`POST /exchanges/:id/accept`](#post-exchangesidaccept), which require a session. A cancelled swap answers `409 verification-cycle-unavailable` even
after the link expires, because there is nothing left to revalidate. No other
error includes these ids:

```json
{
  "error": "The exchange verification token has expired",
  "code": "verification-token-expired",
  "exchangeId": "975d5855-723d-4b8d-bd07-9c3975b35ef2",
  "cycleId": "0c6e2f1a-5b8e-4d0c-9a51-3f1f6a2b7d10"
}
```

| Status | Code                             |
| ------ | -------------------------------- |
| `404`  | `verification-token-not-found`   |
| `409`  | `verification-token-used`        |
| `409`  | `verification-cycle-unavailable` |
| `409`  | `exchange-enrollment-stale`      |
| `409`  | `schedule-classes-not-found`     |
| `410`  | `verification-token-expired`     |
| `422`  | `validation-error`               |
| `503`  | `sigarra-unavailable`            |

### `POST /exchanges/:id/revalidate`

Re-checks the swap that a claimed offer (or an admin assignment) materialised
against the participants' **current enrollments**. There is no body. The optional
`cycleId` query parameter works as in [accept](#post-exchangesidaccept), including
the `403` for a claimer who was replaced by another student.

`:id` is the **offer** id even though the check is cycle-level: an offer that
was never claimed has no swap to validate. The participants (creator and
claimer/assignee) and admins (`ADMIN`/`SUPERUSER`) may call it; anyone else gets
`403`. The verdict serves both audiences: the student UI warns before an admin
reviews the swap, and the admin panel re-checks before approving it.

Before reading the stored enrollments, revalidation confirms every participant
still holds their outgoing class in a fresh Sigarra read (see
[enrollment freshness](#enrollment-freshness-at-action-time)). A confirmed stale
move is fed into the invalidation path below: every confirmed stale move becomes
`INVALID`, the cycle and offer are cancelled, and the response is `200` with
`valid: false`. If
the freshness check cannot complete (`409 schedule-classes-not-found` or
`503 sigarra-unavailable`), no cycle or offer row is written and they stay as
they were (stale cached `Enrollment` rows may still be repaired, see
[enrollment freshness](#enrollment-freshness-at-action-time)).

The check runs per item: is the item's user still enrolled in the class the move
gives up (`fromClassId`)? The class the move takes (`toClassId`) is not
re-checked, because nobody holds it yet.

- **Every item still holds its class** → the swap is valid. `lastValidatedAt` is
  set to the instant of the check; the offer, the cycle and every item keep
  their status, and acceptances already recorded are untouched.
- **Any item no longer holds its class** → that item becomes `INVALID` with a
  `statusReason`, every other item becomes `CANCELLED` (an `acceptedAt` already
  recorded stays as history), the cycle becomes `CANCELLED` and so does the
  offer. The swap cannot be approved or accepted anymore; a new offer is needed.
  No row is deleted.

Revalidation decides whether the swap can still be executed, never whether it is
a good idea. Timetable clashes are reported, not enforced — see `conflicts`
below.

#### `POST /exchanges/:id/revalidate` — response

`200` with the verdict and the cycle — the cycle in the same shape the claim and
accept routes return, wrapped with `valid` and `conflicts`:

```json
{
  "valid": true,
  "conflicts": [],
  "cycle": {
    "id": "0c6e2f1a-5b8e-4d0c-9a51-3f1f6a2b7d10",
    "status": "PENDING",
    "adminState": "UNTREATED",
    "origin": "MARKETPLACE",
    "lastValidatedAt": "2026-12-11T10:00:00.000Z",
    "createdAt": "2026-11-30T10:00:00.000Z",
    "updatedAt": "2026-11-30T10:00:00.000Z",
    "items": [
      {
        "userId": "up202301234",
        "occurrenceId": 586982,
        "occurrenceYear": 2026,
        "fromClassId": 6,
        "toClassId": 5,
        "status": "PENDING",
        "acceptedAt": null,
        "statusReason": null
      },
      {
        "userId": "up202301235",
        "occurrenceId": 586982,
        "occurrenceYear": 2026,
        "fromClassId": 5,
        "toClassId": 6,
        "status": "PENDING",
        "acceptedAt": null,
        "statusReason": null
      }
    ]
  }
}
```

When a move can no longer be executed, `valid` is `false`, `conflicts` is empty
(the swap is being cancelled, so its timetable footprint no longer matters) and
the cycle shows why:

```json
{
  "valid": false,
  "conflicts": [],
  "cycle": {
    "id": "0c6e2f1a-5b8e-4d0c-9a51-3f1f6a2b7d10",
    "status": "CANCELLED",
    "adminState": "UNTREATED",
    "origin": "MARKETPLACE",
    "lastValidatedAt": null,
    "createdAt": "2026-11-30T10:00:00.000Z",
    "updatedAt": "2026-12-11T10:00:00.000Z",
    "items": [
      {
        "userId": "up202301234",
        "occurrenceId": 586982,
        "occurrenceYear": 2026,
        "fromClassId": 6,
        "toClassId": 5,
        "status": "INVALID",
        "acceptedAt": null,
        "statusReason": "Participant is no longer enrolled in the class they give up"
      },
      {
        "userId": "up202301235",
        "occurrenceId": 586982,
        "occurrenceYear": 2026,
        "fromClassId": 5,
        "toClassId": 6,
        "status": "CANCELLED",
        "acceptedAt": null,
        "statusReason": "Cycle cancelled because a move became invalid"
      }
    ]
  }
}
```

`lastValidatedAt` is not bumped when the swap is invalid, so it keeps whatever a
previous successful check recorded (`null` when the swap was never valid).

#### What `conflicts` contains

`conflicts` lists the timetable clashes the swap would create for each
participant, computed from the **resulting** timetable after every move of the
swap is applied: the classes the student keeps plus every destination class
(`toClassId`). Classes the student gives up (`fromClassId`) are excluded, so a
multi-course-unit direct swap does not report a destination against an outgoing
class. A pair is reported when both lessons are on the same `dayOfWeek` and
their intervals intersect (`start < otherEnd && otherStart < end`). Pairs from
the same occurrence are skipped, because that is the same course unit and its
shared lecture is not a clash the student chooses.

```json
{
  "userId": "up202301234",
  "taken": {
    "id": 901,
    "lessonType": "TP",
    "dayOfWeek": 2,
    "startMinute": 570,
    "durationMin": 90,
    "location": "B108",
    "professors": [{ "id": 123, "acronym": "AS", "name": "Ana Silva" }]
  },
  "held": {
    "id": 902,
    "lessonType": "TP",
    "dayOfWeek": 2,
    "startMinute": 630,
    "durationMin": 120,
    "location": "B201",
    "professors": [{ "id": 456, "acronym": "MC", "name": "Miguel Costa" }]
  },
  "heldOccurrenceId": 586990,
  "heldOccurrenceYear": 2026,
  "heldClassId": 512,
  "heldClassName": "1LEIC02"
}
```

`taken` and `held` use the slot shape of
[`GET /occurrences/:id/slots`](#get-occurrencesidslots--query-params-and-response);
the `held*` fields name the other course unit and class.

Every intersecting pair is reported — lectures (`T`) and optional lessons (`O`)
included — because severity is a presentation policy: the planner's
`VITE_APP_T_CLASS_CONFLICTS` decides whether a lecture clash counts. Conflicts
therefore never change `valid` and never cancel a swap: a valid revalidation
with a non-empty `conflicts` answers `200` and leaves every status untouched.
The student UI and the admin panel each decide what to show and what to block.

Errors use the standard `{ error, code }` body:

| Status | Code(s)                                                                                                                                                                                                                    |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `401`  | `unauthorized`                                                                                                                                                                                                             |
| `403`  | `forbidden` (not a participant; admins may revalidate)                                                                                                                                                                     |
| `404`  | `not-found`                                                                                                                                                                                                                |
| `409`  | `no-pending-cycle` (never claimed, or the swap was already cancelled), `claim-changed` (another claim replaced `cycleId`), `cycle-accepted` (everyone already accepted or an admin approved), `schedule-classes-not-found` |
| `503`  | `sigarra-unavailable`                                                                                                                                                                                                      |

Revalidating again after a cancellation answers `no-pending-cycle`; an accepted
or admin-approved swap can no longer be invalidated and answers `cycle-accepted`.

Legacy mapping:

- `GET /exchange/marketplace/` → `GET /exchanges?type=MARKETPLACE`
- `POST /exchange/marketplace/` → `POST /exchanges` with `type: MARKETPLACE`
- `POST /exchange/direct/` → `POST /exchanges` with `type: DIRECT`
- `POST /exchange/urgent/` → `POST /exchanges` with `type: URGENT`
- `GET /exchange/direct/<int:id>` → `GET /exchanges/:id`
- `PUT /exchange/direct/<int:id>` → `POST /exchanges/:id/accept`
- `PUT /exchange/<str:request_type>/<int:id>/cancel/` → `DELETE /exchanges/:id`
- `POST /exchange/related/` → `GET /exchanges/:id/related`
- `POST /exchange/verify/<str:token>` → `POST /exchanges/verify`
- `POST /exchange/<int:exchange_id>/revalidate/` → `POST /exchanges/:id/revalidate`
- `GET /exchange/direct/validate/<int:id>` → `POST /exchanges/:id/revalidate`

---

## 10. Admin exchange operations

All paths are relative to `/v1`. Every route requires an authenticated `ADMIN`
or `SUPERUSER`; anonymous callers get `401 unauthorized` and a signed-in `USER`
gets `403 forbidden`. Effective scope for an `ADMIN` comes from `AdminOccurrence`
rows plus every occurrence of each course in `AdminCourse`; an occurrence is
matched by both `id` and `year`. A `SUPERUSER` is unrestricted and sees every
offer and occurrence even with no scope rows. The read endpoints answer with
empty data when an `ADMIN` has no scope. A decision must cover the offer's
occurrence and every occurrence in its cycle's moves; any occurrence outside
the admin's scope answers `403 forbidden`. Assignment checks the offer's
occurrence.

> **Post-#966 model.** `ExchangeRequest` is an **offer** and carries
> `ExchangeOfferStatus` (`OPEN | MATCHED | CANCELLED | EXPIRED`). A claimed or
> assigned offer owns an `ExchangeCycle`, which owns the `ExchangeItem` moves
> and the `adminState` decision. An unclaimed offer has no cycle and therefore
> no admin state.

| Method | Path                                        | Auth  | Purpose                              |
| ------ | ------------------------------------------- | ----- | ------------------------------------ |
| `GET`  | `/admin/exchanges`                          | admin | Scoped list of exchange offers       |
| `GET`  | `/admin/exchanges/statistics`               | admin | Dashboard statistics                 |
| `GET`  | `/admin/exchanges/marketplace`              | admin | Scoped marketplace admin view        |
| `POST` | `/admin/exchanges/:id/accept`               | admin | Approve a pending cycle              |
| `POST` | `/admin/exchanges/:id/reject`               | admin | Reject a pending cycle               |
| `POST` | `/admin/exchanges/:id/awaiting-information` | admin | Mark a cycle as awaiting information |
| `POST` | `/admin/exchanges/:id/assign`               | admin | Assign an URGENT offer to a student  |

### `GET /admin/exchanges` — query params

- `type` — `DIRECT` | `MARKETPLACE` | `URGENT`
- `status` — offer lifecycle: `OPEN` | `MATCHED` | `CANCELLED` | `EXPIRED`
- `adminState` — `UNTREATED` | `TREATED` | `REJECTED` | `AWAITING_INFORMATION`;
  an offer without a cycle has no admin state and is excluded by this filter
- `page` — positive page number (default `1`)
- `page_size` — rows per page, `1`–`100` (default `20`)
- `activeCourse` — keep offers of this course id
- `activeCurricularYear` — keep offers of this curricular year
- `activeStates` — case-insensitive, comma-separated admin states; unknown
  values answer `400 invalid-active-states` instead of matching nothing

A value outside a schema shape answers `422 validation-error`.

### `GET /admin/exchanges` — response

```json
{
  "requests": [
    {
      "id": "975d5855-723d-4b8d-bd07-9c3975b35ef2",
      "creatorId": "202303999",
      "creatorName": "Diogo Alves",
      "targetUserId": "202304123",
      "type": "URGENT",
      "status": "MATCHED",
      "message": "Overlapping mandatory lab",
      "occurrenceId": 586982,
      "occurrenceYear": 2026,
      "fromClassId": 6,
      "toClassId": 5,
      "createdAt": "2026-11-23T16:06:41.910Z",
      "updatedAt": "2026-11-24T09:12:00.000Z",
      "cycle": {
        "id": "0c8d4e1c-7f36-4cb5-b0d6-5b0a8e7e1234",
        "status": "PENDING",
        "adminState": "UNTREATED",
        "origin": "URGENT",
        "itemCount": 2,
        "acceptedItemCount": 0,
        "invalidItemCount": 0,
        "lastValidatedAt": null,
        "createdAt": "2026-11-24T09:12:00.000Z",
        "updatedAt": "2026-11-24T09:12:00.000Z"
      }
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "totalPages": 1
}
```

`cycle` is `null` until the offer is claimed or assigned. `itemCount` is the
number of moves in the cycle; `acceptedItemCount` and `invalidItemCount` count
`ExchangeItem` rows in `ACCEPTED` and `INVALID`. Dates are ISO strings. Results
are newest first (`createdAt`, then `id`); `totalPages` is `0` when no offers
match the filters.

### `GET /admin/exchanges/statistics` — response

```json
{
  "total": 12,
  "pending": 6,
  "byType": { "DIRECT": 2, "MARKETPLACE": 8, "URGENT": 2 },
  "byAdminState": { "UNTREATED": 4, "TREATED": 3, "REJECTED": 1, "AWAITING_INFORMATION": 2 }
}
```

`total` and `byType` count every scoped offer. `byAdminState` counts only
offers that have a cycle, so its values can sum to less than `total`: an `OPEN`
offer is still awaiting a claim or assignment and has no decision to count.
`pending` counts the offers still awaiting an admin decision: unclaimed `OPEN`
offers and offers with a live (`PENDING` or `ACCEPTED`) cycle in
`UNTREATED` or `AWAITING_INFORMATION`. Cancelled and expired offers are
excluded.

### `GET /admin/exchanges/marketplace` — query params and response

The scoped counterpart of `GET /exchanges`. It lists only `MARKETPLACE` offers
inside the admin's scope; `status` is optional and omitting it includes all
offer statuses. `page`, `page_size`, `activeCourse`, `activeCurricularYear` and
`activeStates` behave as on `GET /admin/exchanges`.

```json
{
  "offers": [
    {
      "id": "975d5855-723d-4b8d-bd07-9c3975b35ef2",
      "creatorId": "202303999",
      "creatorName": "Diogo Alves",
      "targetUserId": null,
      "status": "OPEN",
      "adminState": null,
      "occurrenceId": 586982,
      "occurrenceYear": 2026,
      "fromClassId": 6,
      "toClassId": 5,
      "createdAt": "2026-11-23T16:06:41.910Z"
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "totalPages": 1
}
```

There is no `type` field because every row is a marketplace offer. `adminState`
is `null` until the offer has a cycle.

### `POST /admin/exchanges/:id/accept` and the other decisions

These routes take no body but require the reviewed cycle as the `cycleId` query
parameter (`?cycleId=<cycle id>`); a different live cycle answers
`409 claim-changed`. The `:id` is an **offer** id; the decision is recorded on
that offer's cycle. All three answer `200` with the full cycle in the
[`POST /exchanges/:id/claim` response shape](#post-exchangesidclaim--response).

- `accept` first confirms every move against a fresh Sigarra read (see
  [enrollment freshness](#enrollment-freshness-at-action-time)), then revalidates
  every move against the participants' current `fromClass` enrollments. It is
  all-or-nothing for the decision: if any move no longer holds or freshness
  cannot be confirmed, no cycle, item or exchange-enrollment change is written
  (stale cached `Enrollment` rows may still be repaired by freshness). On
  success it moves every participant's `Enrollment` rows and sets the cycle's
  `adminState` to `TREATED`.
- `reject` sets `adminState` to `REJECTED`; `awaiting-information` sets it to
  `AWAITING_INFORMATION`. Both are state-only: they write no enrollments and
  change no `ExchangeItem` rows.
- `TREATED` and `REJECTED` are final. `AWAITING_INFORMATION` can be decided
  again. An offer with no live cycle is not decidable.

| Status | Code                         | Meaning                                                                    |
| ------ | ---------------------------- | -------------------------------------------------------------------------- |
| `401`  | `unauthorized`               | No valid session                                                           |
| `403`  | `forbidden`                  | Signed-in non-admin, or offer outside the admin's scope                    |
| `404`  | `not-found`                  | No such offer                                                              |
| `409`  | `admin-state-final`          | The cycle is already `TREATED` or `REJECTED`                               |
| `409`  | `no-pending-cycle`           | The offer has no live cycle (unclaimed or cancelled)                       |
| `409`  | `claim-changed`              | The live cycle differs from the reviewed `cycleId` (claim replaced)        |
| `409`  | `invalid-items`              | Revalidation failed; the message names the moves that no longer hold       |
| `409`  | `exchange-enrollment-stale`  | Accept only: a participant no longer holds their class in Sigarra          |
| `409`  | `schedule-classes-not-found` | Accept only: a fresh Sigarra class is missing from the local catalog       |
| `422`  | `validation-error`           | Malformed `:id` or missing/empty `cycleId`                                 |
| `503`  | `sigarra-unavailable`        | Accept only: Sigarra could not be reached or returned an unusable response |

### `POST /admin/exchanges/:id/assign` — body and response

Assigns an in-scope `URGENT` offer to a student. The offer must still be `OPEN`;
the student must exist, must not be the offer's creator, and must be enrolled in
the class the offer asks for. The creator must still hold the class they offer
to leave. Both participants' classes are confirmed against a fresh Sigarra read
before the cycle is created (see
[enrollment freshness](#enrollment-freshness-at-action-time)).

```json
{ "studentId": "202304123" }
```

The admin layer only validates scope and assignability. Cycle creation is
delegated to the same `createMaterialiseCycle` use case a marketplace claim
uses, with `origin: URGENT`: the offer becomes `MATCHED`, its `targetUserId` is
the assigned student, and the new `PENDING` cycle is returned as `201` in the
[claim response shape](#post-exchangesidclaim--response). No cycle or enrollment
is written on any failure.

| Status | Code                         | Meaning                                                       |
| ------ | ---------------------------- | ------------------------------------------------------------- |
| `401`  | `unauthorized`               | No valid session                                              |
| `403`  | `forbidden`                  | Signed-in non-admin, or offer outside the admin's scope       |
| `404`  | `not-found`                  | No such offer, or no such student                             |
| `409`  | `not-urgent`                 | The offer is not of type `URGENT`                             |
| `409`  | `already-claimed`            | The offer has already been claimed or assigned                |
| `409`  | `offer-not-open`             | The offer is no longer `OPEN`                                 |
| `409`  | `creator-not-enrolled`       | The creator no longer holds the class they offered            |
| `409`  | `exchange-enrollment-stale`  | A participant no longer holds their class in Sigarra          |
| `409`  | `schedule-classes-not-found` | A fresh Sigarra class is missing from the local catalog       |
| `400`  | `own-offer`                  | `studentId` is the offer's creator                            |
| `400`  | `not-enrolled`               | The student is not enrolled in the class the offer asks for   |
| `400`  | `invalid-permutation`        | The two moves are not a valid exchange                        |
| `422`  | `validation-error`           | Missing `studentId`, or malformed `:id`                       |
| `503`  | `sigarra-unavailable`        | Sigarra could not be reached or returned an unusable response |

Legacy mapping:

- `GET /exchange/direct/?page=&page_size=` → `GET /admin/exchanges?type=DIRECT&page=&page_size=`
- `GET /exchange/urgent/?page=&page_size=` → `GET /admin/exchanges?type=URGENT&page=&page_size=`
- `GET /exchange/admin/marketplace?page=&page_size=` → `GET /admin/exchanges/marketplace?page=&page_size=`
- `GET /exchange/admin/statistics/` → `GET /admin/exchanges/statistics`
- `PUT /exchange/admin/request/<str:request_type>/<int:id>/accept/` → `POST /admin/exchanges/:id/accept`
- `PUT /exchange/admin/request/<str:request_type>/<int:id>/reject/` → `POST /admin/exchanges/:id/reject`
- `PUT /exchange/admin/request/<str:request_type>/<int:id>/awaiting-information/` → `POST /admin/exchanges/:id/awaiting-information`
- Assignment has no legacy endpoint; admins previously resolved urgent offers outside TTS.

---

## 11. Enrollment requests

| Method   | Path                                                             | Auth  | Purpose                          |
| -------- | ---------------------------------------------------------------- | ----- | -------------------------------- |
| `GET`    | `/enrollment-requests`                                           | `?`   | My enrollment requests           |
| `POST`   | `/enrollment-requests`                                           | `?`   | Submit enrollment / drop request |
| `GET`    | `/enrollment-requests/:id`                                       | `?`   | Request detail                   |
| `DELETE` | `/enrollment-requests/:id`                                       | `?`   | Withdraw the whole request       |
| `DELETE` | `/enrollment-requests/:id/options/:occurrenceId/:occurrenceYear` | `?`   | Cancel one waiting option        |
| `GET`    | `/admin/enrollment-requests`                                     | admin | Admin list                       |
| `POST`   | `/admin/enrollment-requests/:id/accept`                          | admin | Approve                          |
| `POST`   | `/admin/enrollment-requests/:id/reject`                          | admin | Reject                           |

The five `/enrollment-requests` routes require a session (`401 unauthorized`
otherwise) and are scoped to the session user. The three admin routes require
an authenticated `ADMIN` or `SUPERUSER` account and are scoped to the
occurrences in the admin's effective scope: direct `AdminOccurrence` rows plus
every occurrence of each course in their `AdminCourse` rows. A `SUPERUSER` is
unrestricted.

### Response shape

List responses return an array of request objects (`[]` when the student has
no requests). Detail and create responses return one request object. Each
option carries the occurrence `(id, year, semester)` triple and the course-unit
fields the UI renders; `enrolling: true` adds the occurrence and `false` drops
it. Every option also carries its own `adminState`, and the request carries
`status` and `adminState`:

- Per-option `adminState`: `UNTREATED` (waiting for an admin), `TREATED`
  (accepted), `REJECTED` (rejected) or `CANCELLED` (withdrawn by the student
  before any decision).
- Request `status` (the outcome): `PENDING`, `ACCEPTED`, `REJECTED`,
  `PARTIALLY_ACCEPTED` or `CANCELLED`.
- Request `adminState` (progress, not outcome): `UNTREATED` while nothing was
  decided, `PARTIALLY_TREATED` while some options wait after an admin decided
  at least one, `TREATED` once an admin handled every option, whichever way. If
  every option is withdrawn by the student before any admin decision, the
  request is `CANCELLED` with `adminState` left unchanged (usually `UNTREATED`),
  not `TREATED`.

```json
{
  "id": "3f2c8f04-6d6a-4a7f-9e0d-0d9f0a2b1c33",
  "status": "PENDING",
  "adminState": "UNTREATED",
  "createdAt": "2026-02-01T10:00:00.000Z",
  "updatedAt": "2026-02-01T10:00:00.000Z",
  "options": [
    {
      "occurrence": {
        "id": 123,
        "year": 2025,
        "semester": 1,
        "courseUnit": {
          "id": 42,
          "acronym": "BD",
          "name": "Bases de Dados"
        }
      },
      "enrolling": true,
      "adminState": "UNTREATED"
    },
    {
      "occurrence": {
        "id": 124,
        "year": 2025,
        "semester": 2,
        "courseUnit": {
          "id": 43,
          "acronym": "COMP",
          "name": "Computação"
        }
      },
      "enrolling": false,
      "adminState": "UNTREATED"
    }
  ]
}
```

### `GET /enrollment-requests`

Returns only the session user's requests, newest `createdAt` first. Cancelled
requests are included; no requests is an empty list, not a `404`.

### `POST /enrollment-requests` — body

```json
{
  "options": [
    { "occurrenceId": 123, "occurrenceYear": 2025, "enrolling": true },
    { "occurrenceId": 124, "occurrenceYear": 2025, "enrolling": false }
  ]
}
```

At least one option and at most 20 are required; an empty array or more than 20
fails schema validation with `422 validation-error`. Creation is all-or-nothing
and answers `201` with the created request on success. It is rejected when:

| Status | Code                           | Meaning                                                                 |
| ------ | ------------------------------ | ----------------------------------------------------------------------- |
| `400`  | `duplicate-enrollment-option`  | The same `(occurrenceId, occurrenceYear)` appears twice in the payload. |
| `400`  | `duplicate-enrollment-request` | A non-cancelled request has an `UNTREATED` option for that occurrence.  |
| `400`  | `exchange-period-closed`       | No exchange period of that occurrence is open now.                      |
| `400`  | `already-enrolled`             | An `enrolling: true` option targets an occurrence I am enrolled in.     |
| `404`  | `occurrence-not-found`         | The `(occurrenceId, occurrenceYear)` pair does not exist.               |

The duplicate rule is per occurrence and ignores `enrolling`: a live enroll and
a live drop option for the same occurrence cannot coexist. Only options that
still wait for a decision (`UNTREATED`) on a non-cancelled request count, so a
withdrawn or already-decided option frees the occurrence for a new request (for
example a drop after an enrollment was accepted). A `drop` option does not
require an existing enrollment, matching the legacy behavior.

### `GET /enrollment-requests/:id`

Returns one request. An unknown id answers `404 enrollment-request-not-found`;
another student's request answers `403 forbidden`.

### `DELETE /enrollment-requests/:id`

Withdraws a `PENDING` request in which no admin decision was made: every `UNTREATED`
option becomes `CANCELLED` and the request `status` becomes `CANCELLED`. It does
not delete the row. A successful withdrawal answers `204` with no body. An
unknown id answers `404 enrollment-request-not-found`, another student's request
answers `403 forbidden`, and a request that is already `ACCEPTED`, `REJECTED`,
`PARTIALLY_ACCEPTED` or `CANCELLED` answers `409 enrollment-request-not-pending`.
When an admin already decided at least one option (`TREATED` or `REJECTED`), the
whole request cannot be called "cancelled" anymore: the answer is
`409 enrollment-request-partially-decided` and the student must cancel the
remaining options one by one. Options the student already `CANCELLED` are not
admin decisions, so a pending request with only `CANCELLED` and `UNTREATED`
options can still be withdrawn.

### `DELETE /enrollment-requests/:id/options/:occurrenceId/:occurrenceYear`

Cancels one option of a `PENDING` request, addressed by its occurrence
`(occurrenceId, occurrenceYear)` pair. Only an `UNTREATED` option can be
cancelled: `TREATED`, `REJECTED` and `CANCELLED` are final, and an applied
enrollment is never undone by this call. No enrollment is written, because a
waiting option never created one. A request that is not `PENDING` (or whose
`adminState` is final) answers `409 enrollment-request-not-pending` before the
option state is checked. The request is recomputed from its options, so
cancelling the last waiting option closes the request: it becomes `CANCELLED`
only if every option was cancelled, otherwise earlier admin decisions determine
the resulting `status` (`ACCEPTED`, `REJECTED` or `PARTIALLY_ACCEPTED`).
Cancelling one of several options that still wait leaves the request `PENDING`.
The response is the updated request (`200`).

| Status | Code                                | Meaning                                                                  |
| ------ | ----------------------------------- | ------------------------------------------------------------------------ |
| `401`  | `unauthorized`                      | No session                                                               |
| `403`  | `forbidden`                         | The request belongs to another student                                   |
| `404`  | `enrollment-request-not-found`      | Unknown request id                                                       |
| `404`  | `enrollment-option-not-found`       | The request has no option for that `(occurrenceId, occurrenceYear)` pair |
| `409`  | `enrollment-option-already-decided` | An admin decided the option, or another call cancelled it while pending  |
| `409`  | `enrollment-request-not-pending`    | The request is already `CANCELLED` (or otherwise final)                  |

### `GET /admin/enrollment-requests`

Lists enrollment requests that contain at least one occurrence in the signed-in
admin's occurrence scope. Cancelled requests are not listed. Each request only
shows its options that are inside the scope, and every option carries its own
`adminState` (`UNTREATED`, `TREATED`, `REJECTED` or `CANCELLED`), because each
admin decides their own occurrences. A request spanning two admins' scopes is
listed to both:
each admin decides the options in their scope and the request moves on as they
do. A `SUPERUSER` is not limited to a scope: it lists every request with every
option, so an occurrence nobody manages can still be decided. Newest first.
Query parameters:

- `page` (default `1`) and `page_size` (default `20`, maximum `100`)
- `activeCourse` — occurrence course id
- `activeCurricularYear` — course-unit curricular year. Together with
  `activeCourse`, one option must match both.
- `activeStates` — comma-separated list of `UNTREATED`, `TREATED`, `REJECTED`,
  `AWAITING_INFORMATION` or `PARTIALLY_TREATED`. The case does not matter, so
  `untreated` works too. Any other value answers `400 invalid-active-states`.

Every request in the response has the usual fields plus `userId` (the student
number), `userName`, and `canDecide`. `canDecide` is `true` when the request is
still decidable and at least one of this admin's options is `UNTREATED`; it is
`false` when the request is final or everything in scope was already decided.
A `SUPERUSER` gets `true` while any option is `UNTREATED`. The UI uses it to
disable accept/reject instead of letting the call answer `403`:

```json
{
  "requests": [
    {
      "id": "…",
      "userId": "202012345",
      "userName": "Ana Silva",
      "status": "PENDING",
      "adminState": "PARTIALLY_TREATED",
      "canDecide": true,
      "options": [
        {
          "occurrence": { "id": 586990, "year": 2026, "courseUnit": { "…": "…" } },
          "enrolling": true,
          "adminState": "UNTREATED"
        }
      ]
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "totalPages": 1
}
```

Anonymous callers receive `401 unauthorized`; signed-in non-admin callers
receive `403 forbidden`.

### `POST /admin/enrollment-requests/:id/accept`

Before applying anything, a student whose schedule has never been initialized
(no `enrollmentsSyncedAt` marker and no stored enrollments) has their class
schedule loaded from Sigarra, so the accepted changes apply on top of their full
timetable. An already initialized student (marker set, or existing enrollment
rows) is used as-is without contacting Sigarra, however old the marker is. A rejection never touches
enrollments and therefore does not sync.

Decides every `UNTREATED` option inside the admin's scope in one transaction,
applies the enrollment writes they imply, then recomputes the request from all
its options. Options another admin already decided are left untouched. The
response is the updated request, with `userId` and `userName`, and only the
options inside the admin's scope (`SUPERUSER` gets every option), plus their
`adminState`.

Per option:

- `enrolling: true` enrolls the student in one class of the occurrence, the one
  with the lowest id. If the student is already in a class of that occurrence,
  nothing is added, so the schedule shows the course unit once.
- `enrolling: false` removes the student from every class of the occurrence.

The request-level outcome follows from the options after the decisions. A
`CANCELLED` option (withdrawn by the student) is ignored in the outcome but
still counts as not waiting, so it never keeps a request `PENDING`:

| Options after the call                                      | `status`             | `adminState`                    |
| ----------------------------------------------------------- | -------------------- | ------------------------------- |
| Some still `UNTREATED` (another admin's scope)              | `PENDING`            | `PARTIALLY_TREATED`             |
| Every option decided, all `TREATED`                         | `ACCEPTED`           | `TREATED`                       |
| Every option decided, all `REJECTED`                        | `REJECTED`           | `TREATED`                       |
| Every option decided, mix of `TREATED`/`REJECTED`           | `PARTIALLY_ACCEPTED` | `TREATED`                       |
| Every option `CANCELLED` (or withdrawn plus cancelled rest) | `CANCELLED`          | unchanged (usually `UNTREATED`) |

`adminState` tracks progress, not the outcome: it is `TREATED` once an admin
handled every option, even when the admins disagreed. The outcome lives in
`status`. When every option was withdrawn before any admin decision, the
request is `CANCELLED` and `adminState` stays unchanged instead of becoming
`TREATED`.

Acceptance is refused, leaving the request pending and enrollments unchanged,
when:

- `409 occurrence-has-no-classes` — an enrolling option in scope points to an
  occurrence with no classes.
- `409 schedule-classes-not-found` — initializing a never-loaded student from
  Sigarra returned a class missing from the local catalog. Sync the catalog and
  retry.
- `502 schedule-sync-failed` — initializing a never-loaded student from Sigarra
  failed (network/login or out-of-contract response). Retry once Sigarra is
  reachable.

A database failure leaves both the enrollments and the request unchanged.

### `POST /admin/enrollment-requests/:id/reject`

Marks every `UNTREATED` option inside the admin's scope as `REJECTED` without
changing enrollments, then recomputes the request the same way as accept. A
request whose options all end up `REJECTED` becomes `status` `REJECTED` with
`adminState` `TREATED`; one that still has options waiting becomes `PENDING`
with `adminState` `PARTIALLY_TREATED`. The response is the updated request, with
`userId` and `userName`, and only the options inside the admin's scope
(`SUPERUSER` gets every option), plus their `adminState`.

`TREATED`, `REJECTED` and `CANCELLED` are final per option: a decided option is
never overwritten. `PARTIALLY_TREATED` is not final, because its remaining
options still wait for their own admin.

### Errors for accept and reject

The checks run in this order: unknown id, scope, state.

| Status | Code                             | When                                                                                                                                                        |
| ------ | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `401`  | `unauthorized`                   | No session                                                                                                                                                  |
| `403`  | `forbidden`                      | Not an admin, or none of the request's options is in the admin's scope (`SUPERUSER` is never outside scope); checked even if the request is already decided |
| `404`  | `enrollment-request-not-found`   | Unknown id                                                                                                                                                  |
| `409`  | `enrollment-request-not-pending` | The request is not `PENDING`, its `adminState` is `TREATED`, or every option in scope is already decided                                                    |
| `409`  | `occurrence-has-no-classes`      | Accept only: an enrolling option in scope has an occurrence with no classes                                                                                 |
| `409`  | `schedule-classes-not-found`     | Accept only: initializing a never-loaded student from Sigarra returned a class missing from the local catalog                                               |
| `502`  | `schedule-sync-failed`           | Accept only: initializing a never-loaded student from Sigarra failed                                                                                        |

A request spanning two admins' scopes is completed by the two admins together:
one option outside the admin's scope does not give `403` as long as at least one
option is inside it; the outside options stay `UNTREATED` for their own admin.
A `SUPERUSER` can decide any option and clears orphaned occurrences that no
admin manages.

Legacy mapping:

- `POST /course_unit/enrollment/` → `POST /enrollment-requests` (implemented)
- `GET /course_unit/enrollment/?page=&page_size=` → `GET /admin/enrollment-requests?page=&page_size=` (implemented)
- `PUT /exchange/admin/request/enrollment/:id/accept/` → `POST /admin/enrollment-requests/:id/accept` (implemented)
- `PUT /exchange/admin/request/enrollment/:id/reject/` → `POST /admin/enrollment-requests/:id/reject` (implemented)

---

## 12. Admin scoping helpers

Read-only endpoints for the admin panel to discover what the current user manages.

| Method | Path                 | Auth  | Purpose                      |
| ------ | -------------------- | ----- | ---------------------------- |
| `GET`  | `/admin/courses`     | admin | Courses I can administer     |
| `GET`  | `/admin/occurrences` | admin | Occurrences I can administer |

Scope comes from the `AdminCourse` and `AdminOccurrence` tables. An `AdminCourse`
row covers every occurrence whose `courseId` matches that course; an
`AdminOccurrence` row covers that exact `(id, year)` pair. A user with no scope
gets an empty array. A `SUPERUSER` gets every course and every occurrence even
with no scope rows.

### `GET /admin/courses` — response

Ordered by `acronym`.

```json
[
  {
    "id": 22841,
    "acronym": "L.EIC",
    "name": "Licenciatura em Engenharia Informática e Computação",
    "courseType": "L",
    "year": 2026,
    "url": "https://sigarra.up.pt/feup/pt/cur_geral.cur_view?pv_ano_lectivo=2026&pv_curso_id=22841",
    "faculties": ["feup"]
  }
]
```

### `GET /admin/occurrences` — response

Ordered by `year` (newest first), then `id`. Each item has the course unit
`acronym`, `name` and `courseUnitYear`, plus the `courseAcronym` of the course
it belongs to. An occurrence is the `(id, year)` pair, because Sigarra reuses the
id across years.

```json
[
  {
    "id": 586990,
    "courseUnitId": 31,
    "courseId": 22841,
    "year": 2026,
    "semester": 1,
    "ects": 6,
    "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=586990",
    "hash": "",
    "acronym": "BD",
    "name": "Bases de Dados",
    "courseUnitYear": 2,
    "courseAcronym": "L.EIC"
  }
]
```

Legacy mapping:

- `GET /exchange/admin/courses/` → `GET /admin/courses`
- `GET /exchange/admin/course_units/` → `GET /admin/occurrences`

---

## 13. Superuser user management

Global role and scoped admin management for existing users (those who have
signed in at least once). Only a `SUPERUSER` may call these endpoints: anonymous
callers get `401 unauthorized`, and `USER`/`ADMIN` get `403 forbidden` (checked
before request validation). Every successful role change or scope
grant/revocation updates its table and appends a `UserAdminChange` audit row in
the same transaction. Sessions resolve the role from the database on each
request, so a role change takes effect on the user's next request.

| Method   | Path                                                         | Auth      | Purpose                                            |
| -------- | ------------------------------------------------------------ | --------- | -------------------------------------------------- |
| `GET`    | `/admin/users`                                               | superuser | Paginated list of existing users                   |
| `PATCH`  | `/admin/users/:id/role`                                      | superuser | Change a user's global role                        |
| `GET`    | `/admin/users/:id/changes`                                   | superuser | Paginated audit trail of role/scope changes        |
| `GET`    | `/admin/changes`                                             | superuser | Paginated global audit trail of role/scope changes |
| `GET`    | `/admin/users/:id/scopes`                                    | superuser | Courses and occurrences scoped to the user         |
| `PUT`    | `/admin/users/:id/courses/:courseId`                         | superuser | Grant admin scope over a course                    |
| `DELETE` | `/admin/users/:id/courses/:courseId`                         | superuser | Revoke admin scope over a course                   |
| `PUT`    | `/admin/users/:id/occurrences/:occurrenceId/:occurrenceYear` | superuser | Grant admin scope over an occurrence               |
| `DELETE` | `/admin/users/:id/occurrences/:occurrenceId/:occurrenceYear` | superuser | Revoke admin scope over an occurrence              |

### `GET /admin/users` — query params and response

- `page` (default `1`) and `page_size` (default `20`, maximum `100`)
- `search` — case-insensitive match on NMEC (`id`), name or email.
- `roles` — optional comma-separated role filter, e.g. `ADMIN,SUPERUSER`
  (`USER`, `ADMIN`, `SUPERUSER`).

Ordered deterministically by name, then `id`.

```json
{
  "users": [
    {
      "id": "202301234",
      "name": "Ana Silva",
      "email": "up202301234@up.pt",
      "role": "USER",
      "createdAt": "2026-12-19T10:00:00.000Z",
      "scopeCounts": {
        "courses": 2,
        "occurrences": 0
      }
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "totalPages": 1
}
```

### `PATCH /admin/users/:id/role` — body and response

Body: `{ "role": "USER" | "ADMIN" | "SUPERUSER" }`. Any existing user can be
set to any role (no need to pass through `ADMIN` to grant `SUPERUSER`).
Response `200` is the updated user (`id`, `name`, `email`, `role`,
`createdAt`); `scopeCounts` is returned only by the user list.

| Status | Code                     | When                                         |
| ------ | ------------------------ | -------------------------------------------- |
| `401`  | `unauthorized`           | No session                                   |
| `403`  | `forbidden`              | Signed in, but not a `SUPERUSER`             |
| `403`  | `cannot-change-own-role` | A `SUPERUSER` tries to change their own role |
| `404`  | `user-not-found`         | Unknown user id                              |
| `409`  | `role-unchanged`         | The target already has the requested role    |
| `422`  | `validation-error`       | Unknown role or malformed body               |

The actor's `SUPERUSER` role, self-change and same-role checks run in the
transaction that writes the role and audit row. The role-change policy also
keeps a last-superuser guard as a defense-in-depth safety net, but this feature
cannot reach it: a superuser cannot change their own role and any actor changing
another superuser's role is another superuser, so at least two exist.
Concurrent demotions of different superusers are serialized, so only one can
succeed when two are left; the losing request answers `403 forbidden` if its
actor was demoted.
Demoting a user to `USER` leaves any existing `AdminCourse` / `AdminOccurrence`
rows unchanged; re-promoting restores the same scope.

### `GET /admin/users/:id/changes` — query params and response

Chronological audit trail across role and scope changes, newest first. `page`
(default `1`) and `page_size` (default `20`, maximum `100`) paginate the list.
`404 user-not-found` if the user does not exist. Each entry is discriminated by
`kind`; `action` is present on scope entries and the scope ids are present on
their respective kind:

```json
{
  "changes": [
    {
      "id": "0f4e5a66-7a25-4d5d-8d40-4f5f6a3e1b2c",
      "changedBy": { "id": "202600000", "name": "Admin" },
      "kind": "COURSE_SCOPE",
      "action": "GRANT",
      "courseId": 22841,
      "createdAt": "2026-12-19T10:10:00.000Z"
    },
    {
      "id": "1a7f6b77-8b36-4e6e-9e51-5a6a7b4f2c3d",
      "changedBy": { "id": "202600000", "name": "Admin" },
      "kind": "OCCURRENCE_SCOPE",
      "action": "REVOKE",
      "occurrenceId": 587177,
      "occurrenceYear": 2025,
      "createdAt": "2026-12-19T10:08:00.000Z"
    },
    {
      "id": "2b8a7c88-9c47-4f7f-af62-6b7b8c5a3d4e",
      "changedBy": { "id": "202600000", "name": "Admin" },
      "kind": "ROLE",
      "fromRole": "USER",
      "toRole": "ADMIN",
      "createdAt": "2026-12-19T10:05:00.000Z"
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 3,
  "totalPages": 1
}
```

### `GET /admin/changes` — query params and response

Read-only global audit trail across all users, newest first by `(createdAt, id)`
descending (same ordering as the per-user endpoint, including timestamp ties).
`page` (default `1`) and `page_size` (default `20`, maximum `100`) paginate the
list. Unlike `GET /admin/users/:id/changes`, each entry also carries the target
`user`, because no path parameter implies it. The per-user endpoint is unchanged.

Optional filters:

- `userId` — target user id (NMEC). Unknown ids return an empty page (`200`), not `404`.
- `changedById` — actor/superuser id (NMEC). Unknown ids return an empty page (`200`), not `404`.
- `kind` — comma-separated list of `ROLE`, `COURSE_SCOPE`, `OCCURRENCE_SCOPE`.
- `action` — `GRANT` or `REVOKE`; matches scope entries only, so role entries are
  excluded.

```json
{
  "changes": [
    {
      "id": "0f4e5a66-7a25-4d5d-8d40-4f5f6a3e1b2c",
      "user": { "id": "202300999", "name": "Alice Ferreira" },
      "changedBy": { "id": "202600000", "name": "Francisca Vilares Portugal" },
      "kind": "ROLE",
      "fromRole": "ADMIN",
      "toRole": "USER",
      "createdAt": "2026-12-20T17:11:00.000Z"
    },
    {
      "id": "1a7f6b77-8b36-4e6e-9e51-5a6a7b4f2c3d",
      "user": { "id": "202300999", "name": "Alice Ferreira" },
      "changedBy": { "id": "202600000", "name": "Francisca Vilares Portugal" },
      "kind": "COURSE_SCOPE",
      "action": "GRANT",
      "courseId": 22841,
      "course": {
        "id": 22841,
        "acronym": "L.EIC",
        "name": "Licenciatura em Engenharia Informática e Computação"
      },
      "createdAt": "2026-12-20T17:10:00.000Z"
    },
    {
      "id": "2b8a7c88-9c47-4f7f-af62-6b7b8c5a3d4e",
      "user": { "id": "202300999", "name": "Alice Ferreira" },
      "changedBy": { "id": "202600000", "name": "Francisca Vilares Portugal" },
      "kind": "OCCURRENCE_SCOPE",
      "action": "REVOKE",
      "occurrenceId": 587177,
      "occurrenceYear": 2025,
      "occurrence": { "id": 587177, "year": 2025, "acronym": "BD", "name": "Bases de Dados" },
      "createdAt": "2026-12-20T17:09:00.000Z"
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 42,
  "totalPages": 3
}
```

`ROLE` entries have `fromRole`/`toRole`; `COURSE_SCOPE` entries have `action`,
`courseId` and a nullable `course`; `OCCURRENCE_SCOPE` entries have `action`,
`occurrenceId`, `occurrenceYear` and a nullable `occurrence`.

The existing numeric IDs are always present. `course` and `occurrence` are
resolved from the current catalog at read time (not snapshotted on the audit
row): `course` comes from `Course.id` and `occurrence` from the composite
`(occurrenceId, occurrenceYear)` pair joined with its `CourseUnit` acronym/name.
If the referenced catalog row no longer exists, the relevant nested field is
`null` while the audit entry is still returned with `200`. `ROLE` entries have
neither field.

| Status | Code               | When                                                  |
| ------ | ------------------ | ----------------------------------------------------- |
| `401`  | `unauthorized`     | No session                                            |
| `403`  | `forbidden`        | Signed in, but not a `SUPERUSER`                      |
| `422`  | `validation-error` | Malformed pagination, ids, `kind`, or `action` values |

### `GET /admin/users/:id/scopes` — response

Returns the target user's explicit `AdminCourse` and `AdminOccurrence` rows
using the same course and occurrence shapes as `GET /admin/courses` and
`GET /admin/occurrences`. Occurrences derived from a course scope are not
materialized as occurrence rows here, so the scope editor shows only assigned
rows. `404 user-not-found` if the user does not exist.

```json
{
  "courses": [],
  "occurrences": []
}
```

### `PUT` / `DELETE` course and occurrence scopes

- `PUT /admin/users/:id/courses/:courseId` adds an `AdminCourse` row.
- `DELETE /admin/users/:id/courses/:courseId` removes it.
- `PUT /admin/users/:id/occurrences/:occurrenceId/:occurrenceYear` adds an
  `AdminOccurrence` row keyed by the `(occurrenceId, occurrenceYear)` pair.
- `DELETE /admin/users/:id/occurrences/:occurrenceId/:occurrenceYear` removes it.

All four answer `204` on success. Grants are only allowed when the target is an
`ADMIN` or `SUPERUSER`; a `USER` answers `409 user-not-admin`. Revocations are
also allowed for a demoted `USER` so leftover scope rows can be cleaned up.
Grant/revoke are idempotent: re-granting an existing scope or revoking a missing
one answers `204` without writing an audit row. An actual change writes an
`AdminCourse` / `AdminOccurrence` mutation and a `UserAdminChange` row with
`kind` `COURSE_SCOPE` or `OCCURRENCE_SCOPE` and `action` `GRANT` or `REVOKE`
in the same transaction.

| Status | Code                   | When                                                      |
| ------ | ---------------------- | --------------------------------------------------------- |
| `401`  | `unauthorized`         | No session                                                |
| `403`  | `forbidden`            | Signed in, but not a `SUPERUSER` (or actor was demoted)   |
| `404`  | `user-not-found`       | Unknown target user id                                    |
| `404`  | `course-not-found`     | Grant only: unknown course id                             |
| `404`  | `occurrence-not-found` | Grant only: unknown `(occurrenceId, occurrenceYear)` pair |
| `409`  | `user-not-admin`       | Grant only: target is a `USER`                            |
| `422`  | `validation-error`     | Invalid id/path parameters                                |

---

## 14. WebSocket (collaborative planner sessions) — future reference

> **Not implemented in the first backend iteration.** The frontend still has Socket.IO code, but the legacy ASGI app never mounted the server, so the feature is currently unreachable. This section documents the events for a future implementation.

| Event               | Direction | Purpose                                                   |
| ------------------- | --------- | --------------------------------------------------------- |
| `connect`           | C → S     | Connect with `participant_name` and optional `session_id` |
| `connected`         | S → C     | Server assigns `client_id`, `session_id`, `session_info`  |
| custom state events | C ↔ S     | Broadcast planner draft changes to session participants   |

### `GET /socket.io/` (Socket.IO handshake)

- Auth: session cookie
- Query params: `session_id`, `participant_name`

Legacy mapping: the legacy backend had `university/socket/` routes; a future implementation would expose the standard Socket.IO path.

---

## 15. Compatibility-only / legacy endpoints

These are called by the current frontend but should be removed once the frontend is migrated.

| Legacy route                   | New route                 | Notes                                                                         |
| ------------------------------ | ------------------------- | ----------------------------------------------------------------------------- |
| `GET /csrf/`                   | —                         | Not needed with HTTP-only session cookies + CORS; drop after frontend cleanup |
| `GET /oidc-auth/authenticate/` | `GET /v1/auth/login`      | Frontend login redirect                                                       |
| `POST /oidc-auth/logout/`      | `POST /v1/auth/logout`    | Frontend logout                                                               |
| `POST /sigarra_login/`         | `POST /v1/auth/dev-login` | Dev-only; rename and guard behind env flag                                    |

---

## 16. Full legacy-to-new route map

| Legacy route                                                                    | New route                                              | Notes                                                         |
| ------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------- |
| `GET /faculty/`                                                                 | `GET /v1/faculties`                                    |                                                               |
| `GET /course/<int:year>`                                                        | `GET /v1/courses?year=`                                |                                                               |
| `GET /course/<int:course_id>/groups`                                            | —                                                      | Dropped: course groups removed                                |
| `GET /course_group/<int:course_group_id>/course_units`                          | —                                                      | Dropped: course groups removed                                |
| `GET /course_units/<int:course_id>/<int:year>/<int:semester>/`                  | `GET /v1/courses/:id/occurrences?year=&semester=`      |                                                               |
| `GET /info/`                                                                    | `GET /v1/auth/me`                                      |                                                               |
| `GET /auth/info/`                                                               | `GET /v1/auth/me`                                      |                                                               |
| `GET /csrf/`                                                                    | —                                                      | Drop after frontend cleanup                                   |
| `GET /student/schedule`                                                         | `GET /v1/users/me/schedule`                            |                                                               |
| `PUT /student/schedule`                                                         | `PUT /v1/users/me/schedule/refresh`                    |                                                               |
| `GET /student/exchange/sent/`                                                   | `GET /v1/users/me/exchanges?role=sent`                 |                                                               |
| `GET /student/exchange/received/`                                               | `GET /v1/users/me/exchanges?role=received`             |                                                               |
| `GET /student/<str:nmec>/<int:course_id>/metadata`                              | `GET /v1/students/:nmec/courses/:courseId/metadata`    |                                                               |
| `GET /student/course_units/eligible`                                            | `GET /v1/users/me/eligible-occurrences`                |                                                               |
| `GET /student/exchange/eligible`                                                | `GET /v1/users/me/eligible-occurrences`                | ⚠️ Not a real legacy endpoint; frontend bug                   |
| `GET /student/<str:nmec>/photo`                                                 | `GET /v1/students/:nmec/photo`                         | Proxies photo bytes via Sigarra account; no User row required |
| `GET /exchange/verify/<str:token>`                                              | `POST /v1/exchanges/verify`                            |                                                               |
| `GET /student_data/<str:codigo>/`                                               | —                                                      | Absorbed into `/auth/callback` or Sigarra adapter             |
| `GET /exchange/marketplace/`                                                    | `GET /v1/exchanges?type=MARKETPLACE`                   |                                                               |
| `POST /exchange/marketplace/`                                                   | `POST /v1/exchanges`                                   | body `type: MARKETPLACE`                                      |
| `POST /exchange/direct/`                                                        | `POST /v1/exchanges`                                   | body `type: DIRECT`                                           |
| `POST /exchange/urgent/`                                                        | `POST /v1/exchanges`                                   | body `type: URGENT`                                           |
| `GET /exchange/direct/<int:id>`                                                 | `GET /v1/exchanges/:id`                                |                                                               |
| `PUT /exchange/direct/<int:id>`                                                 | `POST /v1/exchanges/:id/accept`                        |                                                               |
| `GET /exchange/direct/validate/<int:id>`                                        | `POST /v1/exchanges/:id/revalidate`                    |                                                               |
| `GET /exchange/direct/?page=&page_size=`                                        | `GET /v1/admin/exchanges?type=DIRECT&page=&page_size=` |                                                               |
| `GET /exchange/urgent/?page=&page_size=`                                        | `GET /v1/admin/exchanges?type=URGENT&page=&page_size=` |                                                               |
| `PUT /exchange/<str:request_type>/<int:id>/cancel/`                             | `DELETE /v1/exchanges/:id`                             |                                                               |
| `PUT /exchange/urgent/`                                                         | `PUT /v1/exchanges/:id/message`                        | Update urgent request message                                 |
| `GET /exchange/export/csv`                                                      | —                                                      | Dropped by decision                                           |
| `POST /exchange/related/`                                                       | `GET /v1/exchanges/:id/related`                        |                                                               |
| `POST /exchange/<int:exchange_id>/revalidate/`                                  | `POST /v1/exchanges/:id/revalidate`                    |                                                               |
| `GET /course_unit/<int:course_unit_id>/exchange/metadata`                       | `GET /v1/occurrences/:id/exchange-metadata`            |                                                               |
| `GET /course_unit/<int:course_unit_id>/exchange/metadata` (students field)      | `GET /v1/occurrences/:id/students`                     | Roster from `Enrollment`; one row per student                 |
| `GET /course_unit/<int:course_unit_id>/`                                        | `GET /v1/occurrences/:id`                              | or `/course-units/:id` for the abstract template              |
| `GET /class/<int:course_unit_id>/`                                              | `GET /v1/occurrences/:id/classes`                      |                                                               |
| `GET /professors/<int:slot>/`                                                   | `GET /v1/slots/:id/professors`                         |                                                               |
| `GET /course_unit/hash`                                                         | `GET /v1/occurrences/hashes`                           |                                                               |
| `POST /course_unit/enrollment/`                                                 | `POST /v1/enrollment-requests`                         |                                                               |
| `GET /course_unit/enrollment/?page=&page_size=`                                 | `GET /v1/admin/enrollment-requests?page=&page_size=`   |                                                               |
| `GET /exchange/admin/courses/`                                                  | `GET /v1/admin/courses`                                |                                                               |
| `GET /exchange/admin/course_units/`                                             | `GET /v1/admin/occurrences`                            |                                                               |
| `GET /exchange/admin/classes/`                                                  | —                                                      | Dropped by decision                                           |
| `GET /exchange/admin/statistics/`                                               | `GET /v1/admin/exchanges/statistics`                   |                                                               |
| `GET /exchange/admin/marketplace`                                               | `GET /v1/admin/exchanges/marketplace`                  | Scoped alias, `MARKETPLACE` only                              |
| `GET /exchange/admin/course_unit/periods/`                                      | —                                                      | Dropped by decision                                           |
| `GET /exchange/admin/courses/periods/`                                          | —                                                      | Dropped by decision                                           |
| `POST /exchange/admin/course_unit/<int:course_unit_id>/period/`                 | `POST /v1/occurrences/:id/periods`                     |                                                               |
| `POST /exchange/admin/course/<int:course_id>/period/`                           | `POST /v1/courses/:id/periods`                         |                                                               |
| `PUT /exchange/admin/course_unit/<int:course_unit_id>/period/<int:period_id>/`  | `PUT /v1/occurrences/:id/periods/:periodId`            |                                                               |
| `PUT /exchange/admin/course/<int:course_id>/period/<int:period_id>/`            | `PUT /v1/courses/:id/periods/:periodId`                |                                                               |
| `PUT /exchange/admin/request/<str:request_type>/<int:id>/reject/`               | `POST /v1/admin/exchanges/:id/reject`                  |                                                               |
| `PUT /exchange/admin/request/<str:request_type>/<int:id>/accept/`               | `POST /v1/admin/exchanges/:id/accept`                  |                                                               |
| `PUT /exchange/admin/request/<str:request_type>/<int:id>/awaiting-information/` | `POST /v1/admin/exchanges/:id/awaiting-information`    |                                                               |
| `GET /oidc-auth/authenticate/`                                                  | `GET /v1/auth/login`                                   | Frontend redirect                                             |
| `POST /oidc-auth/logout/`                                                       | `POST /v1/auth/logout`                                 |                                                               |
| `POST /sigarra_login/`                                                          | `POST /v1/auth/dev-login`                              | Dev-only                                                      |

---

## 17. Suggested implementation order

1. **Auth**: `GET /auth/login`, `GET /auth/callback`, `GET /auth/me`
2. **Catalog read-only**: `GET /faculties`, `GET /courses`, `GET /courses/:id/occurrences`, `GET /occurrences/:id/classes`, `GET /occurrences/hashes`
3. **Student state**: `GET /users/me/schedule`, `PUT /users/me/schedule/refresh`, `GET /users/me/enrollments`, `GET /users/me/eligible-occurrences`, `GET /users/me/exchange-eligible-occurrences`
4. **Planner state**: `GET /users/me/planner-state/:year`, `PUT /users/me/planner-state/:year`
5. **Exchanges**: `POST /exchanges`, `GET /exchanges/:id`, `DELETE /exchanges/:id`, `POST /exchanges/:id/accept`, `POST /exchanges/:id/claim`, `DELETE /exchanges/:id/claim`
6. **Admin**: `GET /admin/exchanges`, `GET /admin/exchanges/marketplace`, `GET /admin/exchanges/statistics`, `POST /admin/exchanges/:id/accept|reject|awaiting-information|assign`
7. **Enrollment requests**: `POST /enrollment-requests`, `GET /admin/enrollment-requests`, admin accept/reject
8. **Period management**: `POST /occurrences/:id/periods`, `POST /courses/:id/periods`
9. **Compatibility shims**: `/oidc-auth/*`, `/sigarra_login/` (only if frontend is not migrated yet)
10. **Future**: Socket.IO collaboration, CSV export

---

## 18. Final implementation set

Based on the decisions made while reviewing this document:

| Decision                  | Outcome                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| Auth compatibility routes | **Keep** — `/oidc-auth/authenticate/`, `/oidc-auth/logout/`, `/sigarra_login/` (as `/auth/dev-login`) |
| Admin scoping helpers     | **Keep minimal** — only `/admin/courses` and `/admin/occurrences`                                     |
| CSV export                | **Drop** — can be added later                                                                         |
| `/students/:nmec` profile | **Keep**                                                                                              |
| Socket.IO collaboration   | **Document for future, do not implement now**                                                         |

### Resulting endpoint count

| Category                                                                                | Count                                    |
| --------------------------------------------------------------------------------------- | ---------------------------------------- |
| Core endpoints (auth, catalog, student state, planner, exchanges, enrollments, periods) | 69                                       |
| Auth compatibility routes                                                               | 3                                        |
| **Total to implement now**                                                              | **72**                                   |
| Future / deferred                                                                       | Socket.IO handshake + events, CSV export |

The compatibility routes should be removed once the frontend is fully migrated.

---

_Document for the TTS backend redo. Last updated: October 2026._
