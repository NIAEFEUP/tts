# Node and edge diff vs `01-path-map.md`

Source state: code **`9591f73fa9eb14b8d0251dcdb6ffbea47d8f1bd6`** (feature branch), pack **`54693fa4`** (docs PR #1055), beta **`8920010`**. The path map defines 128 node IDs (111 non-XC/API); 94 are used by cases. This file lists where the map and the case set diverge from source.

## 1. Existing leaf nodes with zero cases

17 leaf nodes have no case whose `node` column uses them. Most are containers whose semantics are covered under a child/sibling node; the starred ones are real gaps.

| Node | What it is | Covered elsewhere? | Verdict |
| --- | --- | --- | --- |
| `EX.0.1` | `/exchange` entry | EX-01 (EX.0.3) / EX-03 (EX.0.4) | container — accept |
| `EX.0.8` | schedule grid → EX.SC | EX-03 / EX-44 | pointer — accept |
| `EX.CR.1` | create entry from EX.V.2 | EX-19 (EX.V.2) | pointer — accept |
| `EX.SC.1` | schedule load/error | EX-07/09 (EX.0.5/0.6) | **misassigned** — map should point to EX.0.5/0.6 |
| **`EX.SC.2`** | lesson inspect/conflict on exchange | none: PL-99…101 are planner-only | **REAL GAP** — add EX-193/194 |
| **`EX.SC.3`** | conflict gating | EX-53/146 (EX.V.6), EX-123/124 (EX.CR.7), XC-27/28 | partial; warning-enabled and first-render not covered — EX-195…197 |
| `EX.V.5.2` | expanded card body | EX-44…48 (EX.V.6) | container — accept |
| `G.0.1`–`G.0.4` | session loading/401/5xx/200 | AUTH-12/13/15/16/17 use `G.0` | mapping gap — add node-specific cases or remap |
| **`G.1.2`** | profile dropdown | AUTH-07/08/18 use `G.2.3` (login/logout node) | **misassigned** — profile is G.1.2 |
| **`G.1.6`** | scroll-to-top on route change | none | **NODE DOES NOT EXIST** — remove |
| `G.3.2` | deep-link rewrite | SYS-18 uses `G.0` | misassigned |
| `PL.4.2` | course card | PL-76…98 use PL.4.3/4.5 | container — accept |
| `ST.4` | 404 page | SYS-03/04 use `G.3.1` | misassigned — route node vs shell node |
| `ST.5` | verify pointer → EX.VF | EX-183… use EX.VF.1 | pointer — accept |

## 2. Missing nodes / sub-branches and their affected cases

Each row is a source-derived node or transition absent from `01-path-map.md` (or present without the branch), with the cases that need it.

| Missing node / edge | Source | Why it matters | Affected / proposed cases |
| --- | --- | --- | --- |
| Feedback dialog subtree: `Sugestão`/`Bug` tabs, `Email (opcional)`, `Descrição`, `Submeter`, validation, blocked/success toasts, DSN-empty false success, icon-only trigger | `apps/frontend/src/components/FeedbackReport.tsx:108-154` | 8 controls + 3 toasts; only "opens/closes" exists | XC-44…51 |
| Footer copyright `NIAEFEUF™` link | `.../layout/Footer.tsx:61-67` | interactive external link absent from §9 | SYS-22 |
| Header profile: avatar/photo failure, role badge/NMEC line, trigger is a non-focusable div, logout stays on route | `.../auth/HeaderProfileDropdown.tsx:37-84`; `studentInfo.ts:17` | avatar 404 + a11y + no-navigation | AUTH-24…29, SYS-23 |
| Toast stack: `MAX_STACK=3`, hover-to-expand, hover does not pause | `.../ui/new/toaster.tsx:92-118,206-211` | hover-only behaviour and stacking | SYS-25 |
| Global scroll-to-top | does not exist (`App.tsx`) | map claims it | remove G.1.6 |
| Verify: no-token route, URL-unsafe decoded token, network error, double `Revalidar`, signed-out CTA, `Layout` wrapper | `ExchangeVerifyPage.tsx`; `exchangeRequestService.ts:121-142` | 5 branches | EX-254…258, XC-58 |
| Enrollment drop-list `error` / `loading` / `empty` states | `.../enrollments/Enrollments.tsx:124-135` | three render branches, zero cases | EX-234…236 |
| Enrollment picker: majors error/retry, occurrence error/retry, search no-match, `Remover Seleção`, ECTS thresholds, mobile | `CoursePicker.tsx:94-119`; `MajorSearchCombobox.tsx:70-89`; `Ects.tsx` | picker has 9 cases but only happy path | EX-248…253 |
| Enrollment success side effect: closes an open create draft | `Enrollments.tsx:69` | contradicts EX-18 assumption | EX-240 |
| **`EX.EN.6` — my enrollment requests / withdraw (no UI)** | API exists: `GET /v1/enrollment-requests`, `DELETE /:id`; no frontend call | entire product surface absent | EX-247 |
| Create flow: class-menu **commit** transition | `CreateRequestCard.tsx:170-174` | the primary create step has no case | EX-220 |
| Create flow: related `Selecionar todas`, urgent checkbox `onClick`, no back, NONE dead-end, dialog close per view | `RequestCard.tsx:127-131`; `RelatedExchanges.tsx:21-26`; `PreviewRequestForm.tsx:91-149` | six transitions | EX-224…228 |
| Create flow: payload omits `marketplace_id` | `exchangeRequestService.ts:41-42` | provenance loss | EX-233 |
| Create flow: null-origin mouseleave crash | `CreateRequestCard.tsx:166-169,112-129` | P1 TypeError | EX-221 |
| Pedidos: non-marketplace / non-direct rows render nothing; propose network/loading; avatar 404 | `RequestCard.tsx:87,76-82`; `ReceivedRequestCard.tsx:40` | three silent branches | EX-209,210,212 |
| Pedidos: per-person vs footer Email; terminal-card actions stay enabled | `PersonExchanges.tsx:66-79`; `AdminRequestCardFooter.tsx` | two distinct behaviours | AD-82, AD-95 |
| Exchange: duplicate refresh at 768–1023; keyboard tabs; inner-tab unmount | `Exchange.tsx:130-153`; `tabs.tsx:191-216` | viewport/keyboard/a11y | EX-202, EX-259 |
| Schedule: first-click conflict race, warning-vs-severe, popover dismissal, lesson links, stale flags after filter, desktop empty, grid storage corruption | `LessonBox.tsx:41-97,122,180-202`; `ConflictsPopover.tsx:26-85`; `Schedule.tsx:76-85,113-146` | 7 branches | PL-134…143, PL-151 |
| Planner refresh: failure toast, loading/disabled, missing-class remap, hash-check failure → absent | `Refresh.tsx:18-110`; `useVerifyCourseUnitHashes.tsx:47-55` | 4 branches | PL-144…147 |
| Exports: PNG no visible area/toPng failure/filename/theme; CSV empty/comma; ICS DST | `PngExport.tsx:18-58`; `CsvExport.tsx:21-47`; `IcsExport.tsx:22-70` | empty/error branches | PL-148…150 |
| Options: multi-drag; rename hover-scroll; paste fallback; random all-unchecked | `OptionsController.tsx:36`; `SelectedOptionController.tsx:73-74`; `PasteOption.tsx:32-48`; `RandomFill.tsx:227-235` | 4 interactions | PL-152…156 |
| Lock-null trap / unlock / no-teachers / filter reset / per-option filters / hover persistence | `Sidebar.tsx:55`; `ClassSelectorDropdownController.tsx:132-136,150-157,255-256`; `PlannerClassSelector.tsx:76-93` | 6 states | PL-157…162 |
| Collab: previous-session `Entrar`, expired filter, modal-close preservation, invalid `?session=` | `CollabPickSession.tsx:52-57`; `CollaborativeSession.tsx:15-21`; `CollabModal.tsx:27-32,92-123` | 4 transitions | PL-163…166 |
| Admin guard: session-check failure, no `return_to`, Back loop, mobile no nav, trailing slash, `Ctrl/Cmd+B`, Esc/backdrop, in-flight logout | `Admin.tsx:19-37`; `ui/sidebar.tsx:13,72-88,173-201`; `AdminSidebar.tsx:15,74-97` | guard/shell has 3 cases | AD-65…72 |
| Admin: filter dismissal, default badge=2, keyboard tabs, only-active-tab fetch, transient pagination, tab mapping (marketplace), re-select clears, filter keeps page | `RequestFilters.tsx`; `AdminMainContent.tsx:14-74`; `AdminPagination.tsx` | 8 branches | AD-73…80 |
| Admin: course-filter error, `Validar` loading/valid-without-last_validated, unknown `admin_state`, null vacancies, null destination, Tratar fallback | `RequestFilters.tsx:46-48`; `ValidateRequestButton.tsx:13-21`; `ExchangeStatus.tsx:16-38`; `AdminMarketplaceExchangesCard.tsx:70-87` | 6 branches | AD-81…94 |
| Admin settings: retry precedence, empty scope, form close/reopen, **edit-row switch corrupts record**, tab-switch loss, network errors, duplicate course period rows, occurrence reset, delete failure, missing-date no-op | `AdminExchangeCourseSettings.tsx:38-153`; `AdminExchangePeriodTable.tsx:53-130` | 10 branches; AD-100 is a data-corruption risk | AD-96…106 |
| Admin stats: dead error banner, responsive 1/2/4 columns | `AdminStatisticsView.tsx:36-45,55` | 2 branches | AD-107, AD-108 |
| Admin enrollment API wiring: tab never calls `/v1/admin/enrollment-requests`; `activeStates` hyphen vs underscore | `AdminMainContent.tsx:58`; `validators/admin-enrollment-request.validator.ts:6-44` | product/API gap | AD-109, AD-110 |
| API: auth-compat endpoints (`/oidc-auth/authenticate|logout/`, `/sigarra_login/`), `GET /`, `/openapi` gating | `api.routes.ts:26-48`; `main.ts:88-103`; `auth-compat.routes.ts:46-155` | 5 endpoints, no case | API-91…95 |
| API: CORS / cookie flags / `SESSION_TTL_DAYS` / `PUBLIC_API_PREFIX` | `main.ts:89`; `auth.utils.ts:32-38`; `auth-compat.routes.ts:59` | backend env flags | API-96,97,93 |
| API: callback success/error/state/missing/502 | `auth.routes.ts:96-174` | 5 branches | API-98…102 |
| API: faculties, course-units, occurrence detail/periods/slots, users/me, student photo, class students | mounted routes | no case | API-105…120 |
| API: exchange error branches (offer-not-open, creator-not-enrolled, invalid-permutation, claim-changed, cycle-accepted, admin message 403, stranger revalidate) | `exchanges.routes.ts:155-248` | ~10 codes, no isolated case | API-126…139 |
| API: enrollment/admin lifecycle (unknown occurrence, accepted withdraw, 401-before-422, cancelled hidden, AWAITING accept, scope partial 403, drop accept, pagination/activeStates) | `enrollment-requests.routes.ts`; `admin-enrollment-requests.routes.ts` | ~9 branches | API-144…151 |
| API: `API.missing` groups (marketplace/statistics/assign, planner-state, info/csrf, awaiting-info writer) and socket invariant | `04-api-checklist.md:416-430`; `api.routes.ts` | only 3 of 13 listed routes have cases | API-152…157 |
| Backend env flags: `DEV_LOGIN_ENABLED`, `COOKIE_SECURE`, `ALLOWED_ORIGINS`, `PUBLIC_API_PREFIX`, `NODE_ENV` openapi | `.env.schema`; `main.ts:88-89`; `auth.utils.ts:32-38` | only dev-login/OIDC have cases | API-95…97 |
| §8 state matrix: item `INVALID`, cycle `adminState` (always `UNTREATED`), enrollment `adminState` → `TREATED`/`REJECTED`, period lifecycle | `01-path-map.md:699-721`; `prisma-exchange.repository.ts:490-501`; `prisma-admin-enrollment-request.repository.ts:15-19,156-183` | state machine incomplete | API-143,148,150 |
| §2 `//` / pathPrefix redirect | `App.tsx:102-106` | unverified and likely 404 | SYS-27 |

## 3. Misassigned or ambiguous nodes

| Case(s) | Used node | Correct node | Reason |
| --- | --- | --- | --- |
| AUTH-07, AUTH-08, AUTH-09, AUTH-10, AUTH-11, AUTH-18 | `G.2.3` | `G.1.2` | Profile dropdown/logout is global shell G.1.2; G.2.3 is the login flow's logout contract |
| SYS-03, SYS-04 | `G.3.1` | `ST.4` (and G.3.1) | 404 route content vs unknown-path redirect; both are valid but ST.4 is left orphaned |
| SYS-18 | `G.0` | `G.3.2` | Deep-link rewrite is G.3.2 |
| EX-07, EX-08, EX-09 | `EX.0.5`/`EX.0.6` | `EX.SC.1` | Schedule load/error is EX.SC.1; EX.0.5/0.6 duplicate it. Pick one and delete the other |
| EX-85…EX-95 | `EX.CR.2` | picker close is `EX.CR.2`; the trigger is `EX.CR.1` | §9 maps the picker button to EX.EN.1 / EX.CR.1 inconsistently |
| EX-44…EX-48 | `EX.V.6` | `EX.V.5.2` for the expanded body | `EX.V.5.2` is orphaned |
| PL-76…PL-98 | `PL.4.3`/`PL.4.5` | `PL.4.2` for the course card shell | `PL.4.2` is orphaned |

## 4. Edges the state machine claims but source lacks (or vice versa)

| Claimed edge | Reality | Affects |
| --- | --- | --- |
| `OPEN --DELETE /:id/claim--> OPEN` for any caller | only claimer/creator/admin; stranger 403 | API-133 |
| `MATCHED --DELETE /:id/claim--> OPEN` when no live cycle | 409 `no-pending-cycle` (not 403) | API-135 |
| `PENDING cycle --POST /:id/revalidate invalid--> CANCELLED` | true only with a failing **enrollment**; timetable clash alone keeps statuses (`valid:true` + conflicts) | API-139, SC-04 |
| `EXPIRED` reachable | never written by any endpoint/job | API-143 |
| `cycle.adminState` writable | always `UNTREATED`; no HTTP writer | API-143 |
| enrollment `REJECTED` leaves status `PENDING` | true; accept of `AWAITING_INFORMATION` moves `adminState` to `TREATED` (not documented) | API-148 |
| period writes blocked by pending requests | true for PUT/DELETE occurrence periods; course-wide PUT/DELETE do not exist | API-32 (wrong verb), API-153 |
| "every exchange action 404s on `/v1`" | enrollment/schedule/refresh/eligible are `/v1` and work; message/revalidate exist on the feature branch | README §0/§6, all EX cases |
