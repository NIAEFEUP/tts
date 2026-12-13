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
- **`CourseUnit`** is abstract/year-agnostic (e.g. _“BD”_). It does **not** own classes, periods, or enrollments.
- **`Occurrence`** is the concrete per-course, per-year instance (e.g. _“BD in LEIC, 2025/26”_). It owns `Class`, `ExchangePeriod`, exchange offers and items, `EnrollmentRequestOption`, `AdminOccurrence`.
- `Occurrence` PK is `(id, year)` because Sigarra reuses the same occurrence id across academic years.
- **`PlannerState`** stores the user’s planner choices and timetable drafts per academic year.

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
    "semester": 1,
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
    "ects": 6,
    "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587177",
    "hash": "abc...",
    "acronym": "BD",
    "name": "Bases de Dados",
    "courseUnitYear": 2
  }
]
```

`id` is the Sigarra occurrence id and is only unique per academic year — the row's real key is `(id, year)`. `year` is the academic year; `courseUnitYear` is the unit's position in the course plan.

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

Requires an admin role and an `AdminCourse` row for the course. An anonymous caller answers `401 unauthorized`; a signed-in non-admin, or an admin without that course scope, answers `403 forbidden`.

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

| Status | Code                      | Meaning                                                             |
| ------ | ------------------------- | ------------------------------------------------------------------- |
| `400`  | `invalid-period-range`    | `startsAt` is not earlier than `endsAt`.                            |
| `401`  | `unauthorized`            | No valid session.                                                   |
| `403`  | `forbidden`               | Not an admin, or no `AdminCourse` scope for this course.            |
| `404`  | `course-not-found`        | No course with this id.                                             |
| `409`  | `exchange-period-overlap` | The window overlaps an existing period of one of the occurrences.   |
| `422`  | `validation-error`        | Invalid `id`, missing/invalid body, or dates that are not ISO 8601. |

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
  "semester": 1,
  "courseUnitYear": 2
}
```

An unknown id answers `404 course-unit-not-found`.

### `GET /course-units/:id/occurrences` — response

Every concrete occurrence of the unit, across the courses and academic years it is taught in, newest year first. An unknown id answers `404 course-unit-not-found`; a unit with no occurrences answers an empty list.

```json
[
  {
    "id": 587177,
    "courseUnitId": 42,
    "courseId": 22841,
    "year": 2025,
    "ects": 6,
    "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587177",
    "hash": "abc..."
  }
]
```

`id` is the Sigarra occurrence id and is only unique per academic year — the row's real key is `(id, year)`.

---

## 5. Occurrences

Occurrence is the concrete instance that carries classes, schedule, periods, and admin scope.

| Method   | Path                                 | Auth  | Purpose                                                      |
| -------- | ------------------------------------ | ----- | ------------------------------------------------------------ |
| `GET`    | `/occurrences`                       | `?`   | List occurrences                                             |
| `GET`    | `/occurrences/:id`                   | `?`   | Single occurrence                                            |
| `GET`    | `/occurrences/:id/classes`           | `?`   | Classes for this occurrence                                  |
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

Requires an admin role and an `AdminOccurrence` row for `(id, year)`. `201` returns the created period:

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
| `403`  | `forbidden`                            | Not an admin, or no `AdminOccurrence` scope for the resolved occurrence.                                     |
| `404`  | `occurrence-not-found`                 | No occurrence for `(id, year)`, or the scoped occurrence no longer exists.                                   |
| `404`  | `exchange-period-not-found`            | Unknown `periodId`, or it belongs to a different occurrence than `:id`.                                      |
| `409`  | `exchange-period-overlap`              | The window overlaps an existing period of the occurrence (POST/PUT).                                         |
| `409`  | `exchange-period-has-pending-requests` | PUT: the new window would leave a pending request outside it; DELETE: pending requests depend on the period. |
| `422`  | `validation-error`                     | Invalid path params, missing/invalid `year` on POST, missing/invalid body, or dates that are not ISO 8601.   |

### `GET /occurrences/:id/classes` — response shape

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
Sigarra; the card no longer needs them, so they are not part of this route.

Legacy mapping:

- `GET /class/<int:course_unit_id>/` → `GET /occurrences/:id/classes`
- `GET /course_unit/<int:course_unit_id>/` → `GET /occurrences/:id` (or `GET /course-units/:id` for the abstract template)
- `GET /course_unit/<int:course_unit_id>/exchange/metadata` → `GET /occurrences/:id/exchange-metadata`
- `GET /course_unit/hash?ids=...` → `GET /occurrences/hashes?ids=...`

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
| `GET`  | `/students/:nmec/photo`                      | `?`                 | Redirect to the student photo                                  |
| `GET`  | `/students/:nmec/courses/:courseId/metadata` | admin               | `fest_id` metadata for a student in a course                   |

### `GET /users/me` — response

Exact alias of `GET /auth/me`: same payload and same `401 unauthorized`
semantics (see the Auth section above).

### `GET /users/me/enrollments` — response

Returns an array containing one item per class enrollment. Each item includes
the occurrence year, its Sigarra page (`url`) and course-unit details (including semester), plus the
class, schedule slots, and each slot's professors. A missing or invalid session
returns `401 unauthorized`.

```json
[
  {
    "occurrence": {
      "id": 12345,
      "year": 2025,
      "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=12345",
      "courseUnit": {
        "id": 42,
        "acronym": "BD",
        "name": "Bases de Dados",
        "semester": 1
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
enrollments: one item per enrolled class, with the occurrence year, its Sigarra
page (`url`), the course-unit details and the class's schedule slots (each with its professors).
A missing or invalid session returns `401 unauthorized`.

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
      "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=12345",
      "courseUnit": {
        "id": 42,
        "acronym": "BD",
        "name": "Bases de Dados",
        "semester": 1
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

### `GET /users/me/eligible-occurrences` — response

Returns the student’s enrolled occurrences whose exchange period is open. The list is ordered by
academic year (newest first), then occurrence id. A missing or invalid session
returns `401 unauthorized`.

```json
[
  {
    "id": 12345,
    "courseUnitId": 42,
    "courseId": 22841,
    "year": 2025,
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
both `202012345` and `up202012345`. Checks run in this order: `401`, then
`404 student-not-found` (no such student), then `403 forbidden`. Errors use the
usual `{ "error", "code" }` body.

#### `GET /students/:nmec` — any signed-in user

```json
{ "name": "Ana Silva" }
```

#### `GET /students/:nmec/photo` — any signed-in user

`302` to `https://sigarra.up.pt/feup/pt/fotografias_service.foto?pct_cod=<nmec>`,
no body. Sigarra answers with a placeholder image unless the browser has its own
Sigarra session.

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

`courseId` must be an integer (`422 validation-error` otherwise). `404
student-course-metadata-not-found` when no `fest_id` was scraped for that student
and course (including an unknown course). Legacy returned a list of at most one
item; this returns the item itself.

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
- `GET /student/<str:nmec>/photo` → `GET /students/:nmec/photo`
- `GET /student/<str:nmec>/<int:course_id>/metadata` → `GET /students/:nmec/courses/:courseId/metadata`

---

## 8. Planner state

Cross-device persistence for the planner. Per-device settings stay in `localStorage`.

| Method   | Path                            | Auth | Purpose                                           |
| -------- | ------------------------------- | ---- | ------------------------------------------------- |
| `GET`    | `/users/me/planner-state`       | `?`  | Get my planner state for the current/default year |
| `GET`    | `/users/me/planner-state/:year` | `?`  | Get planner state for a specific academic year    |
| `PUT`    | `/users/me/planner-state/:year` | `?`  | Save planner state                                |
| `DELETE` | `/users/me/planner-state/:year` | `?`  | Clear planner state                               |

### `PUT /users/me/planner-state/:year` — body

```json
{
  "state": {/* frontend-owned shape */},
  "schemaVersion": 1
}
```

The backend stores the blob as JSON and updates `updatedAt`. The frontend compares `updatedAt` with its local last-write timestamp to resolve conflicts.

---

## 9. Exchanges

> **Post-#966 model.** `ExchangeRequest` is an **offer**: exactly one proposed
> move, with `ExchangeOfferStatus` (`OPEN | MATCHED | CANCELLED | EXPIRED`).
> A `ExchangeCycle` is created only when the offer is claimed or assigned
> (`PENDING | ACCEPTED | CANCELLED`); it owns the participants, their moves
> (`ExchangeItem`), the offers that produced it (`ExchangeCycleSource`) and the
> admin decision (`adminState`). Browse (#865), create and detail (#866) are
> implemented; the remaining routes are finalised by #867–#874.

Unified resource for direct, marketplace, and urgent exchanges. `type` is a discriminator on `ExchangeRequest`.

All paths in this section are relative to `/v1`. In production the service is
mounted under `/api` (`PUBLIC_API_PREFIX`), so the public path is
`/api/v1/exchanges`; locally it is `/v1/exchanges`.

| Method   | Path                        | Auth   | Purpose                                        |
| -------- | --------------------------- | ------ | ---------------------------------------------- |
| `GET`    | `/exchanges`                | `?`    | List exchange requests                         |
| `POST`   | `/exchanges`                | `?`    | Create a marketplace or URGENT offer           |
| `GET`    | `/exchanges/:id`            | `?`    | Single exchange offer                          |
| `DELETE` | `/exchanges/:id`            | `?`    | Cancel / withdraw the request                  |
| `PUT`    | `/exchanges/:id/message`    | `?`    | Update the message of my URGENT request        |
| `POST`   | `/exchanges/:id/accept`     | `?`    | Accept my side of a direct exchange            |
| `POST`   | `/exchanges/:id/claim`      | `?`    | Claim a marketplace offer                      |
| `POST`   | `/exchanges/:id/revalidate` | `?`    | Revalidate request against current enrollments |
| `GET`    | `/exchanges/:id/related`    | `?`    | Related conflicts or compatible offers         |
| `POST`   | `/exchanges/verify/:token`  | public | Verify a request from an email link            |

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

- `type` — **required**, `MARKETPLACE` or `URGENT`. `DIRECT` is answered with
  `400 type-not-supported`; direct exchanges are handled by #867.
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
`now`, and the creator to be enrolled in `fromClassId`. The new offer has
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

| Status | Code(s)                                                                         |
| ------ | ------------------------------------------------------------------------------- |
| `400`  | `type-not-supported`, `invalid-class`, `exchange-period-closed`, `not-enrolled` |
| `401`  | `unauthorized`                                                                  |
| `403`  | `forbidden` (a body `userId` other than the session user)                       |
| `404`  | `not-found` (unknown occurrence)                                                |
| `409`  | `duplicate-request`                                                             |
| `422`  | `validation-error` (bad type/body shape, zero or two items, message rules)      |

### `GET /exchanges/:id`

Returns the same flat offer representation, whether it was created as
`MARKETPLACE` or `URGENT`. Authentication is required.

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

Only the creator of an `URGENT` request may update the message.

### `POST /exchanges/:id/claim` — body

```json
{ "userId": "202301235" }
```

Sets `targetUserId`, moves the marketplace offer to `MATCHED`, and creates the `PENDING` exchange cycle an admin reviews.

Legacy mapping:

- `GET /exchange/marketplace/` → `GET /exchanges?type=MARKETPLACE`
- `POST /exchange/marketplace/` → `POST /exchanges` with `type: MARKETPLACE`
- `POST /exchange/direct/` → `POST /exchanges` with `type: DIRECT`
- `POST /exchange/urgent/` → `POST /exchanges` with `type: URGENT`
- `GET /exchange/direct/<int:id>` → `GET /exchanges/:id`
- `PUT /exchange/direct/<int:id>` → `POST /exchanges/:id/accept`
- `PUT /exchange/<str:request_type>/<int:id>/cancel/` → `DELETE /exchanges/:id`
- `POST /exchange/related/` → `GET /exchanges/:id/related`
- `POST /exchange/verify/<str:token>` → `POST /exchanges/verify/:token`
- `POST /exchange/<int:exchange_id>/revalidate/` → `POST /exchanges/:id/revalidate`
- `GET /exchange/direct/validate/<int:id>` → `GET /exchanges/:id/revalidate` (or `POST`; see note)

---

## 10. Admin exchange operations

| Method | Path                                        | Auth  | Purpose                               |
| ------ | ------------------------------------------- | ----- | ------------------------------------- |
| `GET`  | `/admin/exchanges`                          | admin | All exchange requests (admin scoped)  |
| `GET`  | `/admin/exchanges/statistics`               | admin | Dashboard statistics                  |
| `POST` | `/admin/exchanges/:id/accept`               | admin | Approve request                       |
| `POST` | `/admin/exchanges/:id/reject`               | admin | Reject request                        |
| `POST` | `/admin/exchanges/:id/awaiting-information` | admin | Mark as awaiting information          |
| `POST` | `/admin/exchanges/:id/assign`               | admin | Assign an URGENT request to a student |
| `GET`  | `/admin/marketplace`                        | admin | Marketplace admin view                |

### `GET /admin/exchanges` — query params

- `type` — `DIRECT` | `MARKETPLACE` | `URGENT`
- `status` — `PENDING` | `ACCEPTED` | `CANCELLED`
- `adminState` — `UNTREATED` | `TREATED` | `REJECTED` | `AWAITING_INFORMATION`
- `page` / `page_size`
- `activeCourse`, `activeCurricularYear`, `activeStates` — admin filters

Legacy mapping:

- `GET /exchange/direct/?page=&page_size=` → `GET /admin/exchanges?type=DIRECT&page=&page_size=`
- `GET /exchange/urgent/?page=&page_size=` → `GET /admin/exchanges?type=URGENT&page=&page_size=`
- `GET /exchange/admin/marketplace?page=&page_size=` → `GET /admin/exchanges?type=MARKETPLACE&page=&page_size=` (or keep `/admin/marketplace` as an alias)
- `GET /exchange/admin/statistics/` → `GET /admin/exchanges/statistics`
- `PUT /exchange/admin/request/<str:request_type>/<int:id>/accept/` → `POST /admin/exchanges/:id/accept`
- `PUT /exchange/admin/request/<str:request_type>/<int:id>/reject/` → `POST /admin/exchanges/:id/reject`
- `PUT /exchange/admin/request/<str:request_type>/<int:id>/awaiting-information/` → `POST /admin/exchanges/:id/awaiting-information`
- `GET /exchange/export/csv` → `GET /admin/exchanges/export.csv`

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
occurrences in the admin's `AdminOccurrence` rows.

### Response shape

List responses return an array of request objects (`[]` when the student has
no requests). Detail and create responses return one request object. Each
option carries the occurrence `(id, year)` pair and the course-unit fields the
UI renders; `enrolling: true` adds the occurrence and `false` drops it. Every
option also carries its own `adminState`, and the request carries `status` and
`adminState`:

- Per-option `adminState`: `UNTREATED` (waiting for an admin), `TREATED`
  (accepted), `REJECTED` (rejected) or `CANCELLED` (withdrawn by the student
  before any decision).
- Request `status` (the outcome): `PENDING`, `ACCEPTED`, `REJECTED`,
  `PARTIALLY_ACCEPTED` or `CANCELLED`.
- Request `adminState` (progress, not outcome): `UNTREATED` while nothing was
  decided, `PARTIALLY_TREATED` while some options wait, `TREATED` once every
  option was handled, whichever way.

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
        "courseUnit": {
          "id": 42,
          "acronym": "BD",
          "name": "Bases de Dados",
          "semester": 1
        }
      },
      "enrolling": true,
      "adminState": "UNTREATED"
    },
    {
      "occurrence": {
        "id": 124,
        "year": 2025,
        "courseUnit": {
          "id": 43,
          "acronym": "COMP",
          "name": "Computação",
          "semester": 2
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

Withdraws a `PENDING` request whose options are all still `UNTREATED`: every
option becomes `CANCELLED` and the request `status` becomes `CANCELLED`. It does
not delete the row. A successful withdrawal answers `204` with no body. An
unknown id answers `404 enrollment-request-not-found`, another student's request
answers `403 forbidden`, and a request that is already `ACCEPTED`, `REJECTED`,
`PARTIALLY_ACCEPTED` or `CANCELLED` answers `409 enrollment-request-not-pending`.
When an admin already decided at least one option, the whole request cannot be
called "cancelled" anymore: the answer is `409 enrollment-request-partially-decided`
and the student must cancel the remaining options one by one.

### `DELETE /enrollment-requests/:id/options/:occurrenceId/:occurrenceYear`

Cancels one option of a `PENDING` request, addressed by its occurrence
`(occurrenceId, occurrenceYear)` pair. Only an `UNTREATED` option can be
cancelled: `TREATED`, `REJECTED` and `CANCELLED` are final, and an applied
enrollment is never undone by this call. No enrollment is written, because a
waiting option never created one. The request is recomputed from its options, so
cancelling the last waiting option closes it as `CANCELLED`, while cancelling
one of several leaves it `PENDING`. The response is the updated request (`200`).

| Status | Code                                | Meaning                                                                  |
| ------ | ----------------------------------- | ------------------------------------------------------------------------ |
| `401`  | `unauthorized`                      | No session                                                               |
| `403`  | `forbidden`                         | The request belongs to another student                                   |
| `404`  | `enrollment-request-not-found`      | Unknown request id                                                       |
| `404`  | `enrollment-option-not-found`       | The request has no option for that `(occurrenceId, occurrenceYear)` pair |
| `409`  | `enrollment-option-already-decided` | An admin already decided the option, or another call cancelled it        |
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

Decides every `UNTREATED` option inside the admin's scope in one transaction,
applies the enrollment writes they imply, then recomputes the request from all
its options. Options another admin already decided are left untouched. The
response is the updated request, with `userId` and `userName`, and per-option
`adminState`.

Per option:

- `enrolling: true` enrolls the student in one class of the occurrence, the one
  with the lowest id. If the student is already in a class of that occurrence,
  nothing is added, so the schedule shows the course unit once.
- `enrolling: false` removes the student from every class of the occurrence.

The request-level outcome follows from the options after the decisions. A
`CANCELLED` option (withdrawn by the student) is ignored in the outcome but
still counts as not waiting, so it never keeps a request `PENDING`:

| Options after the call                                      | `status`             | `adminState`        |
| ----------------------------------------------------------- | -------------------- | ------------------- |
| Some still `UNTREATED` (another admin's scope)              | `PENDING`            | `PARTIALLY_TREATED` |
| Every option decided, all `TREATED`                         | `ACCEPTED`           | `TREATED`           |
| Every option decided, all `REJECTED`                        | `REJECTED`           | `TREATED`           |
| Every option decided, mix of `TREATED`/`REJECTED`           | `PARTIALLY_ACCEPTED` | `TREATED`           |
| Every option `CANCELLED` (or withdrawn plus cancelled rest) | `CANCELLED`          | unchanged           |

`adminState` tracks progress, not the outcome: it is `TREATED` once no option is
left waiting, even when the admins disagreed. The outcome lives in `status`.

If an enrolling option in scope points to an occurrence with no classes, nothing
is changed and the answer is `409 occurrence-has-no-classes`. A database failure
leaves both the enrollments and the request unchanged.

### `POST /admin/enrollment-requests/:id/reject`

Marks every `UNTREATED` option inside the admin's scope as `REJECTED` without
changing enrollments, then recomputes the request the same way as accept. A
request whose options all end up `REJECTED` becomes `status` `REJECTED` with
`adminState` `TREATED`; one that still has options waiting becomes `PENDING`
with `adminState` `PARTIALLY_TREATED`. The response is the updated request, with
`userId` and `userName`.

`TREATED`, `REJECTED` and `CANCELLED` are final per option: a decided option is
never overwritten. `PARTIALLY_TREATED` is not final, because its remaining
options still wait for their own admin.

### Errors for accept and reject

The checks run in this order: unknown id, scope, state.

| Status | Code                             | When                                                                                                        |
| ------ | -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `401`  | `unauthorized`                   | No session                                                                                                  |
| `403`  | `forbidden`                      | Not an admin, or none of the request's options is in the admin's scope (`SUPERUSER` is never outside scope) |
| `404`  | `enrollment-request-not-found`   | Unknown id                                                                                                  |
| `409`  | `enrollment-request-not-pending` | The request is not `PENDING`, its `adminState` is `TREATED`, or every option in scope is already decided    |
| `409`  | `occurrence-has-no-classes`      | Accept only: an enrolling option in scope has an occurrence with no classes                                 |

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

Scope comes only from the `AdminCourse` and `AdminOccurrence` tables. Being admin
of a course does not give admin rights over its occurrences. A user with no scope
gets an empty array.

`SUPERUSER` passes the admin check but gets no special access here. It only sees
the rows in the scope tables, so with no rows it gets `[]`.

### `GET /admin/courses` — response

Ordered by `acronym`.

```json
[
  {
    "id": 22841,
    "acronym": "L.EIC",
    "name": "Licenciatura em Engenharia Informática e Computação",
    "courseType": "B",
    "year": 2026,
    "url": "https://sigarra.up.pt/feup/pt/cur_geral.cur_view?pv_ano_lectivo=2026&pv_curso_id=22841",
    "faculties": ["feup"]
  }
]
```

### `GET /admin/occurrences` — response

Ordered by `year` (newest first), then `id`. Each item has the course unit
`acronym`, `name` and `courseUnitYear`. An occurrence is the `(id, year)` pair,
because Sigarra reuses the id across years.

```json
[
  {
    "id": 586990,
    "courseUnitId": 31,
    "courseId": 22841,
    "year": 2026,
    "ects": 6,
    "url": "https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=586990",
    "hash": "",
    "acronym": "BD",
    "name": "Bases de Dados",
    "courseUnitYear": 2
  }
]
```

Legacy mapping:

- `GET /exchange/admin/courses/` → `GET /admin/courses`
- `GET /exchange/admin/course_units/` → `GET /admin/occurrences`

---

## 13. WebSocket (collaborative planner sessions) — future reference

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

## 14. Compatibility-only / legacy endpoints

These are called by the current frontend but should be removed once the frontend is migrated.

| Legacy route                   | New route                 | Notes                                                                         |
| ------------------------------ | ------------------------- | ----------------------------------------------------------------------------- |
| `GET /csrf/`                   | —                         | Not needed with HTTP-only session cookies + CORS; drop after frontend cleanup |
| `GET /oidc-auth/authenticate/` | `GET /v1/auth/login`      | Frontend login redirect                                                       |
| `POST /oidc-auth/logout/`      | `POST /v1/auth/logout`    | Frontend logout                                                               |
| `POST /sigarra_login/`         | `POST /v1/auth/dev-login` | Dev-only; rename and guard behind env flag                                    |

---

## 15. Full legacy-to-new route map

| Legacy route                                                                    | New route                                              | Notes                                             |
| ------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------- |
| `GET /faculty/`                                                                 | `GET /v1/faculties`                                    |                                                   |
| `GET /course/<int:year>`                                                        | `GET /v1/courses?year=`                                |                                                   |
| `GET /course/<int:course_id>/groups`                                            | —                                                      | Dropped: course groups removed                    |
| `GET /course_group/<int:course_group_id>/course_units`                          | —                                                      | Dropped: course groups removed                    |
| `GET /course_units/<int:course_id>/<int:year>/<int:semester>/`                  | `GET /v1/courses/:id/occurrences?year=&semester=`      |                                                   |
| `GET /info/`                                                                    | `GET /v1/auth/me`                                      |                                                   |
| `GET /auth/info/`                                                               | `GET /v1/auth/me`                                      |                                                   |
| `GET /csrf/`                                                                    | —                                                      | Drop after frontend cleanup                       |
| `GET /student/schedule`                                                         | `GET /v1/users/me/schedule`                            |                                                   |
| `PUT /student/schedule`                                                         | `PUT /v1/users/me/schedule/refresh`                    |                                                   |
| `GET /student/exchange/sent/`                                                   | `GET /v1/users/me/exchanges?role=sent`                 |                                                   |
| `GET /student/exchange/received/`                                               | `GET /v1/users/me/exchanges?role=received`             |                                                   |
| `GET /student/<str:nmec>/<int:course_id>/metadata`                              | `GET /v1/students/:nmec/courses/:courseId/metadata`    |                                                   |
| `GET /student/course_units/eligible`                                            | `GET /v1/users/me/eligible-occurrences`                |                                                   |
| `GET /student/exchange/eligible`                                                | `GET /v1/users/me/eligible-occurrences`                | ⚠️ Not a real legacy endpoint; frontend bug       |
| `GET /student/<str:nmec>/photo`                                                 | `GET /v1/students/:nmec/photo`                         |                                                   |
| `GET /exchange/verify/<str:token>`                                              | `POST /v1/exchanges/verify/:token`                     |                                                   |
| `GET /student_data/<str:codigo>/`                                               | —                                                      | Absorbed into `/auth/callback` or Sigarra adapter |
| `GET /exchange/marketplace/`                                                    | `GET /v1/exchanges?type=MARKETPLACE`                   |                                                   |
| `POST /exchange/marketplace/`                                                   | `POST /v1/exchanges`                                   | body `type: MARKETPLACE`                          |
| `POST /exchange/direct/`                                                        | `POST /v1/exchanges`                                   | body `type: DIRECT`                               |
| `POST /exchange/urgent/`                                                        | `POST /v1/exchanges`                                   | body `type: URGENT`                               |
| `GET /exchange/direct/<int:id>`                                                 | `GET /v1/exchanges/:id`                                |                                                   |
| `PUT /exchange/direct/<int:id>`                                                 | `POST /v1/exchanges/:id/accept`                        |                                                   |
| `GET /exchange/direct/validate/<int:id>`                                        | `POST /v1/exchanges/:id/revalidate`                    | or `GET`                                          |
| `GET /exchange/direct/?page=&page_size=`                                        | `GET /v1/admin/exchanges?type=DIRECT&page=&page_size=` |                                                   |
| `GET /exchange/urgent/?page=&page_size=`                                        | `GET /v1/admin/exchanges?type=URGENT&page=&page_size=` |                                                   |
| `PUT /exchange/<str:request_type>/<int:id>/cancel/`                             | `DELETE /v1/exchanges/:id`                             |                                                   |
| `PUT /exchange/urgent/`                                                         | `PUT /v1/exchanges/:id/message`                        | Update urgent request message                     |
| `GET /exchange/export/csv`                                                      | —                                                      | Dropped by decision                               |
| `POST /exchange/related/`                                                       | `GET /v1/exchanges/:id/related`                        |                                                   |
| `POST /exchange/<int:exchange_id>/revalidate/`                                  | `POST /v1/exchanges/:id/revalidate`                    |                                                   |
| `GET /course_unit/<int:course_unit_id>/exchange/metadata`                       | `GET /v1/occurrences/:id/exchange-metadata`            |                                                   |
| `GET /course_unit/<int:course_unit_id>/`                                        | `GET /v1/occurrences/:id`                              | or `/course-units/:id` for the abstract template  |
| `GET /class/<int:course_unit_id>/`                                              | `GET /v1/occurrences/:id/classes`                      |                                                   |
| `GET /professors/<int:slot>/`                                                   | `GET /v1/slots/:id/professors`                         |                                                   |
| `GET /course_unit/hash`                                                         | `GET /v1/occurrences/hashes`                           |                                                   |
| `POST /course_unit/enrollment/`                                                 | `POST /v1/enrollment-requests`                         |                                                   |
| `GET /course_unit/enrollment/?page=&page_size=`                                 | `GET /v1/admin/enrollment-requests?page=&page_size=`   |                                                   |
| `GET /exchange/admin/courses/`                                                  | `GET /v1/admin/courses`                                |                                                   |
| `GET /exchange/admin/course_units/`                                             | `GET /v1/admin/occurrences`                            |                                                   |
| `GET /exchange/admin/classes/`                                                  | —                                                      | Dropped by decision                               |
| `GET /exchange/admin/statistics/`                                               | `GET /v1/admin/exchanges/statistics`                   |                                                   |
| `GET /exchange/admin/marketplace`                                               | `GET /v1/admin/exchanges?type=MARKETPLACE`             | or keep `/admin/marketplace` alias                |
| `GET /exchange/admin/course_unit/periods/`                                      | —                                                      | Dropped by decision                               |
| `GET /exchange/admin/courses/periods/`                                          | —                                                      | Dropped by decision                               |
| `POST /exchange/admin/course_unit/<int:course_unit_id>/period/`                 | `POST /v1/occurrences/:id/periods`                     |                                                   |
| `POST /exchange/admin/course/<int:course_id>/period/`                           | `POST /v1/courses/:id/periods`                         |                                                   |
| `PUT /exchange/admin/course_unit/<int:course_unit_id>/period/<int:period_id>/`  | `PUT /v1/occurrences/:id/periods/:periodId`            |                                                   |
| `PUT /exchange/admin/course/<int:course_id>/period/<int:period_id>/`            | `PUT /v1/courses/:id/periods/:periodId`                |                                                   |
| `PUT /exchange/admin/request/<str:request_type>/<int:id>/reject/`               | `POST /v1/admin/exchanges/:id/reject`                  |                                                   |
| `PUT /exchange/admin/request/<str:request_type>/<int:id>/accept/`               | `POST /v1/admin/exchanges/:id/accept`                  |                                                   |
| `PUT /exchange/admin/request/<str:request_type>/<int:id>/awaiting-information/` | `POST /v1/admin/exchanges/:id/awaiting-information`    |                                                   |
| `GET /oidc-auth/authenticate/`                                                  | `GET /v1/auth/login`                                   | Frontend redirect                                 |
| `POST /oidc-auth/logout/`                                                       | `POST /v1/auth/logout`                                 |                                                   |
| `POST /sigarra_login/`                                                          | `POST /v1/auth/dev-login`                              | Dev-only                                          |

---

## 16. Suggested implementation order

1. **Auth**: `GET /auth/login`, `GET /auth/callback`, `GET /auth/me`
2. **Catalog read-only**: `GET /faculties`, `GET /courses`, `GET /courses/:id/occurrences`, `GET /occurrences/:id/classes`, `GET /occurrences/hashes`
3. **Student state**: `GET /users/me/schedule`, `PUT /users/me/schedule/refresh`, `GET /users/me/enrollments`, `GET /users/me/eligible-occurrences`, `GET /users/me/exchange-eligible-occurrences`
4. **Planner state**: `GET /users/me/planner-state/:year`, `PUT /users/me/planner-state/:year`
5. **Exchanges**: `POST /exchanges`, `GET /exchanges/:id`, `DELETE /exchanges/:id`, `POST /exchanges/:id/accept`, `POST /exchanges/:id/claim`
6. **Admin**: `GET /admin/exchanges`, `POST /admin/exchanges/:id/accept|reject|awaiting-information`, `GET /admin/exchanges/statistics`
7. **Enrollment requests**: `POST /enrollment-requests`, `GET /admin/enrollment-requests`, admin accept/reject
8. **Period management**: `POST /occurrences/:id/periods`, `POST /courses/:id/periods`
9. **Compatibility shims**: `/oidc-auth/*`, `/sigarra_login/` (only if frontend is not migrated yet)
10. **Future**: Socket.IO collaboration, CSV export

---

## 17. Final implementation set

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
