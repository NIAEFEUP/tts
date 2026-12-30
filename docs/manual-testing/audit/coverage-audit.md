# Coverage audit — `docs/manual-testing` manual test pack

> **Superseded snapshot:** this audit targets beta `9681ecc5`. See `beta-refresh-e8ca7a6a.md` + `beta-refresh-cases.csv` (2026-12-17) for the refreshed audit on `origin/beta` `e8ca7a6a` (adds #1077 lazy class refresh and #1079 faculty-calendar class sync).

> Read-only audit. No product code, no existing pack file, issue, or PR was edited. Deliverables are this file and the three companions under `docs/manual-testing/audit/`. Every "covered" claim below is tied to an existing case ID; no case ID means no coverage.

## 0. Verdict

**MATERIALLY INCOMPLETE — and now materially stale against current `origin/beta`.**

The pack is unusually accurate about the _architecture_ of the snapshot it describes: the legacy-endpoint blocker, the `/v1` route map, the exchange state machine, the seeded data model, and almost all exact UI copy checked out against `9591f73f`. It is not a complete inventory of paths or states, and it contains a substantial set of expectations that are wrong in ways that can produce a false PASS or hide defects.

- **335 missing cases are proposed** in `missing-cases.csv` (P0 3 · P1 121 · P2 211; priorities normalised to the pack's P0–P2 domain), covering 65 newly merged gaps beyond the earlier 270-row draft.
- **~101 numbered findings** in `incorrect-or-stale.md` (many bundling several case IDs) are wrong or misleading vs `9591f73f`; several would record a defect as a pass (`EX-74`, `EX-80/81`, `EX-144`, `EX-130`, `EX-151`, `EX-123/124/53/146`, `EX-40/41`, `PL-93`, `PL-67`, `PL-118`, `AD-24`, `AD-48`, `AD-87`, `EX-160`, `EX-161`).
- A source-derived defect uncovered in this audit makes the whole conflict-gating family unreliable: `LessonBox` propagates conflict severity in a second `useEffect` that depends only on `[classInfo]`, while `conflict` resolves asynchronously (`LessonBox.tsx:41-46,51-97`). `EX-123`, `EX-124`, `EX-53`, `EX-146`, `XC-27`, `XC-28`, `EX-108` (and draft `EX-195/196/197`) assume alerts/disabled buttons that may never update. Marked **UNVERIFIED runtime** but source-derived.
- Primary transitions still have **no executable case**: the create-flow class-selection commit (`EX-220`), direct multi-user round trip (`EX-260`), received-card issuer/viewer split (`EX-273`), malformed-list-body crash (`EX-275`), the entire Feedback form (`XC-44…51`), enrollment request list/withdraw UI absence (`EX-247`), admin multi-row edit corruption (`AD-100`), and 14+ mounted backend endpoints.
- Headline claims that are **true**: **576 unique 16-column cases**; **94 distinct case nodes resolving in 01-path-map.md**; area counts 192/131/90/64/43/23/18/15; 111 non-XC/API path-map nodes under the pack's own convention; legacy UI blocker at `9591f73f`; DIRECT/verify/related/admin exchange/socket absence; enrollment list/withdraw absent in the **UI** (API exists).
- **Current beta (`9681ecc5`) already contains `9591f73f`** (merged in #1053) plus later PRs. The pack is stale on beta: exchange lifecycle actions moved to `/v1`, student photo/schedule/metadata hooks moved to `/v1`, `semester` moved to `Occurrence` (fixture 97→116 occurrences), error mappings extended, and schedule hash/sync changed. See §6.

## 1. Audited snapshot

| Item                      | Value                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code audited              | detached worktree @ **`9591f73fa9eb14b8d0251dcdb6ffbea47d8f1bd6`** (`franpts2/869-update-revalidate-exchange`, 2026-12-12)                                    |
| Worktree                  | `/private/var/folders/sj/rc4294fn717b1fttyjtccw3w0000gn/T/opencode/tts-coverage-audit`                                                                        |
| Pack content commit       | **`c74c1f5d051b5f639092ee0564ec7b8df091db85`** (`docs: add exchange request manual test pack (#1029)`); five pack files unchanged since                       |
| Docs branch head audited  | `origin/docs/1029-exchange-manual-test-pack` @ **`fa2ef5e0f7bb803262bb47f8a9b0a172c88cb721`** (PR #1055; includes earlier audit commit, pack files untouched) |
| Docs merge-base with beta | `89200100658ab99968c72034b5812a2f9494897c`                                                                                                                    |
| Current `origin/beta`     | **`9681ecc5352d45b281cf23f244a2f84294c08118`** (contains `9591f73f` via #1053 plus #1059/#1062/#1065/#1071/#1072/#1076)                                       |

The docs branch is beta-at-`8920010` + docs only. Its head does not contain `9591f73f`; the snapshot was audited in a detached worktree with the pack copied in via `git archive` (never switched branches). Current beta _does_ contain `9591f73f`, hence the drift section below.

## 2. Mechanical verification of the pack's own claims

Parsed with Python from `02-cases.csv` and `01-path-map.md`.

| Claim                                                               | Result                         | Evidence                                                                                                                                                                                    |
| ------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 576 atomic cases                                                    | **TRUE** (576 rows)            | CSV row count                                                                                                                                                                               |
| 16 columns every row                                                | **TRUE**                       | all rows len 16                                                                                                                                                                             |
| unique IDs                                                          | **TRUE**                       | 576/576 unique                                                                                                                                                                              |
| every `kind` in {happy,alt,error,edge}                              | **FALSE (1 row)**              | `PL-122` has kind `" happy"` (leading space) and is a duplicate of `PL-113` create-session flow                                                                                             |
| every `priority` in {P0,P1,P2}                                      | **TRUE**                       | 57/334/185                                                                                                                                                                                  |
| area counts 192/131/90/64/43/23/18/15                               | **TRUE**                       | exact match                                                                                                                                                                                 |
| 111 path-map nodes                                                  | **TRUE under pack convention** | 128 defined IDs − 10 `API.*` − 7 `XC.*` = 111; 94 used by cases, 0 unresolved                                                                                                               |
| every case node resolves                                            | **TRUE**                       | 94 distinct nodes, 0 missing literals                                                                                                                                                       |
| every interactive control has ≥1 case                               | **FALSE**                      | Feedback form internals, footer copyright, avatar/photo, verify CTA/no-token, admin filter rows/status badges/collapse, settings multi-edit, toast stack, tooltip triggers, dark mode, etc. |
| every mounted endpoint/error/state covered                          | **FALSE**                      | 14 mounted endpoints only partially/never in API rows; many error codes/branches have no case ID; see `missing-cases.csv` API rows                                                          |
| exchange UI still calls legacy `/exchange/*`                        | **TRUE at `9591f73f`**         | `exchangeRequestService.ts`, `useMarketplaceRequests.tsx`, admin hooks, `useDirectExchangeValidation.tsx`                                                                                   |
| exchange cases cannot pass on `/v1`                                 | **OVERSTATED**                 | Shell/schedule/refresh/eligible/enrollment-create cases are `/v1`-backed and passable; Pedidos/create/verify/metadata/admin are legacy-blocked                                              |
| direct exchange / verify / related / admin exchange / socket absent | **TRUE (backend)**             | `api.routes.ts` mounts no such routes; `DIRECT` rejected `400 type-not-supported`; no Socket.IO server                                                                                      |
| enrollment list/withdraw "absent"                                   | **FALSE at API level**         | `GET /v1/users/me/enrollments`, `GET                                                                                                                                                        | DELETE /v1/enrollment-requests` mounted; only UI is absent |
| README "every row has 11 columns"                                   | **FALSE**                      | 16 columns                                                                                                                                                                                  |
| non-atomic rows                                                     | **FALSE for atomicity**        | `API-40`, `API-43`, `API-56`, `API-63`, `API-80`, `AD-32`, `AD-34`, `AD-37`, `AD-44`, `AD-54` bundle 2–3 outcomes/branches                                                                  |

## 3. Coverage matrix by area

Counts are approximate distinct controls + conditional branches + state transitions from the nine source inventories; "Missing" is exact per `area` in `missing-cases.csv`; "Wrong" and "Duplicate" count case/claim references in `incorrect-or-stale.md`. A case whose expected is wrong is counted as **wrong**, not covered.

| Area          | Controls/states (approx) | Covered by valid case | Missing proposed | Wrong/misleading | Duplicate/overlap |
| ------------- | ------------------------ | --------------------- | ---------------- | ---------------- | ----------------- |
| Exchange      | ~300                     | ~185                  | 97               | ~28              | ~16               |
| Planner       | ~160                     | ~110                  | 51               | ~16              | ~9                |
| Backend API   | ~150                     | ~85                   | 77               | ~12              | ~8                |
| Admin         | ~120                     | ~72                   | 51               | ~22              | ~10               |
| Cross-cutting | ~85                      | ~60                   | 25               | ~12              | ~8                |
| Auth          | ~35                      | ~26                   | 9                | ~6               | ~4                |
| System        | ~40                      | ~24                   | 16               | ~6               | ~3                |
| Static        | ~25                      | ~16                   | 9                | ~4               | ~1                |
| **Total**     | **~915**                 | **~578**              | **335**          | **~106**         | **~59**           |

Structural gaps by subagent area A–I: A routing/auth/shell/static/verify (missing 29; wrong 18; duplicates 8); B exchange shell/cards (missing 28; wrong 15; duplicates 7); C exchange create (missing 21; wrong 14; duplicates 6); D enrollments (missing 28; wrong 12; duplicates 4); E schedule/conflicts (missing 17; wrong 11; duplicates 3); F planner (missing 26; wrong 14; duplicates 9); G admin (missing 24; wrong 22; duplicates 10); H backend (missing 65; wrong 14; duplicates 6); I cross-cutting (missing 25; wrong 11; duplicates 8). Rows overlap across subagent areas; the CSV `area` totals are authoritative.

## 4. The 20 highest-risk missing cases

All IDs exist in `missing-cases.csv` with precondition, steps, expected, kind, priority and actors.

1. **EX-220** (P0) — create flow's primary class-selection commit (`Escolher turma...` → class) has no executable case; only hover/close/crash variants exist.
2. **EX-260** (P0) — direct-exchange multi-user round trip (Alice selects Bruno → submit → Bruno accepts in Recebidos → Alice reloads) has no atomic case; only SC-01 prose.
3. **API-142** (P0) — two concurrent claims: exactly one 201, one 409 `already-claimed`, one live cycle.
4. **EX-195/EX-196/EX-197** (P1) — conflict gating relies on a broken `LessonBox` propagation effect; current pack cases assert alerts/disabled that may not render. Add observation cases and fix code before sign-off.
5. **EX-275** (P1) — legacy list HTTP 404/500 JSON without `data`: Todos/Enviados show blank list + `Ver mais`; Recebidos deterministically throws `TypeError` in `isRequestVisible`.
6. **EX-272** (P1) — received `Aceitar` success leaves motive `Ainda não aceitaste.` and `Aceitar` visible because `setRequest` updates context but not the rendered prop.
7. **EX-273** (P1) — received card viewer≠issuer expansion has zero options and no `Troca com` because `CommonCardHeader` mutates options to issuer; only viewer=issuer works.
8. **EX-224** (P1) — preview dialog in `CurrentView.NONE` (non-direct related still loading / 404) renders title only, no body/submit/cancel; `EX-151` wrongly says always Confirmation.
9. **EX-234 / EX-236** (P1) — enrollment drop-list error (`CourseUnitsError`) and empty (lock message) branches have no case.
10. **EX-247** (P1) — submitted enrollment request is invisible and cannot be withdrawn anywhere (API has GET/DELETE; no UI).
11. **EX-237** (P1) — switching Inscrições → Pedidos → Inscrições silently loses all enroll/drop selections (panel unmount).
12. **EX-242 / EX-243** (P1) — enrollment 401 and 500/offline show generic fallback `Erro` / `Erro ao submeter o pedido`; selections retained; no logout.
13. **EX-285 / EX-286** (P1) — enrollment picker occurrence loading/error/retry and `enrollMajor` persistence/clear/corrupt storage untested; `EX-161` also clears planner persisted options.
14. **PL-172 / PL-173** (P1) — lock+null trap is reachable via paste `#null` (not `Remover Seleção`, which is disabled while locked); stale local lock after sidebar `Limpar` makes first lock click a no-op.
15. **PL-179** (P1) — collaboration create/join success cases cannot pass on new backend (no Socket.IO server; dev path `/undefined/socket.io`); only error path runs.
16. **AD-100** (P1) — clicking pencil A then pencil B leaves row A in edit mode showing B's dates; save writes B to A's record (data corruption).
17. **AD-87 / AD-110** (P1) — on `/v1`, `Validar` always returns invalid (404 mapped to `{valid:false}`); admin `Inscrições` tab never calls `/v1/admin/enrollment-requests` and sends `activeStates=awaiting-information,untreated` (400 `invalid-active-states`).
18. **AD-68** (P1) — admin has no mobile navigation/visible logout below 768 px; Ctrl/Cmd+B opens hidden Sheet.
19. **XC-44/XC-45/XC-46/XC-47/XC-67** (P1) — entire Feedback form (tabs, email, description validation, blocked probe, success/reset) untested; `XC-33` clicks the wrong trigger.
20. **API-161 / API-162 / API-163 / API-165** (P1) — exchange accepted-item→CANCELLED collateral on cancel/withdraw/invalid revalidate; rejected enrollment still withdrawable (`204`); drop enrollment with no classes accepted (`200`); production dev-login 404/callback 503/cookie Secure.

Additional P1/P0 gaps worth scheduling immediately: `EX-264` refresh partial failure keeps draft open; `EX-268` refresh recovers schedule error; `EX-278` 200 non-JSON submit accepted; `EX-287` class-fetch failure leaves stale cards; `PL-174` picker no-major hides actions; `PL-176` cached classes hide fetch error; `AD-112` delete double click; `AD-113` preview embedded schedule controls; `API-164` unmounted occurrences/planner-state/admin exchange routes; `XC-64` multi-tab logout stale UI; `SYS-33` dark-mode dead switch/data-theme.

## 5. False or misleading claims found

Full evidence/fixes in `incorrect-or-stale.md` (101 numbered findings). Most consequential:

1. **README §1 (`README.md:128`)**: "Every row has 11 columns" — file has **16**.
2. **README §2.3 (`README.md:242`)**: "period writes … 404 / not mounted" — `/v1` period writes are mounted (`POST /v1/courses/:id/periods`, `POST|PUT|DELETE /v1/occurrences/:id/periods[/:periodId]`); only the admin UI calls legacy URLs. Also omits mounted admin enrollment accept/reject.
3. **README §0**: "Exchange everything cannot pass on `/v1`" — shell/schedule/refresh/eligible/enrollment-create are v1-backed; only Pedidos/create/verify/metadata/admin are legacy.
4. **`EX-74`** and **SC-01 step 8 / README §6.11**: accept success does **not** update motive; it stays `Ainda não aceitaste.` and `Aceitar` remains visible until reload (`ReceivedRequestCard.tsx:108-112`, `CommonCardHeader.tsx:129`).
5. **`EX-80` and `EX-81`**: received card expanded body has zero options and no `Troca com` for viewer≠issuer (`CommonCardHeader.tsx:52-56`, `ReceivedRequestCard.tsx:52,65-81`).
6. **`EX-123`, `EX-124`, `EX-53`, `EX-146`, `XC-27`, `XC-28`, `EX-108`**: conflict alerts/disabled `Propôr troca` rely on a broken `LessonBox` context-propagation effect (`LessonBox.tsx:41-46,51-97`); source-derived, runtime UNVERIFIED.
7. **`EX-144`**: related `Esconder` never renders (`hideAbility={false}` at `RequestCard.tsx:101`).
8. **`EX-130` / `EX-139`**: closing acceptance/failure dialog does not reset `currentView`; reopening can show stale success/failure; no guaranteed fresh submit (`PreviewRequestForm.tsx:50,73-78,151-183`).
9. **`EX-151` / `EX-150`**: related 404 yields `relatedExchanges=undefined` (not `[]`), so non-direct draft stays `CurrentView.NONE` dead-end; only direct drafts reach submit.
10. **`PL-93` / `PL-157`**: `Remover Seleção` is unreachable while locked (trigger disabled); `Limpar` disabled for lone class; lock+null arises via paste `#null`.
11. **`PL-67`**: non-empty invalid clipboard text does not produce invalid-text toast; `isValidURL` ignores `forEach` return, so only empty string is rejected (`PasteOption.tsx:129-142`).
12. **`PL-118`**: opening `/planner` signed out fires no `/v1/occurrences/hashes` request (no sidebar/Refresh mounted); endpoint path also wrong.
13. **`AD-24` / `AD-87` / `AD-48` / `AD-55` / `AD-51/52` / `AD-59` / `AD-61/64`**: legacy admin actions cannot succeed on `/v1`; expected outcomes must be `Inválido!`, raw 404 `Route not found`, local badge only, `N/A` stats, or Track B-only.
14. **`EX-160` / `EX-161` / `EX-174` / `EX-176` / `EX-159` / `EX-163`**: ECTS sums class-fetched `enrollCourses`; `Limpar` wipes persisted planner options too; eligible SWR revalidates on focus/reconnect/refresh; duplicate occurrence payload is unreachable via normal UI; uncheck failure leaves cards; `Remover` only filters local state.
15. **`EX-132–EX-137` / `EX-50–EX-52`**: duplicate/error mapping only reads legacy `json.error`; `/v1` puts code in `code`; legacy URLs 404, so `/v1` yields Failure `Erro desconhecido` not duplicate prompt/mapped copy.
16. **`EX-40` / `EX-41`**: HTTP non-OK JSON without `data` yields `[undefined]` → blank + `Ver mais` in Todos/Enviados and deterministic `TypeError` in Recebidos; only network/parse failure yields Desert.
17. **`EX-93` / `EX-97` / `EX-109` / `EX-95`**: ghost request remains in payload but preview resets to original; `Voltar` deterministically keeps last preview; hover-close restore is pointer-dependent; outer tabs escape picker.
18. **`ST-03` / `ST-05` / `ST-11`**: privacy link only exists at `xl` desktop; `Time Table Selector` scrolls without hash; `tts.niaefeup.pt` href is relative/broken.
19. **`SYS-07` / `SYS-13` / `SYS-15` / `SYS-16` / `AUTH-11` / `AUTH-12` / `AUTH-16` / `AUTH-20`**: header login is icon-only; footer socials include mailto; custom toast durations + hover no pause; Feedback is a Menu/popover not modal; HTTP logout failure can leave UI signed in; TTL expiry does not refetch on action and 401→`anonymous`; literal JSON shape; dev login reload stays on `/exchange`.
20. **`XC-07` / `XC-16` / `XC-26` / `XC-33` / `XC-41`**: browser does fire `storage` events (app has no listener); double-click guards only on some controls; icon buttons mostly lack accessible names; Feedback probe runs on submit not trigger click and `no-cors` resolves on 4xx/5xx; dot-path 404 is nginx-only (Netlify rewrites to SPA).
21. **`API-32`**: steps say `PATCH`; no PATCH route exists (PUT/DELETE only). **`API-10`** omits callback 503/502. **`API-83`** applies `occurrence-has-no-classes` only to enrolling options (drop with no classes succeeds). **`API-84`** "final" applies only to admin decisions (student can still withdraw status-PENDING rejected request).
22. **Path-map / API checklist**: G.1.2 logout "navigation" (header does not navigate); G.1.6 global scroll-to-top nonexistent; G.1.3 omits footer copyright; G.1.4 reduces Feedback to one control; PL.1.2.2 loading spinner/normalization wrong; §9.2 teacher checkboxes/toggle; EX.EN.3 no class refetch; EX.SC.2 warning modal red for severity 1; EX.0.7 refresh visible only ≥1024 (not md); `Propôr troca` accent; `Esconder` fictional; §8 state machine omits `ACCEPTED` item→`CANCELLED`, `PENDING/REJECTED`→`CANCELLED`, `AWAITING_INFORMATION` decisions, `OPEN`→`CANCELLED` via replace, `adminState`/period transitions; 04 §9/§10 omissions (`empty-enrollment-request`, auth compat 4 routes, unmounted `GET /v1/occurrences` + planner-state list/DELETE, CSV not a backend route).

## 6. Beta drift (current `origin/beta` = `9681ecc5`)

Current beta contains `9591f73f` (merged via #1053) plus later changes. After #1055 merges, the pack will be stale in these places (details and source refs in `incorrect-or-stale.md` §D):

| Drift                                                               | Effect on pack                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #1065 `feat(fe): move exchange lifecycle actions to /v1/exchanges`  | Cancel (`DELETE /v1/exchanges/:id`), withdraw claim (`DELETE /:id/claim`), accept (`POST /:id/accept`), claim (`POST /:id/claim`) now call v1; new `Recusar` button; disabled/loading states + toasts + `mutate()`; marketplace no per-option/select-all checkbox, success hides card and refetches; `marketplace_id` removed; `exchangeErrorToText` now maps 15 lifecycle/auth codes; EX-44..84/create/verify blockers only partly hold |
| Student lookup migration (`38148984`, `f801fdba`, `86f3d3bc`, etc.) | Production photo URL `/v1/students/:nmec/photo`; admin schedule `/v1/students/:nmec/schedule`; metadata `/v1/students/:nmec/courses/:courseId/metadata` with `{courseId,festId}`; AUTH-27/SYS-23/EX-212/AD-93/AD-30/AD-40/AD-94/AD-137/AD-138 change                                                                                                                                                                                     |
| Occurrence semester move (#1071/#1072)                              | `semester` removed from CourseUnit, added to Occurrence; schemas/presenter/docs/fixture/seed updated; fixture 97→116 occurrences & courseUnits; `Course.courseType` now `L`/`MI`/`M`/`D` not `B`; README baseline counts/shapes and API response examples stale                                                                                                                                                                          |
| Schedule hash/sync (#1076)                                          | Occurrence hash persisted/served, professor links invalidated, whole-semester calendar first with weekly fallback; refresh/hash behavior and pack baseline may drift                                                                                                                                                                                                                                                                     |
| Docs/route notes                                                    | `docs/endpoints.md` still documents unmounted `GET /v1/occurrences` and planner-state GET/PUT/DELETE; auth compat has 4 routes; legacy verify doc verb GET vs frontend POST                                                                                                                                                                                                                                                              |

## 7. Method and limits

- Nine parallel read-only `explore` subagents (areas A–I) inventoried source with `file:line`; parent merged/deduplicated, parsed the pack programmatically, verified routes/errors/state machines and beta diff, and wrote these four files only.
- Backend verification is source + route tests inspected read-only; no database was modified. Direct legacy Track B behavior, live Sigarra OIDC, Sentry envelope delivery, Socket.IO collaboration success, React Router trailing-slash/case behavior, and deployment-specific nginx-vs-Netlify behavior are **UNVERIFIED** here (cannot run in this worktree without external services).
- "Code does X today" is distinguished from "product should do Y"; the latter is called out where a wrong case would hide a defect.
- `missing-cases.csv` keeps the pack's 16-column header and empty result columns; all IDs are unique and all `node` values resolve in `01-path-map.md`.

## 8. Coverage evidence (no control marked covered without a case ID)

Representative covering IDs by area (cases whose expectation is wrong are listed in `incorrect-or-stale.md` instead of counted as valid):

| Area                   | Representative valid covering IDs                              |
| ---------------------- | -------------------------------------------------------------- |
| Routing/auth/session   | SYS-01…18, AUTH-01…23, ST-01…15, XC-17…20, AD-01…05            |
| Exchange shell/Pedidos | EX-01…84, EX-149 (wrong; see file), EX-259                     |
| Exchange create        | EX-19, EX-85…152 (wrong items flagged), EX-220…233, EX-282…289 |
| Exchange enrollments   | EX-153…182, EX-234…253, EX-282…289                             |
| Schedule/conflicts     | PL-99…104, EX-07…16, EX-53/123/124/146 (wrong/gated), XC-27/28 |
| Planner                | PL-01…131, XC-01…07, PL-172…182                                |
| Admin                  | AD-01…64, AD-65…115, API-80…85                                 |
| Backend/API            | API-01…90, API-91…167                                          |
| Cross-cutting          | XC-01…43, XC-44…68                                             |
