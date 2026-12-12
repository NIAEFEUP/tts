# Coverage audit — `docs/manual-testing` manual test pack

> Read-only audit. No product code, pack file, issue, or PR was edited. Deliverables are this file and the three companions under `docs/manual-testing/audit/`.

## 0. Verdict

**MATERIALLY INCOMPLETE.**

The pack is unusually accurate about the *architecture* of the branch it describes: the legacy-endpoint blocker, the `/v1` route map, the exchange state machine, the seeded data and almost all exact UI copy check out against source. It is **not** a complete inventory of paths, and it contains a non-trivial set of expectations that are wrong in ways that can produce a false PASS.

- **270 distinct missing cases** are proposed in `missing-cases.csv` (P0 3 · P1 104 · P2 150 · P3 13), plus further P3-only observations summarised in `node-diff.md` rather than enumerated.
- **~70 cases or path-map/API-checklist statements are wrong or misleading** (`incorrect-or-stale.md`, 68 numbered rows); several would cause a tester to record a defect as a pass (`EX-74`, `EX-80`, `EX-144`, `EX-130`, `PL-93`, `PL-67`, `AD-24`, `AD-48`).
- Several **primary transitions have no case at all**, including the create flow's "choose a class" step (`EX.CR.5`), the entire Feedback dialog, the enrollment drop-list error/empty branches, and 14 mounted backend endpoints.
- The two headline claims that are true: **576 unique 16-column cases** and **94 distinct case nodes resolving in 01-path-map**; the 111-node and area-count claims also verify (see §2).

This is a strong draft, not a shippable definition of done.

## 1. Audited snapshot

| Item | Value |
| --- | --- |
| Code audited | detached worktree @ **`9591f73fa9eb14b8d0251dcdb6ffbea47d8f1bd6`** (`franpts2/869-update-revalidate-exchange`, 2026-12-12) |
| Pack audited | `origin/docs/1029-exchange-manual-test-pack` @ **`54693fa47eb610b41f8f444ed59ee2023fc63b69`** (PR #1055) |
| Docs PR base | `origin/beta` @ **`89200100658ab99968c72034b5812a2f9494897c`** (merge-base = beta tip) |
| Backend test proof | `bun run test` in `apps/backend` → **565 pass, 38 skip, 0 fail** (603 tests) after `contract:emit`; no DB writes |
| Pack files | the five files copied into the worktree, unmodified |

The docs branch is **beta + docs only**. It does not contain the feature commit the pack describes; see §6.

## 2. Mechanical verification of the pack's own claims

Parsed with Python from `02-cases.csv` and `01-path-map.md`.

| Claim | Result | Evidence |
| --- | --- | --- |
| 576 atomic cases | **TRUE** (576 rows) | CSV row count |
| 16 columns on every row | **TRUE** | all rows len 16 |
| unique IDs | **TRUE** | 576/576 unique |
| every `kind` in {happy,alt,error,edge} | **FALSE (1 row)** | `PL-122` has kind `" happy"` (leading space) |
| every `priority` in {P0,P1,P2} | **TRUE** | 57/334/185 |
| area counts (192/131/90/64/43/23/18/15) | **TRUE** | exact match |
| 111 path-map nodes | **TRUE under the pack's own convention** | 128 defined IDs − 10 `API.*` − 7 `XC.*` = 111 |
| every case `node` resolves | **TRUE** | 94 distinct nodes, 0 unresolved |
| every interactive control has ≥1 case | **FALSE** | Feedback form (8 controls), footer copyright link, avatar, verify CTA, admin edit-row switch, etc. |
| every mounted endpoint/error/state covered | **FALSE** | 14 mounted endpoints have no API case; ~12 wire codes have no case (area H) |
| exchange UI calls legacy `/exchange/*` | **TRUE** | `exchangeRequestService.ts`, `useMarketplaceRequests.tsx` |
| exchange cases cannot pass on `/v1` | **OVERSTATED** | ~55 exchange cases (shell, schedule, refresh, eligible, enrollments) are `/v1`-backed and passable; only Pedidos/create/verify/metadata are legacy |
| no direct exchange / admin / verify / related / socket | **TRUE (backend)** | `api.routes.ts` mounts 64 endpoints, none of these |
| enrollment list/withdraw "absent" | **FALSE at API level** | `GET /v1/users/me/enrollments`, `GET|DELETE /v1/enrollment-requests` are mounted; only the **UI** is absent |

Non-atomic rows (the "atomic" claim): `API-56`, `API-63`, `API-40`, `API-80`, `AD-32`, `AD-34` bundle 2–3 distinct outcomes/branches into one row.

## 3. Coverage matrix by area

Counts are derived from the nine source inventories (deduplicated within each area) and the 270 proposed cases. "Controls/states" is an approximate count of distinct interactive controls + conditional render branches + state transitions, not raw files. "Missing" is by **audit area** and rows overlap (one case can touch two areas); the authoritative per-`area` totals in the CSV are exchange 69 · planner 40 · API 70 · admin 46 · cross 18 · auth 8 · system 10 · static 9 = 270.

| Area | Controls/states (approx) | With ≥1 valid case | Missing cases proposed | Wrong/misleading | Duplicates/overlaps |
| --- | --- | --- | --- | --- | --- |
| A. Routing/auth/session/header/footer/static/verify/admin guard | ~120 | ~60 | 28 | 10 | 8 |
| B. Exchange shell/Pedidos/cards | ~75 | ~48 | 24 | 9 | 6 |
| C. Exchange create flow | ~120 | ~85 | 20 | 8 | 6 |
| D. Exchange enrollments | ~65 | ~42 | 28 | 6 | 3 |
| E. Schedule/conflicts | ~105 | ~65 | 17 | 6 | 0 (only overlaps) |
| F. Planner | ~150 | ~110 | 40 | 8 | 6 |
| G. Admin | ~115 | ~70 | 46 | 17 | 8 |
| H. Backend (64 endpoints + transitions/errors) | ~145 | ~85 | 70 | 6 | 4 |
| I. Cross-cutting | ~70 | ~45 | 18 | 5 | 6 |
| **Total** | **~865** | **~610** | **270** | **75** | **47** |

The biggest structural gap is **G/H/I**: admin still exercises legacy URLs as if they returned data, the API catalogue omits 14 mounted routes, and several backend flags/CORS/cookie behaviours have no case.

## 4. The 20 highest-risk missing cases

Each is specified in `missing-cases.csv` with precondition, steps, expected, kind, priority and actors.

1. **EX-220** — create flow's primary "choose a class" transition ("Escolher turma..." → class) has no case; only re-select/close edge cases exist. **P0**
2. **EX-260** — direct-exchange multi-user round-trip (Alice selects Bruno → submits → Bruno accepts in Recebidos → Alice reloads) has no case; the only multi-user direct flow is a scenario script, not an executable case. **P0**
3. **EX-224** — preview dialog in `CurrentView.NONE` (non-direct draft, related still loading) renders title only: no body, no submit, no cancel. **P1**
4. **EX-221** — class-menu `onMouseLeave` with a null origin (theory-only CU) calls `togglePreview(null, undefined)` → TypeError/blank screen. **P1**
5. **EX-234 / EX-236** — enrollment drop-list error and empty branches (`CourseUnitsError`, lock message) have no case. **P1**
6. **EX-237** — switching Inscrições → Pedidos and back silently loses all enroll/drop selections. **P1**
7. **EX-247** — a submitted enrollment request is invisible and cannot be withdrawn anywhere (API exists, UI does not). **P1**
8. **EX-242 / EX-243** — enrollment 401/500/offline paths show the generic fallback and keep selections; unmapped and untested. **P1**
9. **EX-195 / EX-196 / EX-197** — conflict gating variants: warning must allow `Propôr troca`, severe must disable it, and gating on first expansion may be one step late. **P1**
10. **EX-194** — exchange schedule lesson inspect/conflict popovers are never tested (EX.SC.2 has zero cases). **P1**
11. **PL-139** — hiding a conflicting lesson type does *not* clear conflict flags; `Propôr troca` can stay wrongly disabled. **P1**
12. **PL-157** — lock + `Remover Seleção` with no other class traps the course: lock button and trigger disabled, `Limpar` disabled. **P1**
13. **PL-155 / PL-134** — paste with unknown course/class fetch failure, and the first-click conflict race (inspect vs conflict modal). **P1**
14. **AD-100** — clicking pencil A then pencil B leaves row A in edit mode showing B's dates; save writes B to A's record. **P1**
15. **AD-87** — on `/v1`, Validar always returns invalid (404 treated as `valid:false`); no case records this deterministic outcome. **P1**
16. **AD-68** — admin has no mobile navigation and no visible logout at <768 px. **P1**
17. **XC-44/45/46** — the entire Feedback dialog (tabs, email, textarea, validation, success) is untested; SYS-16 only opens/closes it. **P1**
18. **API-142** — two concurrent claims: exactly one 201 and one 409, one live cycle. **P0**
19. **API-144/145/149/150** — enrollment/admin lifecycle gaps: unknown occurrence, withdraw accepted → 409, admin scope partially outside → 403, drop-accept removes enrollments. **P1**
20. **AUTH-27 / SYS-23** — production avatar hits legacy `/student/:nmec/photo` (404), and the header login control has no visible/accessible name. **P1**

## 5. False or misleading claims found

Full evidence and fixes are in `incorrect-or-stale.md`. The most consequential:

1. **README §1 line 128**: "Every row has 11 columns" — the file has **16** (`README.md:128` vs §5.1/actual header).
2. **README §2.3 line 242**: "period **writes** … 404 / not mounted" — `/v1` period writes **are** mounted (`POST /v1/courses/:id/periods`, `POST|PUT|DELETE /v1/occurrences/:id/periods[/:periodId]`). Only the admin UI uses legacy URLs.
3. **README §0**: "Exchange everything … cannot pass exchange cases on `/v1`" — the shell, schedule, refresh, eligible-occurrences and enrollment cases are `/v1`-backed and passable; only Pedidos/create/verify/metadata are legacy.
4. **`EX-74`**: accept success does **not** update the pending motive; it stays "Ainda não aceitaste." until reload (`ReceivedRequestCard.tsx:108-112`, `CommonCardHeader.tsx:129`).
5. **`EX-80`**: a received card does **not** show the viewer's options. `CommonCardHeader` filters `request.options` to the **issuer**, then the body filters to the viewer → usually zero rows (`CommonCardHeader.tsx:52-56`, `ReceivedRequestCard.tsx:66`).
6. **`EX-144`**: the related-preview `Esconder` control does not exist (`hideAbility={false}` at `RequestCard.tsx:101`), contradicting `EX-56`.
7. **`EX-130`**: closing the acceptance dialog and reopening shows the stale ACCEPTANCE screen; you **cannot** resubmit (`PreviewRequestForm.tsx:50,73-78,151-183`).
8. **`PL-93`**: "Limpar recovers" the lock+null trap is false when it was the only class (`Sidebar.tsx:55`, `ClassSelector.tsx:65,106`).
9. **`PL-67`**: non-empty invalid clipboard text does **not** reliably produce the invalid-text toast; `isValidURL` ignores its `forEach` return, so only an empty string is rejected (`PasteOption.tsx:129-142`).
10. **`AD-24` / `AD-48`**: on the new backend these legacy actions cannot succeed; "Validado agora mesmo" and "form closes" are unreachable.
11. **Path map `G.1.2`**: logout claims "navigation"; header logout only revalidates SWR — no navigation (`HeaderProfileDropdown.tsx:30-34`).
12. **Path map `G.1.6`**: "Scroll-to-top on route change" does not exist globally (per-page only).
13. **Path map `EX.SC.2`**: a warning conflict opens a **red error** alert, not amber (`ConflictsPopover.tsx:59`).
14. **Path map `EX.0.7`**: the desktop refresh is `hidden` until `lg` (1024), not `md` (768), because it lives inside `.schedule-area` (`schedule.css:3-5`).
15. **`API-32`**: steps say `PATCH`; no PATCH route exists — only `PUT`/`DELETE` (`occurrences.routes.ts:318,365`).
16. **04 checklist §9**: omits `empty-enrollment-request` (unreachable over HTTP), and the route table omits `401` on several delete/accept/revalidate rows.
17. **04 checklist §10**: lists "CSV export" as an unmounted **backend** route; CSV export is frontend-only.
18. **README §6 item 1**: "every exchange action 404s" is too broad (enrollment/schedule/refresh use `/v1`).

## 6. Beta drift (will make the pack stale after merge)

`origin/beta` is the **merge-base** of the docs branch and therefore does not contain `9591f73f`. After #1055 merges to beta, the following pack items describe code that is not on beta until the feature PR lands:

| Pack item | Missing on beta | Effect |
| --- | --- | --- |
| `API-56`, `04 §5.3` | `PUT /v1/exchanges/:id/message`, `update-exchange-message.ts` | 404 |
| `API-66/67/68`, `SC-04` | `POST /v1/exchanges/:id/revalidate`, `revalidate-cycle.ts`, `timetable-conflicts.ts` | 404 / no conflict list |
| `01 §8` message/revalidate edges | same | state machine describes non-existent transitions |
| `04 §9` `not-urgent`, `offer-not-open`, `cycle-accepted` (revalidate) | same | codes unreachable |
| `04 §3` period pending-request wording | unchanged, but feature tests only | fine |
| `endpoints.md` references | beta has 228 fewer lines | docs drift |

Frontend files are identical on beta, so the legacy-URL blocker still holds. **Merge order matters**: land the feature PR before or with #1055, or mark the above BLOCKED against beta.

## 7. Method and limits

- Nine parallel read-only subagents (A–I) inventoried source with `file:line`; findings were merged and deduplicated, then checked against the CSV programmatically.
- Backend route tests were executed read-only (no DB) to confirm mounted routes/statuses; `bun run test` = 565 pass / 0 fail.
- **UNVERIFIED**: seed counts (77 periods, 40 enrollments, demo exchange rows) were cross-checked against `seed-core.ts`/fixtures but not against a live database; legacy Django Track-B behaviour; deployment/Sentry/CORS behaviour outside nginx config; real Sigarra OIDC.
- "Code does X today" is distinguished from "product should do Y"; the latter is only noted where a wrong case would hide a defect.

## 8. Coverage evidence (no control marked covered without a case ID)

Every "covered" row above is backed by rows in `02-cases.csv`; the pack's own `node` column and the mechanical checks in §2 were used to confirm that each listed case resolves to the node it claims. Representative IDs per area:

| Area | Representative covering IDs |
| --- | --- |
| Routing/auth/session | SYS-01…18, AUTH-01…23, ST-01…15, XC-17…20, AD-01…05 |
| Exchange shell/Pedidos | EX-01…84, EX-149, EX-259 |
| Exchange create | EX-19, EX-85…152, EX-220…233 |
| Exchange enrollments | EX-153…182, EX-247, EX-252 |
| Schedule/conflicts | PL-99…104, EX-07…16, EX-53/123/124/146, XC-27/28 |
| Planner | PL-01…131, XC-01…07 |
| Admin | AD-01…64, AD-74/78/82/83/87 |
| Backend/API | API-01…90, API-142/144/147/150 |
| Cross-cutting | XC-01…43, XC-44…61 |

When a control has a case but the case's precondition/expected is wrong, it is counted as **wrong**, not covered; when a case exists but never executes the control (e.g. `EX-144` `Esconder`), it is counted as **missing**. This is why the matrix's covered counts are lower than `existing cases − missing`.
