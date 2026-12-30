# 04 — Backend API & State-Machine Checklist

Use this for API-level testing of the Elysia backend (the part that can run today). Every route
below is declared **without** the `/api` prefix; locally call `http://localhost:3000/...`, in a
deployment call `https://<host>/api/...`.

## 0. Global conventions — verify once

- [ ] Error envelope is always `{ "error": string, "code": string }`.
- [ ] `HttpError(code,message,status)` preserves status/code; 5xx messages become
      `Something went wrong` and details are logged server-side.
- [ ] Body/query/params schema failures and malformed JSON → `422 validation-error`
      (`Request failed validation`).
- [ ] Unmatched route → `404 { error: "Route not found", code: "not-found" }`.
- [ ] Unhandled error → `500 { error: "Something went wrong", code: "internal-error" }`.
- [ ] Auth middleware runs **before** validation: anonymous + malformed body on a protected route
      returns `401`, not `422`.
- [ ] Session cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production,
      `Max-Age=SESSION_TTL_DAYS*86400`.
- [ ] Raw session token is never stored; DB stores `sha256(token)`; expired sessions are deleted.
- [ ] CORS: only `ALLOWED_ORIGINS` gets `Access-Control-Allow-Origin`; credentials allowed;
      unlisted origin gets no CORS header.
- [ ] Exchange pagination envelope `{ page:{current,has_next,has_previous}, data }`; `page≥1`,
      `limit 1..100` (default 10).
- [ ] Admin enrollment pagination envelope `{ requests, page, pageSize, total, totalPages }`;
      `page≥1`, `page_size 1..100` (default 20).
- [ ] `GET /health` → `{status:"ok"}`; `GET /` → `{message:"Hello from tts-be!"}`.
- [ ] `GET /openapi` exists only when `NODE_ENV!=="production"`.

---

## 1. Auth

| ☐   | Method | Path                       | Auth         | Success                                                     | Errors                                                                                                           |
| --- | ------ | -------------------------- | ------------ | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| ☐   | GET    | `/v1/auth/login`           | public       | `302` to IdP; sets `oidc_state` + `oidc_return_to` (10 min) | `503 oidc-not-configured`                                                                                        |
| ☐   | GET    | `/v1/auth/callback`        | public       | `302` to sanitized `return_to`; sets `session`              | `401 oidc-auth-error` · `400 oidc-missing-code` · `400 oidc-state-mismatch` · `502 oidc-callback-failed` · `503` |
| ☐   | GET    | `/v1/auth/me`              | session      | `200 {signed:true,id,name,email,isAdmin,role}`              | `401 unauthorized`                                                                                               |
| ☐   | GET    | `/v1/users/me`             | session      | exact alias of `/v1/auth/me`                                | `401`                                                                                                            |
| ☐   | POST   | `/v1/auth/dev-login`       | public (env) | `200 sessionUser`; sets cookie                              | `404` disabled · `503 dev-login-not-configured` · `401 invalid-credentials`                                      |
| ☐   | POST   | `/v1/auth/logout`          | public       | `200 {signed:false}`; revokes token                         | none                                                                                                             |
| ☐   | GET    | `/oidc-auth/authenticate/` | public       | `302 → /v1/auth/login`                                      | —                                                                                                                |
| ☐   | POST   | `/oidc-auth/logout/`       | public       | `200 {signed:false}`                                        | —                                                                                                                |
| ☐   | GET    | `/auth/info/`              | public       | legacy `{signed,...}`; `eligible_exchange:false`            | —                                                                                                                |
| ☐   | POST   | `/sigarra_login/`          | public (env) | `200 {message,user}`; sets cookie                           | `404` · `503` · `401`                                                                                            |

Checks:

- [ ] `return_to` accepted only for the configured frontend origin; external → fallback to frontend root.
- [ ] `up2020...` and `2020...` resolve to the same NMEC.
- [ ] Dev-login body override works; no body uses `SIGARRA_USERNAME/PASSWORD`.
- [ ] Logout is idempotent; replaying the old token gets 401.
- [ ] `/auth/info/` signed-out returns `{signed:false}`, signed-in includes `username/name/is_admin`.
- [ ] Roles come from the DB only; login never grants admin.

---

## 2. Catalog

All require a session unless noted.

| ☐   | Method | Path                               | Params                   | Success                         | Errors                                                                           |
| --- | ------ | ---------------------------------- | ------------------------ | ------------------------------- | -------------------------------------------------------------------------------- |
| ☐   | GET    | `/v1/faculties`                    | —                        | `200` ordered by acronym        | `401`                                                                            |
| ☐   | GET    | `/v1/faculties/:acronym`           | acronym                  | `200`                           | `404 faculty-not-found`                                                          |
| ☐   | GET    | `/v1/faculties/:acronym/courses`   | `year` int?              | `200` list / `[]`               | `404` · `422`                                                                    |
| ☐   | GET    | `/v1/courses`                      | `year` int? `faculty`?   | `200` ordered                   | `422`                                                                            |
| ☐   | GET    | `/v1/courses/:id`                  | int                      | `200`                           | `422` · `404 course-not-found`                                                   |
| ☐   | GET    | `/v1/courses/:id/units`            | int                      | `200` / `[]`                    | `404` · `422`                                                                    |
| ☐   | GET    | `/v1/courses/:id/occurrences`      | `year`? `semester` 1\|2  | `200` newest year first         | `404` · `422`                                                                    |
| ☐   | GET    | `/v1/courses/:id/periods`          | int                      | `200` distinct periods          | `404` · `422`                                                                    |
| ☐   | POST   | `/v1/courses/:id/periods`          | body `{startsAt,endsAt}` | `201` one per occurrence / `[]` | `400 invalid-period-range` · `401` · `403` scope · `404` · `409 overlap` · `422` |
| ☐   | GET    | `/v1/course-units/:id`             | int                      | `200`                           | `404 course-unit-not-found` · `422`                                              |
| ☐   | GET    | `/v1/course-units/:id/occurrences` | int                      | `200` newest first              | `404` · `422`                                                                    |

Checks:

- [ ] `faculty=UNKNOWN` on `/courses` returns `[]`, not 404.
- [ ] `year=abc` / `semester=3` → 422.
- [ ] Course with no occurrences → `POST periods` returns `201 []`.
- [ ] Course period POST creates one row per occurrence **transactionally**.
- [ ] Admin course scope is required for course-period writes; occurrence scope does not grant it.

---

## 3. Occurrences, classes, slots, roster

| ☐   | Method | Path                                    | Params                      | Success                                     | Errors                                                                                                   |
| --- | ------ | --------------------------------------- | --------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| ☐   | GET    | `/v1/occurrences/hashes`                | `ids` required CSV          | `200 [{occurrenceId,year,hash}]`            | `422`                                                                                                    |
| ☐   | GET    | `/v1/occurrences/:id`                   | `year` required             | `200 occurrenceWithUnit`                    | `404` · `422`                                                                                            |
| ☐   | GET    | `/v1/occurrences/:id/periods`           | `year` required             | `200` ordered                               | `404` · `422`                                                                                            |
| ☐   | GET    | `/v1/occurrences/:id/classes`           | `year` required             | `200 occurrence + classes/slots/professors` | `404` · `422`                                                                                            |
| ☐   | GET    | `/v1/occurrences/:id/students`          | `year` required             | `200` roster; caller excluded; deduped      | `401` · `404` · `422`                                                                                    |
| ☐   | GET    | `/v1/occurrences/:id/slots`             | `year` required             | `200` slots with classes                    | `404` · `422`                                                                                            |
| ☐   | GET    | `/v1/occurrences/:id/exchange-metadata` | `year` required             | `200 occurrence + classes + period`         | `404` · `422`                                                                                            |
| ☐   | POST   | `/v1/occurrences/:id/periods`           | `year` required; body dates | `201`                                       | `400` · `401` · `403` · `404` · `409 overlap` · `422`                                                    |
| ☐   | PUT    | `/v1/occurrences/:id/periods/:periodId` | body dates                  | `200`                                       | `400` · `401` · `403` · `404 exchange-period-not-found` · `409 overlap` · `409 pending-requests` · `422` |
| ☐   | DELETE | `/v1/occurrences/:id/periods/:periodId` | —                           | `204`                                       | `401` · `403` · `404` · `409 pending-requests`                                                           |
| ☐   | GET    | `/v1/classes/:id`                       | int                         | `200 classWithSlots`                        | `404` · `422`                                                                                            |
| ☐   | GET    | `/v1/classes/:id/students`              | int                         | **admin** `200`                             | `401` · `403` · `404` · `422`                                                                            |
| ☐   | GET    | `/v1/slots/:id`                         | int                         | `200 slotDetails`                           | `404` · `422`                                                                                            |
| ☐   | GET    | `/v1/slots/:id/professors`              | int                         | `200` / `[]`                                | `404` · `422`                                                                                            |

Checks:

- [ ] `ids` missing / malformed / out of int4 → 422; `ids=` → `[]`; unknown omitted; repeats deduped.
- [ ] Occurrence identity is `(id, year)`; same id wrong year → 404.
- [ ] `exchange-metadata.period` = open now (closing first), else next future, else `null`.
- [ ] Roster excludes the caller and lists each student once.
- [ ] Period update/delete rejects a period of another occurrence with `404`.
- [ ] Pending enrollment request inside the old window blocks update/delete with
      `409 exchange-period-has-pending-requests`; no partial write.
- [ ] Course period PUT/DELETE **do not exist** (`404`).

---

## 4. Current user / students

| ☐   | Method | Path                                            | Success                                   | Errors                                           |
| --- | ------ | ----------------------------------------------- | ----------------------------------------- | ------------------------------------------------ |
| ☐   | GET    | `/v1/users/me`                                  | `200 sessionUser`                         | `401`                                            |
| ☐   | GET    | `/v1/users/me/enrollments`                      | `200` nested occurrence/class/slots       | `401`                                            |
| ☐   | GET    | `/v1/users/me/eligible-occurrences`             | `200` open-period enrollments sorted      | `401`                                            |
| ☐   | GET    | `/v1/users/me/schedule`                         | `200` schedule entries sorted             | `401`                                            |
| ☐   | PUT    | `/v1/users/me/schedule/refresh`                 | `200 {refreshed:true,enrollmentCount}`    | `401` · `409 schedule-classes-not-found` · `500` |
| ☐   | GET    | `/v1/users/me/exchanges`                        | `200` page; `role/status/type/page/limit` | `401` · `422`                                    |
| ☐   | GET    | `/v1/students/:nmec`                            | `200 {name}`                              | `401` · `404`                                    |
| ☐   | GET    | `/v1/students/:nmec/photo`                      | `302` to Sigarra                          | `401` · `404`                                    |
| ☐   | GET    | `/v1/students/:nmec/schedule`                   | `200`                                     | `401` · `403` · `404`                            |
| ☐   | GET    | `/v1/students/:nmec/courses/:courseId/metadata` | **admin** `200 {courseId,festId}`         | `401` · `403` · `404` · `422`                    |

Checks:

- [ ] Eligible occurrences exclude enrollments whose period is closed; sorted year desc then id.
- [ ] Schedule refresh is all-or-nothing: missing Sigarra classes → 409 and enrollments unchanged.
- [ ] `/users/me/exchanges` role semantics: `sent` creator, `received` target, `all` either.
- [ ] Student schedule allowed for admin, self, or a student sharing an `(occurrenceId, year)`;
      stranger 403.
- [ ] `up` prefix and bare NMEC are equivalent.
- [ ] Check order is 401 → 404 → 403.

---

## 5. Exchanges — endpoint tests

| ☐   | Method | Path                           | Success                       | Errors                                        |
| --- | ------ | ------------------------------ | ----------------------------- | --------------------------------------------- |
| ☐   | GET    | `/v1/exchanges`                | `200` page                    | `401` · `422`                                 |
| ☐   | POST   | `/v1/exchanges`                | `201` flat offer              | `400` · `401` · `403` · `404` · `409` · `422` |
| ☐   | GET    | `/v1/exchanges/:id`            | `200`                         | `401` · `403` · `404`                         |
| ☐   | PUT    | `/v1/exchanges/:id/message`    | `200`                         | `401` · `403` · `404` · `409` · `422`         |
| ☐   | POST   | `/v1/exchanges/:id/claim`      | `201` cycle                   | `400` · `401` · `404` · `409` · `422`         |
| ☐   | DELETE | `/v1/exchanges/:id/claim`      | `200` offer OPEN              | `403` · `404` · `409`                         |
| ☐   | POST   | `/v1/exchanges/:id/accept`     | `200` cycle                   | `403` · `404` · `409`                         |
| ☐   | DELETE | `/v1/exchanges/:id`            | `200` CANCELLED               | `403` · `404` · `409`                         |
| ☐   | POST   | `/v1/exchanges/:id/revalidate` | `200 {valid,conflicts,cycle}` | `403` · `404` · `409`                         |

### 5.1 Browse

- [ ] `type` required and must be `MARKETPLACE`; missing/wrong → 422.
- [ ] Own offers excluded.
- [ ] Non-admin sees only offers whose `toClass` they are enrolled in; admin sees all others.
- [ ] `status` defaults `OPEN`; `CANCELLED`/`MATCHED` visible when requested.
- [ ] `occurrence` filters by occurrence id.
- [ ] `courseUnitNameFilter` = comma-separated occurrence ids; OR semantics.
- [ ] `classesFilter` = base64 JSON `[[acronym,[classNames…]],…]`; malformed base64/JSON/shape → 422.
- [ ] `page=0` / `limit=101` / non-numeric → 422.
- [ ] Response order newest first (`createdAt`, then id).

### 5.2 Create

- [ ] MARKETPLACE with one item → `201`; `status OPEN`; no items/cycle in response.
- [ ] URGENT with message 1–2048 → `201`; message stored.
- [ ] URGENT without message or >2048 → `422`; MARKETPLACE with message → `422`.
- [ ] DIRECT → `400 type-not-supported`.
- [ ] `items` 0 or 2 → `422`.
- [ ] `fromClassId === toClassId` → `400 invalid-class`.
- [ ] Class from another occurrence → `400 invalid-class`.
- [ ] Unknown occurrence → `404 not-found`.
- [ ] Closed period → `400 exchange-period-closed`.
- [ ] Creator not enrolled in `fromClassId` → `400 not-enrolled`.
- [ ] Body `userId` different from session → `403 forbidden`.
- [ ] Identical open offer → `409 duplicate-request`.
- [ ] `?replace=true` cancels identical open offer then creates; `?replace=false` keeps 409.
- [ ] Unknown query values → `422`.

### 5.3 Detail / message

- [ ] Creator, target, admin → `200`; other signed-in → `403`; unknown → `404`.
- [ ] Message update: creator of URGENT OPEN → `200`.
- [ ] Non-creator (including admin) → `403`.
- [ ] Non-URGENT → `409 not-urgent`.
- [ ] Non-OPEN → `409 offer-not-open`.
- [ ] Empty/missing/>2048 → `422`.

### 5.4 Claim

- [ ] Valid marketplace offer + open period + both enrollments + closed 2-person permutation →
      `201` cycle `PENDING/UNTREATED/MARKETPLACE`; 2 participants; 2 reciprocal items;
      offer `MATCHED`; `targetUserId` set.
- [ ] Own offer → `400 own-offer`.
- [ ] Closed period → `400 exchange-period-closed` (checked before type/state).
- [ ] URGENT id / unknown id → `404 not-found`.
- [ ] Already claimed / has live cycle → `409 already-claimed`.
- [ ] CANCELLED/EXPIRED → `409 offer-not-open`.
- [ ] Creator no longer in `fromClass` → `409 creator-not-enrolled`.
- [ ] Claimer not in `toClass` → `400 not-enrolled`.
- [ ] Moves not a closed permutation → `400 invalid-permutation`.
- [ ] Two concurrent claims → one 201, one 409, exactly one live cycle.

### 5.5 Withdraw claim

- [ ] Claimer, creator, or admin on MATCHED/PENDING → `200`; offer `OPEN`; target null; cycle and
      items `CANCELLED` with the correct reason.
- [ ] Stranger → `403`.
- [ ] Unknown → `404`.
- [ ] OPEN / CANCELLED / EXPIRED / no live cycle → `409 no-pending-cycle` (not 403).
- [ ] Double withdraw → `409`.
- [ ] Accepted cycle → `409 cycle-accepted`.
- [ ] Simulated stale claim id → `409 claim-changed`.

### 5.6 Accept

- [ ] Each participant accepts their side → items `ACCEPTED` with `acceptedAt`.
- [ ] Cycle becomes `ACCEPTED` only when every item is accepted.
- [ ] Repeat accept → `200` unchanged.
- [ ] Stranger / admin non-participant → `403`.
- [ ] Unknown → `404`.
- [ ] Unclaimed / cancelled cycle → `409 no-pending-cycle`.
- [ ] No enrollment rows change.

### 5.7 Cancel

- [ ] Creator OPEN → `200 CANCELLED`.
- [ ] Creator/admin MATCHED PENDING → `200`; live cycle/items cancelled with the correct reason.
- [ ] Claimer → `403`.
- [ ] Unknown → `404`.
- [ ] Already CANCELLED/EXPIRED → `409 offer-closed`.
- [ ] Accepted cycle → `409 cycle-accepted`.

### 5.8 Revalidate

- [ ] All participants still enrolled in `fromClass` → `200 valid:true`; only
      `lastValidatedAt` changes.
- [ ] One participant lost `fromClass` → `200 valid:false`; failing item `INVALID` with the fixed
      reason; other items `CANCELLED`; cycle and offer `CANCELLED`.
- [ ] Timetable clash only → `200 valid:true` with non-empty `conflicts`; statuses unchanged.
- [ ] Creator/target/admin allowed; stranger → `403`.
- [ ] Unknown → `404`.
- [ ] Unclaimed/cancelled → `409 no-pending-cycle`; accepted → `409 cycle-accepted`.
- [ ] Same-occurrence lesson pairs are skipped in `conflicts`.
- [ ] No enrollment rows change.

### 5.9 Model invariants

- [ ] An offer has exactly one move; no cycle/items until claim.
- [ ] At most one live cycle per offer.
- [ ] `EXPIRED` is never written by any endpoint or job.
- [ ] `cycle.adminState` stays `UNTREATED` on creation; no HTTP writer changes it.
- [ ] After withdraw, `/users/me/exchanges` may still return the old cancelled cycle (mapper chooses
      live else first cycle) — record actual shape.
- [ ] No email/notification/socket is emitted by any transition.

---

## 6. Enrollment requests

| ☐   | Method | Path                          | Success                     | Errors                        |
| --- | ------ | ----------------------------- | --------------------------- | ----------------------------- |
| ☐   | GET    | `/v1/enrollment-requests`     | `200` own list newest first | `401`                         |
| ☐   | POST   | `/v1/enrollment-requests`     | `201 PENDING/UNTREATED`     | `400` · `401` · `404` · `422` |
| ☐   | GET    | `/v1/enrollment-requests/:id` | `200` owner                 | `401` · `403` · `404`         |
| ☐   | DELETE | `/v1/enrollment-requests/:id` | `204` CANCELLED             | `401` · `403` · `404` · `409` |

- [ ] Body `options` 1..20; 0/21 → 422.
- [ ] Duplicate `(occurrenceId, occurrenceYear)` in payload → `400 duplicate-enrollment-option`.
- [ ] Unknown occurrence → `404 occurrence-not-found`.
- [ ] Closed period → `400 exchange-period-closed`.
- [ ] `enrolling:true` for a held occurrence → `400 already-enrolled`.
- [ ] `enrolling:false` without an enrollment → allowed.
- [ ] Any existing non-cancelled request option for the occurrence → `400 duplicate-enrollment-request`
      (regardless of enrolling/drop and only within the user).
- [ ] Withdraw only from `PENDING`; second withdraw → `409 enrollment-request-not-pending`.
- [ ] ACCEPTED/CANCELLED delete → 409.
- [ ] Another student's GET/DELETE → 403.
- [ ] Cancelled requests are visible in the list but do not block new requests.

---

## 7. Admin

| ☐   | Method | Path                                       | Success                | Errors                                              |
| --- | ------ | ------------------------------------------ | ---------------------- | --------------------------------------------------- |
| ☐   | GET    | `/v1/admin/courses`                        | `200` scoped / `[]`    | `401` · `403`                                       |
| ☐   | GET    | `/v1/admin/occurrences`                    | `200` scoped / `[]`    | `401` · `403`                                       |
| ☐   | GET    | `/v1/admin/enrollment-requests`            | `200` page             | `400 invalid-active-states` · `401` · `403` · `422` |
| ☐   | POST   | `/v1/admin/enrollment-requests/:id/accept` | `200 ACCEPTED/TREATED` | `401` · `403` · `404` · `409`                       |
| ☐   | POST   | `/v1/admin/enrollment-requests/:id/reject` | `200 PENDING/REJECTED` | `401` · `403` · `404` · `409`                       |

- [ ] Non-admin → 403; anonymous → 401; admin without scope → empty list.
- [ ] Course scope does not grant occurrence scope.
- [ ] Admin list only non-cancelled requests with ≥1 in-scope option; only in-scope options shown.
- [ ] `activeCourse` + `activeCurricularYear` must match the same option.
- [ ] `activeStates` case-insensitive; unknown value → `400 invalid-active-states`.
- [ ] Accept: every option must be in scope; one outside → 403.
- [ ] Accept applies in one transaction:
  - enroll → lowest class id if not already in any class of the occurrence;
  - drop → removes all enrollments of that occurrence;
  - no classes in occurrence → `409 occurrence-has-no-classes`, nothing changes.
- [ ] Reject: status stays `PENDING`; `adminState=REJECTED`; no enrollment changes; final.
- [ ] Accept/reject already decided → `409 enrollment-request-not-pending`.
- [ ] `AWAITING_INFORMATION` is decidable but has **no HTTP writer**.
- [ ] Admin exchange operations are **not mounted**: `/v1/admin/exchanges*` → 404.

---

## 8. Exchange state machine (reference)

```
Offer:   (none) --POST /exchanges MARKETPLACE|URGENT--> OPEN
         OPEN --POST /:id/claim--> MATCHED + PENDING cycle
         MATCHED --DELETE /:id/claim--> OPEN + cycle CANCELLED
         OPEN|MATCHED --DELETE /:id--> CANCELLED
         PENDING cycle --POST /:id/revalidate invalid--> CANCELLED
         EXPIRED: never written

Cycle:   (none) --claim--> PENDING
         PENDING --accept by all--> ACCEPTED
         PENDING --cancel/withdraw/invalid revalidate--> CANCELLED
         ACCEPTED --cancel/withdraw/revalidate--> 409 cycle-accepted

Item:    PENDING --accept--> ACCEPTED
         PENDING --cancel/withdraw--> CANCELLED
         PENDING --invalid revalidate--> INVALID (failing) / CANCELLED (collateral)
```

Who can do what:

| Action         | Actor                       | Main preconditions                                                 |
| -------------- | --------------------------- | ------------------------------------------------------------------ |
| Create         | session user                | open period; enrolled in fromClass; from≠to; type rules            |
| Browse         | session                     | type=MARKETPLACE; own excluded; takeable unless admin              |
| Read           | creator/target/admin        | —                                                                  |
| Edit message   | creator                     | URGENT + OPEN                                                      |
| Claim          | anyone but creator          | MARKETPLACE OPEN; open period; both enrollments; valid permutation |
| Withdraw claim | claimer/creator/admin       | live PENDING cycle                                                 |
| Accept         | creator/target (not admin)  | live PENDING cycle                                                 |
| Cancel         | creator/admin (not claimer) | not CANCELLED/EXPIRED; cycle not ACCEPTED                          |
| Revalidate     | creator/target/admin        | live PENDING cycle                                                 |

No endpoint executes the exchange (moves enrollments), sends email, or emits a socket event.

---

## 9. Error code → expected consumer

| Code                                   | HTTP | Where                            | Frontend mapping today                               |
| -------------------------------------- | ---- | -------------------------------- | ---------------------------------------------------- |
| `unauthorized`                         | 401  | every protected route            | refresh: session-expired toast; elsewhere signed-out |
| `forbidden`                            | 403  | ownership/admin/scope            | fallback text                                        |
| `not-found`                            | 404  | unmatched route / domain         | fallback                                             |
| `validation-error`                     | 422  | schema/body/query                | enrollment: “O pedido não é válido…”                 |
| `internal-error`                       | 500  | uncaught / response schema       | refresh: “Ocorreu um erro…”                          |
| `oidc-not-configured`                  | 503  | login/callback                   | raw backend response                                 |
| `oidc-auth-error`                      | 401  | callback `error`                 | raw                                                  |
| `oidc-missing-code`                    | 400  | callback                         | raw                                                  |
| `oidc-state-mismatch`                  | 400  | callback                         | raw                                                  |
| `oidc-callback-failed`                 | 502  | callback                         | raw                                                  |
| `dev-login-not-configured`             | 503  | dev login                        | console only                                         |
| `invalid-credentials`                  | 401  | dev login                        | console only                                         |
| `course-not-found`                     | 404  | course routes                    | picker error                                         |
| `course-unit-not-found`                | 404  | course-unit routes               | —                                                    |
| `faculty-not-found`                    | 404  | faculty routes                   | —                                                    |
| `occurrence-not-found`                 | 404  | occurrence/enrollment/period     | enrollment mapped                                    |
| `class-not-found`                      | 404  | class routes                     | —                                                    |
| `slot-not-found`                       | 404  | slot routes                      | —                                                    |
| `student-not-found`                    | 404  | student routes                   | —                                                    |
| `student-course-metadata-not-found`    | 404  | student metadata                 | fallback links                                       |
| `exchange-period-not-found`            | 404  | period PUT/DELETE                | generic red box                                      |
| `schedule-classes-not-found`           | 409  | schedule refresh                 | mapped toast                                         |
| `invalid-period-range`                 | 400  | period writes                    | body error                                           |
| `exchange-period-overlap`              | 409  | period writes                    | body error                                           |
| `exchange-period-has-pending-requests` | 409  | period PUT/DELETE                | body error (if wired)                                |
| `type-not-supported`                   | 400  | create DIRECT                    | not mapped                                           |
| `invalid-class`                        | 400  | create                           | not mapped                                           |
| `exchange-period-closed`               | 400  | create/claim/enroll              | enrollment mapped; exchange shows unknown            |
| `not-enrolled`                         | 400  | create/claim                     | not mapped                                           |
| `duplicate-request`                    | 409  | create                           | mapped only via legacy `error` field, not `code`     |
| `offer-not-open`                       | 409  | claim/message                    | not mapped                                           |
| `already-claimed`                      | 409  | claim                            | not mapped                                           |
| `creator-not-enrolled`                 | 409  | claim                            | not mapped                                           |
| `own-offer`                            | 400  | claim                            | not mapped                                           |
| `invalid-permutation`                  | 400  | claim                            | not mapped                                           |
| `offer-closed`                         | 409  | cancel                           | not mapped                                           |
| `cycle-accepted`                       | 409  | cancel/withdraw/revalidate       | not mapped                                           |
| `claim-changed`                        | 409  | withdraw                         | not mapped                                           |
| `no-pending-cycle`                     | 409  | withdraw/accept/revalidate       | not mapped                                           |
| `not-urgent`                           | 409  | message                          | not mapped                                           |
| `duplicate-enrollment-option`          | 400  | enrollment create                | mapped                                               |
| `duplicate-enrollment-request`         | 400  | enrollment create                | mapped                                               |
| `already-enrolled`                     | 400  | enrollment create                | mapped                                               |
| `enrollment-request-not-found`         | 404  | enrollment detail/withdraw/admin | not mapped                                           |
| `enrollment-request-not-pending`       | 409  | withdraw/admin decision          | not mapped                                           |
| `invalid-active-states`                | 400  | admin list                       | not mapped                                           |
| `occurrence-has-no-classes`            | 409  | admin accept                     | not mapped                                           |
| `classes-overlap`                      | —    | **legacy only**                  | mapped                                               |
| `students-with-incorrect-classes`      | —    | **legacy only**                  | mapped                                               |

> Migration warning: `PreviewRequestForm` checks `json.error === "duplicate-request"` and the error
> map is keyed by `error`, while `/v1` puts the stable key in `code`. Switching the UI to `/v1`
> without adapting this breaks duplicate detection and most error copy.

---

## 10. Documented but not mounted (expect 404)

- [ ] `POST|GET /v1/exchanges/:id/related`
- [ ] `POST /v1/exchanges/verify/:token`
- [ ] `GET /v1/admin/exchanges`
- [ ] `GET /v1/admin/exchanges/statistics`
- [ ] `POST /v1/admin/exchanges/:id/accept|reject|awaiting-information|assign`
- [ ] `GET /v1/admin/marketplace`
- [ ] `GET/PUT /v1/users/me/planner-state/:year`
- [ ] `GET /v1/users/me/exchange-eligible-occurrences`
- [ ] `GET /info/` and `GET /csrf/`
- [ ] `PUT|DELETE /v1/courses/:id/periods/:periodId`
- [ ] Admin awaiting-information for enrollment requests
- [ ] CSV export
- [ ] Socket.IO handshake (`/socket.io/` → 404)

---

## 11. Role matrix

| Route group                     | anonymous | USER           | ADMIN | SUPERUSER | scope needed                      |
| ------------------------------- | --------- | -------------- | ----- | --------- | --------------------------------- |
| `/v1/auth/me`, `/v1/users/me/*` | 401       | ✅             | ✅    | ✅        | —                                 |
| Catalog reads                   | 401       | ✅             | ✅    | ✅        | —                                 |
| Period reads                    | 401       | ✅             | ✅    | ✅        | —                                 |
| Period writes                   | 401       | 403            | ✅    | ✅        | `AdminCourse` / `AdminOccurrence` |
| Exchanges (student)             | 401       | ✅             | ✅    | ✅        | —                                 |
| Admin scopes/list/decisions     | 401       | 403            | ✅    | ✅        | scope for decisions               |
| Class students                  | 401       | 403            | ✅    | ✅        | —                                 |
| Student schedule                | 401       | self/classmate | any   | any       | share occurrence or self/admin    |
| Student metadata                | 401       | 403            | ✅    | ✅        | —                                 |

---

## 12. Sign-off

- [ ] Every endpoint above has a happy-path result recorded.
- [ ] Every listed error code was triggered at least once.
- [ ] Every state transition in §8 was observed, including the forbidden ones.
- [ ] Enrollment rows were asserted unchanged after exchange claim/accept/cancel/revalidate.
- [ ] The 404 list in §10 was confirmed against the running server.
- [ ] The role matrix was confirmed with four separate sessions.
