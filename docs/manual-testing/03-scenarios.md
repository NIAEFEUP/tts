# 03 — Multi-User Scenarios, State Setup and API Recipes

Single clicks cannot test a swap. Exchange is a **multi-actor state machine**, so these scripts
use two or three independent browser profiles plus an admin profile.

Before running anything, read `README.md` §0 (legacy UI vs `/v1`). Scenario `SC-01` is for the
legacy UI (Track B). `SC-02` onward are the **new backend** (`/v1`) and can run today through
`curl` or Postman, independent of the UI migration.

---

## 1. Actors and profiles

| Actor    | NMEC        | Role  | Profile          | Data                                      |
| -------- | ----------- | ----- | ---------------- | ----------------------------------------- |
| Alice    | `202300999` | USER  | Chrome profile A | L.EIC classes `1LEIC01` on ALGA/FP/FSC/MD |
| Bruno    | `202301999` | USER  | Chrome profile B | L.EIC classes `1LEIC02` on ALGA/FP/FSC/MD |
| Carla    | `202302999` | USER  | Chrome profile C | same classes as Alice (third party)       |
| Admin    | `202303640` | ADMIN | Chrome profile D | admin scope seeded                        |
| Gabriela | `202306999` | USER  | optional         | M.EIC classes `1MEIC01`                   |
| Henrique | `202307999` | USER  | optional         | M.EIC classes `1MEIC02`                   |

The seeded classes are exact opposites:

| Occurrence | Course | Class id | Class     | Alice | Bruno |
| ---------- | ------ | -------- | --------- | ----- | ----- |
| `586980`   | ALGA   | 1        | `1LEIC01` | ✅    |       |
| `586980`   | ALGA   | 2        | `1LEIC02` |       | ✅    |
| `586981`   | FP     | 3        | `1LEIC01` |       | ✅    |
| `586981`   | FP     | 4        | `1LEIC02` | ✅    |       |
| `586982`   | FSC    | 5        | `1LEIC01` | ✅    |       |
| `586982`   | FSC    | 6        | `1LEIC02` |       | ✅    |
| `586983`   | MD     | 7        | `1LEIC01` | ✅    |       |
| `586983`   | MD     | 8        | `1LEIC02` |       | ✅    |

Occurrence year is **2026** for all seeded rows.

Mint sessions (see `README.md` §2.2) and save the tokens:

```bash
mint() { # mint <NMEC>
  local NMEC=$1
  local TOKEN=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')
  local HASH=$(printf %s "$TOKEN" | shasum -a 256 | awk '{print $1}')
  docker exec tts-postgres-1 psql -U tts -d tts -q -c \
    "insert into \"Session\" (\"tokenHash\",\"userId\",\"createdAt\",\"expiresAt\")
     values ('$HASH','$NMEC',now(),now()+interval '30 days');"
  printf %s "$TOKEN"
}

ALICE=$(mint 202300999)
BRUNO=$(mint 202301999)
CARLA=$(mint 202302999)
ADMIN=$(mint 202303640)
echo "ALICE=$ALICE"; echo "BRUNO=$BRUNO"; echo "CARLA=$CARLA"; echo "ADMIN=$ADMIN"
```

Cookie helper (in a test shell):

```bash
BASE=http://localhost:3000
alice() { curl -sS -b "session=$ALICE" -H 'Content-Type: application/json' "$@"; }
bruno() { curl -sS -b "session=$BRUNO" -H 'Content-Type: application/json' "$@"; }
carla() { curl -sS -b "session=$CARLA" -H 'Content-Type: application/json' "$@"; }
admin() { curl -sS -b "session=$ADMIN" -H 'Content-Type: application/json' "$@"; }
```

Browser profiles: instead of `curl`, add the cookie `session=<token>` (HttpOnly) for
`localhost` in each profile, then reload `http://localhost:3100`.

---

## 2. Scenario template

For each scenario record:

| Field                    | Example                                          |
| ------------------------ | ------------------------------------------------ |
| ID                       | `SC-02`                                          |
| Actors                   | Alice (creator) · Bruno (claimer)                |
| Preconditions            | periods open; Alice in class 5; Bruno in class 6 |
| Data setup               | see commands                                     |
| Steps                    | numbered                                         |
| Expected after each step | HTTP status + DB state + UI state                |
| Cleanup                  | reseed or SQL                                    |
| Cases covered            | `API-45` …                                       |

Always capture the response body and status. A 404/422 is data.

---

## 3. Scenarios

### SC-01 — Direct exchange through the legacy UI (Track B only)

> Only valid if the frontend is pointed at the legacy Django backend. On the new backend the
> first click fails with 404 (see `README.md` §0). Keep this script as the parity reference.

**Preconditions:** Track B environment; Alice and Bruno both enrolled as in §1; FSC exchange
period open; both profiles signed in.

| #   | Actor       | Action                                              | Expected                                                        |
| --- | ----------- | --------------------------------------------------- | --------------------------------------------------------------- |
| 1   | Alice       | `/exchange` → Pedidos → Criar pedido                | Create screen; eligible units listed                            |
| 2   | Alice       | Disciplina + → check FSC → Confirmar                | FSC request card; origin `1LEIC01`                              |
| 3   | Alice       | Toggle “Tenho pessoas com quem trocar” ON           | Student picker appears                                          |
| 4   | Alice       | Choose Bruno                                        | Destination becomes `1LEIC02`; grid previews it                 |
| 5   | Alice       | Submeter pedido                                     | Confirmation view; direct copy (emails)                         |
| 6   | Alice       | Submeter pedido                                     | Acceptance view; Bruno receives email / request in Recebidos    |
| 7   | Bruno       | `/exchange` → Pedidos → Recebidos → expand FSC card | “Ainda não aceitaste.”; Aceitar visible                         |
| 8   | Bruno       | Aceitar                                             | Toast; badge pending; motive “others have not accepted”         |
| 9   | Alice       | Reload Recebidos                                    | Request accepted; both schedules swapped (legacy executes move) |
| 10  | Alice/Bruno | Check schedules                                     | FSC classes swapped; no conflicts                               |
| 11  | Admin       | `/admin` → Trocas entre estudantes                  | Accepted direct exchange listed                                 |
| 12  | Alice       | Try to cancel after acceptance                      | No cancel control                                               |

**Variants:** Bruno rejects by ignoring (expiry/admin); Carla is a third party in the same class;
one participant already changed class before accepting (expect invalidation).

**Expected on new backend:** step 1 works, step 5 fails (404) with “Erro desconhecido”.

---

### SC-02 — Marketplace offer lifecycle through `/v1` (new backend)

**Preconditions:** all periods open; Alice in class 5; Bruno in class 6.

| #   | Actor  | Call                                                                                                                      | Expected                                                                                           |
| --- | ------ | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | Alice  | `POST /v1/exchanges` `{type:MARKETPLACE, items:[{occurrenceId:586982, occurrenceYear:2026, fromClassId:5, toClassId:6}]}` | `201`; offer `OPEN`; no cycle; `fromClassId=5`, `toClassId=6`                                      |
| 2   | Alice  | Repeat step 1                                                                                                             | `409 duplicate-request`                                                                            |
| 3   | Alice  | Repeat with `?replace=true`                                                                                               | `201`; old offer `CANCELLED`; new offer `OPEN`                                                     |
| 4   | Bruno  | `GET /v1/exchanges?type=MARKETPLACE`                                                                                      | Alice's offer present; `creator.id=202300999`                                                      |
| 5   | Alice  | `GET /v1/exchanges?type=MARKETPLACE`                                                                                      | Own offer absent                                                                                   |
| 6   | Carla  | `GET /v1/exchanges?type=MARKETPLACE`                                                                                      | Offer absent (Carla not in class 6)                                                                |
| 7   | Admin  | `GET /v1/exchanges?type=MARKETPLACE`                                                                                      | Offer present (admins see all)                                                                     |
| 8   | Bruno  | `POST /v1/exchanges/{id}/claim`                                                                                           | `201` cycle `PENDING/UNTREATED/MARKETPLACE` with 2 reciprocal items; offer `MATCHED`; target Bruno |
| 9   | Alice  | `POST /v1/exchanges/{id}/accept`                                                                                          | `200`; Alice's item `ACCEPTED`; cycle still `PENDING`                                              |
| 10  | Alice  | Repeat accept                                                                                                             | `200` idempotent; unchanged                                                                        |
| 11  | Bruno  | `POST /v1/exchanges/{id}/accept`                                                                                          | `200`; cycle `ACCEPTED`; both items `ACCEPTED`                                                     |
| 12  | Admin  | `GET /v1/users/me/exchanges` as each actor                                                                                | Offer visible to creator/target; cycle attached                                                    |
| 13  | Anyone | Check `Enrollment` rows                                                                                                   | **Unchanged** — the new model records the swap but does not execute it                             |
| 14  | Alice  | `DELETE /v1/exchanges/{id}`                                                                                               | `409 cycle-accepted`                                                                               |
| 15  | Bruno  | `DELETE /v1/exchanges/{id}/claim`                                                                                         | `409 cycle-accepted`                                                                               |

**Cleanup:** `bun run db:seed:demo` or delete the offer/cycle rows.

**Important:** step 13 is a product gap, not a test error. Record it as an S2 finding if the
product is expected to move students automatically.

---

### SC-03 — Claim withdrawal, creator rejection, offer cancellation

| #   | Actor | Call                                           | Expected                                                                                             |
| --- | ----- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1   | Alice | Create marketplace offer 5→6                   | `201` id                                                                                             |
| 2   | Bruno | Claim                                          | `201`; offer `MATCHED`                                                                               |
| 3   | Bruno | `DELETE /v1/exchanges/{id}/claim`              | `200`; offer `OPEN`; target null; old cycle `CANCELLED` with reason “Claim withdrawn by the claimer” |
| 4   | Bruno | Repeat withdraw                                | `409 no-pending-cycle` (not 403)                                                                     |
| 5   | Bruno | Claim again                                    | `201` new cycle                                                                                      |
| 6   | Alice | `DELETE /{id}/claim` (creator rejects claimer) | `200`; offer `OPEN`; reason “Claim rejected by the offer creator”                                    |
| 7   | Alice | `DELETE /{id}`                                 | `200`; offer `CANCELLED`                                                                             |
| 8   | Alice | Repeat cancel                                  | `409 offer-closed`                                                                                   |
| 9   | Carla | `DELETE /{id}`                                 | `403 forbidden` (not creator/admin)                                                                  |
| 10  | Bruno | Claim cancelled offer                          | `409 offer-not-open`                                                                                 |
| 11  | Admin | Cancel an OPEN offer                           | `200`; reason “Cancelled by an admin”                                                                |

Also test: claim own offer (`400 own-offer`); claim while not enrolled in `toClass`
(`400 not-enrolled`); claim when creator no longer holds `fromClass` (`409 creator-not-enrolled`);
claim an URGENT id (`404 not-found`, hidden on purpose).

---

### SC-04 — Revalidation after the world changes

**Preconditions:** offer created and claimed (SC-02 steps 1–8).

| #   | Actor | Setup / call                                                           | Expected                                                                                                                                      |
| --- | ----- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | —     | `DELETE FROM "Enrollment" WHERE "userId"='202301999' AND "classId"=6;` | Bruno no longer holds class 6                                                                                                                 |
| 2   | Alice | `POST /v1/exchanges/{id}/revalidate`                                   | `200 {valid:false}`; Bruno item `INVALID` with reason “Participant is no longer enrolled…”; other item `CANCELLED`; cycle + offer `CANCELLED` |
| 3   | Alice | Accept / cancel / withdraw                                             | `409 no-pending-cycle` or `cycle-accepted` depending on state                                                                                 |
| 4   | —     | Reseed                                                                 | Restore enrollment                                                                                                                            |

**Variant A (timetable clash only):** keep both enrollments but move one participant into a class
whose slots overlap an existing class. Revalidate → `200 valid:true` and `conflicts` non-empty;
statuses unchanged; conflicts are informational only.

**Variant B (all valid):** revalidate immediately after claim → `200 valid:true`; only
`lastValidatedAt` changes; statuses unchanged.

**Variant C (stranger):** Carla calls revalidate → `403 forbidden`.

**Variant D (accepted cycle):** accept all, then revalidate → `409 cycle-accepted`.

---

### SC-05 — Urgent offer and the admin gap

| #   | Actor | Call                                                                        | Expected                                                          |
| --- | ----- | --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 1   | Alice | `POST /v1/exchanges` `{type:URGENT, message:"Medical reason", items:[...]}` | `201 OPEN` with message                                           |
| 2   | Alice | `POST` same URGENT without message                                          | `422 validation-error`                                            |
| 3   | Alice | `PUT /v1/exchanges/{id}/message` 1–2048 chars                               | `200` updated                                                     |
| 4   | Alice | `PUT` empty or >2048                                                        | `422`                                                             |
| 5   | Bruno | `PUT` message                                                               | `403 forbidden` (even admin is forbidden)                         |
| 6   | Bruno | `PUT` message on a MARKETPLACE offer                                        | `409 not-urgent`                                                  |
| 7   | Alice | Cancel the offer then edit message                                          | `409 offer-not-open`                                              |
| 8   | Bruno | Claim URGENT id                                                             | `404 not-found` (URGENT is not claimable)                         |
| 9   | Admin | `POST /v1/admin/exchanges/{id}/accept`                                      | **404 not mounted**                                               |
| 10  | Admin | `GET /v1/admin/exchanges`                                                   | **404 not mounted**                                               |
| 11  | Admin | Use the legacy UI `/admin`                                                  | Legacy list may show it if Track B; on new backend endless loader |

Record the missing admin exchange operations as a blocker: urgent requests cannot be approved in
the new system yet.

---

### SC-06 — Enrollment request lifecycle

| #   | Actor | Call                                                                                                     | Expected                                                              |
| --- | ----- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1   | Alice | `POST /v1/enrollment-requests` `{options:[{occurrenceId:586983, occurrenceYear:2026, enrolling:false}]}` | `201 PENDING/UNTREATED` (drop MD)                                     |
| 2   | Alice | Repeat same payload                                                                                      | `400 duplicate-enrollment-request`                                    |
| 3   | Alice | `GET /v1/enrollment-requests`                                                                            | Request listed newest first                                           |
| 4   | Alice | `DELETE /v1/enrollment-requests/{id}`                                                                    | `204`; status `CANCELLED`                                             |
| 5   | Alice | Repeat delete                                                                                            | `409 enrollment-request-not-pending`                                  |
| 6   | Alice | Create again                                                                                             | `201` (cancelled request no longer blocks)                            |
| 7   | Admin | `GET /v1/admin/enrollment-requests`                                                                      | Request in scope; only scoped options                                 |
| 8   | Admin | `POST /v1/admin/enrollment-requests/{id}/reject`                                                         | `200`; `status=PENDING`; `adminState=REJECTED`; enrollments unchanged |
| 9   | Admin | Accept after reject                                                                                      | `409 enrollment-request-not-pending`                                  |
| 10  | Alice | Create a fresh request                                                                                   | `201`                                                                 |
| 11  | Admin | `POST .../accept`                                                                                        | `200`; `status=ACCEPTED`; `adminState=TREATED`; drop executed         |
| 12  | Alice | Check enrollments                                                                                        | MD enrollment removed                                                 |
| 13  | Alice | Delete accepted request                                                                                  | `409 enrollment-request-not-pending`                                  |

**Variants:** enroll into an occurrence already held → `400 already-enrolled`; enroll into an
occurrence with no classes → admin accept `409 occurrence-has-no-classes`; closed period →
`400 exchange-period-closed`; 21 options → `422`; unknown occurrence → `404`.

**Out-of-scope admin:** an admin without scope over the occurrence gets `403` on accept/reject and
sees an empty list.

---

### SC-07 — Exchange period lifecycle

| #   | Actor          | Setup / call                                                | Expected                                            |
| --- | -------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| 1   | —              | Close all periods (SQL in README §4)                        | Eligible occurrences become empty                   |
| 2   | Alice          | `POST /v1/exchanges`                                        | `400 exchange-period-closed`                        |
| 3   | Bruno          | Claim an existing OPEN offer                                | `400 exchange-period-closed` (checked before state) |
| 4   | Alice          | `POST /v1/enrollment-requests`                              | `400 exchange-period-closed`                        |
| 5   | —              | Re-open periods                                             | Eligible list returns                               |
| 6   | Admin          | `POST /v1/occurrences/586982/periods?year=2026` valid range | `201`; reads back                                   |
| 7   | Admin          | Repeat overlapping window                                   | `409 exchange-period-overlap`                       |
| 8   | Admin          | Create with start ≥ end                                     | `400 invalid-period-range`                          |
| 9   | Alice          | Create a PENDING enrollment request in that occurrence      | `201`                                               |
| 10  | Admin          | Edit the period so the request would fall outside           | `409 exchange-period-has-pending-requests`          |
| 11  | Admin          | Delete that period                                          | `409 exchange-period-has-pending-requests`          |
| 12  | Admin          | Create course-wide period `POST /v1/courses/22841/periods`  | `201` one row per occurrence; transaction           |
| 13  | Non-admin      | Attempt any period write                                    | `403 forbidden`                                     |
| 14  | Admin no scope | Attempt any period write                                    | `403 forbidden`                                     |

Also test `POST /v1/courses/:id/periods` for a course with no occurrences → `201 []`.

---

### SC-08 — Concurrency and race conditions

Run each with two shells hitting the same id at the same time.

| #   | Race                                                        | Expected                                                                                                                 |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1   | Bruno and Carla both claim the same OPEN offer              | One `201`; one `409 already-claimed`; exactly one live cycle                                                             |
| 2   | Bruno claims while Alice cancels                            | Either claim wins then cancel cancels the cycle, or cancel wins and claim is `409 offer-not-open`; never two live cycles |
| 3   | Bruno accepts while Alice withdraws the claim               | One succeeds; the other is `409` (`no-pending-cycle` / `cycle-accepted`)                                                 |
| 4   | Both participants accept simultaneously                     | Both `200`; cycle ends `ACCEPTED` once                                                                                   |
| 5   | Revalidate while another user accepts                       | Revalidate may `409`; record outcome; no partial state                                                                   |
| 6   | Two tabs submit the same marketplace offer                  | One `201`; one `409 duplicate-request`                                                                                   |
| 7   | Two tabs submit the same enrollment request                 | One `201`; one `400 duplicate-enrollment-request`                                                                        |
| 8   | Admin accepts an enrollment request while student withdraws | One wins; accept may `409 not-pending`; no half-applied enrollments                                                      |
| 9   | Period closes between page load and submit                  | `400 exchange-period-closed`; UI shows failure                                                                           |

After each race, verify:

- exactly one live cycle for the offer;
- no duplicate items/participants;
- no enrollment changes from exchange operations;
- every losing call returns a typed error code (not 500).

---

### SC-09 — Email verification link (legacy)

Requires Track B: the new backend does not mount `/exchange/verify/:token`.

| #   | Actor | Action                                            | Expected                                                |
| --- | ----- | ------------------------------------------------- | ------------------------------------------------------- |
| 1   | Alice | Create a direct exchange (legacy UI)              | Email link generated by legacy                          |
| 2   | Bruno | Open link `/exchange/verify/<base64>`             | Spinner → success; exchange participant marked accepted |
| 3   | Bruno | Reload                                            | Legacy returns non-OK; generic invalid state            |
| 4   | Bruno | Reuse token as Alice                              | Invalid state                                           |
| 5   | —     | Expire/invalidate the exchange then open the link | Expired copy + Revalidar a troca                        |
| 6   | Bruno | Click Revalidar while legacy returns 404          | Toast says success anyway; verify email                 |
| 7   | —     | Open `/exchange/verify/!!!`                       | `atob` throws; invalid state                            |
| 8   | —     | Open `/exchange/verify/`                          | 404 page                                                |

On new backend every token yields the invalid state because the endpoint 404s.

---

### SC-10 — Schedule refresh (new backend)

| #   | Actor | Call                                                                       | Expected                                                                      |
| --- | ----- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1   | Alice | `PUT /v1/users/me/schedule/refresh` with no Sigarra credentials configured | `500 internal-error`; enrollments unchanged                                   |
| 2   | Alice | Configure a real Sigarra service account and refresh                       | `200 {refreshed:true, enrollmentCount}`                                       |
| 3   | Alice | Refresh when Sigarra returns a class not in the catalog                    | `409 schedule-classes-not-found` naming the class; **no partial replacement** |
| 4   | Alice | `GET /v1/users/me/schedule` + eligible occurrences                         | Both reflect the new enrollments                                              |
| 5   | —     | In the UI click refresh while a create draft is open                       | Draft closes; baseline resets; no stale draft                                 |
| 6   | —     | Force `unauthorized`                                                       | Toast session expired                                                         |
| 7   | —     | Make the post-refresh GET fail                                             | “Horário atualizado, mas não foi possível recarregá-lo”                       |

---

### SC-11 — Planner persistence and two tabs

| #   | Action                                                                             | Expected                                              |
| --- | ---------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 1   | Select a major, add 4 courses, pick classes, lock one, rename options 1–2, reorder | All persisted in localStorage                         |
| 2   | Reload                                                                             | Same state                                            |
| 3   | Open a second tab                                                                  | Same state initially                                  |
| 4   | Change option/class in tab A; interact in tab B                                    | No `storage` event; tab B overwrites with stale state |
| 5   | Clear `niaefeup-tts.current-visit` in tab A and reload                             | Entire localStorage cleared; defaults                 |
| 6   | Set `multiple-options` to invalid JSON and reload                                  | Defaults restored                                     |
| 7   | Set `selected-option` to 99 and reload                                             | Possible crash; record                                |
| 8   | Sign out and sign in as another user in the same profile                           | Previous planner data remains                         |

---

### SC-12 — Session and auth matrix

| #   | Setup       | Action                              | Expected                                                |
| --- | ----------- | ----------------------------------- | ------------------------------------------------------- |
| 1   | Anonymous   | Open `/planner` and `/exchange`     | Login cards; no protected fetch                         |
| 2   | Anonymous   | Open `/admin`                       | Full-page redirect to `/v1/auth/login` (503 raw in dev) |
| 3   | USER        | Open `/admin`                       | Redirect `/exchange`                                    |
| 4   | ADMIN       | Open `/admin`                       | Admin shell                                             |
| 5   | Signed in   | Expire/delete session row then act  | 401; signed-out UI after revalidation                   |
| 6   | Signed in   | Delete `session` cookie then reload | Signed out                                              |
| 7   | Two devices | Log in both; log out one            | Other device remains until its next revalidation        |
| 8   | Dev login   | Wrong Sigarra password              | Console only; no visible error                          |
| 9   | OIDC        | Cancel consent                      | Callback error page; no session                         |
| 10  | OIDC        | Return after >10 min                | `oidc-state-mismatch`                                   |
| 11  | Any         | Login from `/exchange`              | Return lands on `/planner` (no `return_to` sent)        |
| 12  | Any         | Logout                              | Cookie cleared; planner local data remains              |

---

## 4. API recipes (new backend)

All recipes assume `BASE`, `ALICE`, `BRUNO`, `CARLA`, `ADMIN` are set as in §1.

### 4.1 Identity and data sanity

```bash
alice "$BASE/v1/users/me"
alice "$BASE/v1/users/me/eligible-occurrences"
alice "$BASE/v1/users/me/schedule"
alice "$BASE/v1/users/me/enrollments"
```

### 4.2 Marketplace: create → browse → claim → accept

```bash
# Alice creates 5 -> 6 on FSC (occurrence 586982, year 2026)
OFFER=$(alice -X POST "$BASE/v1/exchanges" \
  -d '{"type":"MARKETPLACE","items":[{"occurrenceId":586982,"occurrenceYear":2026,"fromClassId":5,"toClassId":6}]}')
echo "$OFFER"
ID=$(echo "$OFFER" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')

# Bruno sees it (must be enrolled in class 6)
bruno "$BASE/v1/exchanges?type=MARKETPLACE"

# Bruno claims
bruno -X POST "$BASE/v1/exchanges/$ID/claim"

# Each side accepts
alice -X POST "$BASE/v1/exchanges/$ID/accept"
bruno -X POST "$BASE/v1/exchanges/$ID/accept"

# Inspect
alice "$BASE/v1/users/me/exchanges?role=all"
bruno "$BASE/v1/users/me/exchanges?role=received"
```

### 4.3 Withdraw, cancel, revalidate

```bash
bruno -X DELETE "$BASE/v1/exchanges/$ID/claim"   # reopen
alice -X DELETE "$BASE/v1/exchanges/$ID"         # cancel
alice -X POST  "$BASE/v1/exchanges/$ID/revalidate"
```

### 4.4 Urgent

```bash
URG=$(alice -X POST "$BASE/v1/exchanges" \
  -d '{"type":"URGENT","message":"Medical reason","items":[{"occurrenceId":586982,"occurrenceYear":2026,"fromClassId":5,"toClassId":6}]}')
UID=$(echo "$URG" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
alice -X PUT "$BASE/v1/exchanges/$UID/message" -d '{"message":"Updated reason"}'
```

### 4.5 Enrollment request

```bash
REQ=$(alice -X POST "$BASE/v1/enrollment-requests" \
  -d '{"options":[{"occurrenceId":586983,"occurrenceYear":2026,"enrolling":false}]}')
RID=$(echo "$REQ" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')

alice "$BASE/v1/enrollment-requests"
alice -X DELETE "$BASE/v1/enrollment-requests/$RID"

# Admin
admin "$BASE/v1/admin/enrollment-requests?page=1&page_size=20&activeStates=UNTREATED,AWAITING_INFORMATION"
admin -X POST "$BASE/v1/admin/enrollment-requests/$RID/accept"
admin -X POST "$BASE/v1/admin/enrollment-requests/$RID/reject"
```

### 4.6 Periods

```bash
# Read
admin "$BASE/v1/occurrences/586982/periods?year=2026"
admin "$BASE/v1/courses/22841/periods"

# Create an occurrence period
admin -X POST "$BASE/v1/occurrences/586982/periods?year=2026" \
  -d '{"startsAt":"2026-12-01T00:00:00.000Z","endsAt":"2026-12-31T23:59:59.000Z"}'

# Course-wide (one per occurrence)
admin -X POST "$BASE/v1/courses/22841/periods" \
  -d '{"startsAt":"2026-12-01T00:00:00.000Z","endsAt":"2026-12-31T23:59:59.000Z"}'
```

### 4.7 Negative/edge requests to run deliberately

```bash
# Wrong type
alice "$BASE/v1/exchanges"
alice "$BASE/v1/exchanges?type=DIRECT"
# Bad pagination
alice "$BASE/v1/exchanges?type=MARKETPLACE&page=0"
alice "$BASE/v1/exchanges?type=MARKETPLACE&limit=101"
# Bad classesFilter (not base64 JSON pairs)
alice "$BASE/v1/exchanges?type=MARKETPLACE&classesFilter=notbase64"
# Missing year
alice "$BASE/v1/occurrences/586982/classes"
# Auth ordering: anonymous + bad body -> 401 not 422
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$BASE/v1/exchanges" -d '{}'
# Legacy UI paths on new backend -> 404
curl -s -o /dev/null -w '%{http_code}\n' -b "session=$ALICE" "$BASE/exchange/marketplace/"
```

---

## 5. Dimensions matrix

Execute every **P0** case against each row of the dimensions that can affect it. You do not need
the full cartesian product for P2 visual cases.

| Dimension          | Values                                                                          | Where it matters                                               |
| ------------------ | ------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Session            | anonymous · USER · ADMIN · SUPERUSER · expired · backend down                   | all guarded pages; admin; exchange                             |
| Data volume        | 0 · 1 · 10 (one page) · 11+ (has next) · 100+                                   | lists; filters; pagination; planner                            |
| Response           | 200 · 201 · 204 · 400 · 401 · 403 · 404 · 409 · 422 · 500 · timeout · HTML      | every fetch/mutation                                           |
| Period             | open now · future · ended · overlapping · none                                  | create/claim/enroll/eligible                                   |
| Offer              | OPEN · MATCHED/PENDING · ACCEPTED · CANCELLED · EXPIRED (unused)                | view/cancel/claim/accept/revalidate                            |
| Item               | PENDING · ACCEPTED · CANCELLED · INVALID                                        | received/cycle views                                           |
| Enrollment request | PENDING/UNTREATED · AWAITING · ACCEPTED/TREATED · REJECTED · CANCELLED          | admin and student                                              |
| Viewport           | 360 · 390 · 768 · 1024 · 1440 · 200% zoom                                       | layout; click targets; exports                                 |
| Browser            | Chromium · Firefox · Safari desktop · iOS Safari · Android Chrome               | clipboard; dialogs; top-layer popovers; hover-only affordances |
| Flag               | `T_CLASS_CONFLICTS` false/true · `FEDERATED_AUTH` false/true · dev/prod/staging | conflicts; login; collab                                       |
| Network            | normal · slow 3G · offline · reconnect                                          | skeletons; retries; SWR focus                                  |
| Account history    | fresh storage · populated storage · previous account · semester rollover        | localStorage wipe; leakage                                     |

---

## 6. Exploratory charters (time-boxed, not scripted)

Use these after the scripted cases. Each charter is 30–60 minutes with a written log.

| Charter | Area            | Prompt                                                                                                                                  |
| ------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| CH-01   | Exchange create | Try to submit a move that the UI should not allow (null destination, class equal to origin, theory-only origin, student without class). |
| CH-02   | Exchange view   | Try to make the preview and the submitted payload disagree (hover then Esc, expand A then B, switch filters mid-preview).               |
| CH-03   | Multi-user      | Two people click at once on claim/accept/cancel/withdraw. Hunt for split-brain states.                                                  |
| CH-04   | Storage         | Corrupt, truncate, duplicate, and downgrade localStorage values; hunt for blank screens.                                                |
| CH-05   | Time            | Cross midnight, DST, semester rollover, period end, expired session.                                                                    |
| CH-06   | Mobile          | Complete a full exchange and a full enrollment on a phone; check hover-only features and clipboard.                                     |
| CH-07   | Admin           | Try to act on a stale request, an out-of-scope request, and an already-decided request.                                                 |
| CH-08   | Errors          | Throttle/abort every API call in DevTools and record which UI shows success anyway.                                                     |

---

## 7. After each scenario

- [ ] Reseed or clean up (`db:seed:demo`).
- [ ] Clear the browser profiles’ site data.
- [ ] Record DB assertions (`ExchangeRequest` status; cycle/item statuses; enrollment rows;
      `EnrollmentRequest` status/adminState).
- [ ] Attach the HAR and screenshots to the case IDs.
- [ ] File separate bugs for UI mismatch and backend state mismatch.
