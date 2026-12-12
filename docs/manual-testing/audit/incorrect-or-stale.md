# Incorrect or stale pack content

Every row is a claim in the pack that does not match `9591f73f`. "Current expected" quotes the pack; "source truth" is what the code does today. Paths are relative to the repo root. Fixes are proposals for the pack authors (no files were edited by this audit).

## A. Would cause a false PASS (fix first)

| # | Case / claim | Current expected | Source truth | file:line | Proposed fix |
| --- | --- | --- | --- | --- | --- |
| 1 | **EX-74** | Accept success → badge pending; motive "others not accepted" | Motive does **not** update. `setRequest(newRequest)` changes context, but `RequestCardPendingMotive` reads the unchanged prop; it still says "Ainda não aceitaste." until reload | `apps/frontend/src/components/exchange/requests/view/cards/ReceivedRequestCard.tsx:108-112`; `.../cards/CommonCardHeader.tsx:129` | Expected: badge pending, motive **stale**; add reload assertion. Also fix `01-path-map.md` EV.V.8. |
| 2 | **EX-80** | Expanded received card shows only the viewer's participant options | `CommonCardHeader` filters `request.options` in place to the **issuer** for `directexchange`; the body then filters to the viewer → normally **zero** rows | `.../CommonCardHeader.tsx:52-56`; `ReceivedRequestCard.tsx:66` | Expected: record zero rows + "Troca com …"; this is a P1 defect, not a pass. |
| 3 | **EX-144** | Click `Esconder` → card hidden + toast | Control never renders: every caller passes `hideAbility={false}`, so the archive button/tooltip is absent (matches EX-56) | `.../view/cards/RequestCard.tsx:101`; `CommonCardHeader.tsx:72-90` | Delete EX-144; keep EX-56 (unreachable). Fix `01-path-map.md` EX.CR.7. |
| 4 | **EX-130** | Close acceptance dialog → draft intact → can resubmit | Reopening shows the stale **ACCEPTANCE** view; it has no submit control. `currentView` is never reset on close; only a `CustomizeRequest` remount clears it | `.../issue/PreviewRequestForm.tsx:50,73-78,151-183` | Expected: stale success screen, no submit until remount/request change. Merge with EX-139. |
| 5 | **EX-101** | Toggle off → "verify whether request still has other_student" | Deterministic: the card effect depends on `hasStudentToExchange` and re-runs `addRequest` while `selectedDestinationStudent` is set → `other_student` is **re-added** | `.../issue/CustomizeRequest.tsx:112-120`; `.../cards/CreateRequestCard.tsx:36-42,99-110` | Assert `other_student` present and endpoint still direct. |
| 6 | **EX-102** | Switch renders off while state may be true; "verify payload" | Deterministic: uncontrolled switch + `hasStudentToExchange` survives the unmount → renders unchecked while cards stay in people mode; payload keeps `other_student` | `.../issue/CustomizeRequest.tsx:110-121`; `apps/frontend/src/components/ui/switch.tsx:10-23` | Assert off + student mode + payload. |
| 7 | **EX-67** | Cancel failure → badge still turns canceled | Only for a non-2xx **response** (fetch resolves). A network **rejection** throws before `setRequestStatus`, leaving the badge unchanged | `.../view/cards/MineRequestCard.tsx:194-197` | Split HTTP-failure vs network-failure. |
| 8 | **EX-06** | Eligible empty → FaceFrown message | Message is guarded by `!loadingSchedule`; with the schedule still loading the panel is blank | `apps/frontend/src/pages/Exchange.tsx:182` | Add "schedule settled" precondition. |
| 9 | **EX-172** | Toast `Pedido submetido` | Actual title `Pedido submetido`, description `Pedido de inscrição submetida com sucesso` (gender defect) | `.../enrollments/Enrollments.tsx:70-73` | Assert both strings; log the copy defect. |
| 10 | **EX-153** | Precondition "signed in" → renders regardless of eligible gating | The precondition never exercises gating; the case passes even if the tab were gated | `apps/frontend/src/pages/Exchange.tsx:166-195` | Add eligible-empty and eligible-error preconditions. |
| 11 | **EX-18** | Sidebar returns in create view because status persisted | True that the create view returns, but the **draft is lost** (panel unmounted). The case implies the draft survived | `apps/frontend/src/components/ui/new/tabs.tsx:307-321`; `Exchange.tsx:45,159-197` | Expected: fresh empty create view; draft lost. |
| 12 | **EX-149** | "Draft state lost **or** create view restored depending on sidebar status" | Always both: draft lost **and** create view restored (status lives in `ExchangePage`) | same as above | Make deterministic. |
| 13 | **PL-93** | Lock stays true with null class; `Limpar` recovers | False when it was the only class: `Limpar` is disabled with no picked class, and lock + trigger are disabled → trap | `apps/frontend/src/components/planner/Sidebar.tsx:18-20,55`; `.../CoursesController/ClassSelector.tsx:65,106` | Remove "recovers"; add PL-157 trap case/recovery. |
| 14 | **PL-67** | Invalid clipboard text → `O texto do clipboard não é uma opção válida` | `isValidURL` ignores its `forEach` `return false`; any non-empty decoded text passes, then a bogus class fetch fails with `Erro ao colar a opção`. Only an empty string reaches the invalid-text toast | `.../selectedOptionController/PasteOption.tsx:129-142,35-48,74-92` | Expected: class-fetch error toast for non-empty invalid text. |
| 15 | **PL-102** | Uncheck a type → lessons disappear; **conflicts recompute** | Rendering is filtered, but conflict detection still scans every slot in `classes`; severities are appended and never pruned, and reset only when `slots` identity changes → flags can stay stale and keep `Propôr troca` disabled | `.../schedules/SlotBoxes.tsx:13,25-27`; `.../schedules/LessonBox.tsx:63-80`; `apps/frontend/src/components/planner/Schedule.tsx:76-85` | Split into "lessons hide" (pass) and "conflict flags clear" (currently fail). |
| 16 | **AD-24** | Validar valid → `Validado agora mesmo` | Only on legacy. On `/v1`, `GET /exchange/direct/validate/:id` 404s and the hook maps any failure to `{valid:false}` → card always shows `Inválido!` | `apps/frontend/src/hooks/useDirectExchangeValidation.tsx:13-20` | Mark BLOCKED/Track B; expected on `/v1` is invalid. |
| 17 | **AD-48** | Submit valid period → form closes; table reloads | Legacy POST 404s; form stays open and shows the error box | `.../admin/AdminExchangeCourseSettings.tsx:62-74`; `api/services/exchangeRequestService.ts:164-190` | Expected: error box with raw 404 body. Same for AD-55. |
| 18 | **AD-28** | Click Email → badge awaiting-information + mailto | Footer Email does both; **per-person** Email (`PersonExchanges`) is mailto-only and calls no API | `.../admin/requests/cards/PersonExchanges.tsx:66-79` | Split footer vs per-person Email. |
| 19 | **AD-18** | Page size 25 → "legacy still returns 10 rows" | Legacy list is not mounted; nothing returns rows; the list stays on the infinite loader | `apps/frontend/src/hooks/admin/useMultipleStudentExchanges.tsx:27,39` | Expected: 404 → infinite loader. |
| 20 | **XC-13** | Delete `csrftoken`, submit → legacy returns 403 | On `/v1` the legacy call returns **404 not-found**; the new backend has no CSRF middleware and never sets `csrftoken` | `apps/frontend/src/api/backend.ts:45`; `apps/backend/src/interface/routes/api.routes.ts:26-48` | Mark Track B only; `/v1` expected 404. |

## B. Wrong exact label/state (not false-pass, but fails automation)

| # | Case / claim | Current expected | Source truth | file:line | Proposed fix |
| --- | --- | --- | --- | --- | --- |
| 21 | **EX-145/146/53** + path map | `Propor troca` / `PROPOR TROCA` | Visible label is exactly **`Propôr troca`** | `.../view/cards/RequestCard.tsx:144` | Use `Propôr troca`. |
| 22 | **PL-100** | Click conflict → "Ok" button | Footer button is **`Ok, Entendido!`** | `.../schedules/ConflictsPopover.tsx:84` | Use exact label; add a click case. |
| 23 | **PL-108** | Downloads `Horario 1.png` | Default option is `Horário 1` (accent); filename is `Horário 1.png`; empty name → `horario.png` | `.../sessionController/PngExport.tsx:54`; `apps/frontend/src/api/storage.ts:42` | Fix filename; add rename step. |
| 24 | **PL-94** | Unique teachers with **checkboxes** | Teacher rows are `<button>`s with a `Check` icon, not checkbox inputs | `.../CoursesController/ProfessorItem.tsx:11-26` | Say "toggle rows". |
| 25 | **PL-02** | Click Entrar → login flow | Does not state `VITE_APP_FEDERATED_AUTH`; dev POST+reload and OIDC GET are different flows | `apps/frontend/src/components/auth/LoginButton.tsx:51` | Add flag precondition or split. |
| 26 | **PL-64** | Base64 `course#class` pairs | Unpicked courses encode the literal `null` (`course#null`) | `.../selectedOptionController/CopyOption.tsx:28-38` | State the null tokens. |
| 27 | **PL-118** | `GET /hashes` 401 | Endpoint is `GET /v1/occurrences/hashes?ids=…` | `apps/frontend/src/api/services/occurrenceService.ts:61-73` | Fix path. |
| 28 | **AD-41** | Open **Ajustes** → two tabs | Sidebar/heading label is **Definições**; tabs are Definições de Curso/Cadeira | `.../admin/AdminExchangeSettings.tsx:11`; `AdminSidebar.tsx:32` | Fix label. |
| 29 | **AD-43** | `Spinner/A carregar cursos/Erro/Nenhum` | Exact strings: `A carregar cursos…`, `Erro ao carregar os cursos.`, `Nenhum curso disponível.`; first course auto-selects | `.../admin/AdminExchangeCourseSettings.tsx:224-242` | Use exact strings. |
| 30 | **AD-44** | `A carregar/Erro/Nenhum periodo` | Includes `Tentar novamente`; exact strings `A carregar…`, `Erro ao carregar os períodos.`, `Nenhum período encontrado.` | `.../admin/AdminExchangePeriodTable.tsx:53-67,125-130` | Add retry and exact strings. |
| 31 | **AD-46/47** | Red error box "from backend" shows invalid-range/overlap | Box shows the legacy 404 body or `Erro ao adicionar período.` | `.../AdminExchangeCourseSettings.tsx:65-69` | Expected: raw 404/fallback, not domain codes. |
| 32 | **AD-51/52** | Edit valid → table reloads; AD-52 "note message" | Every edit uses a UUID on the legacy int route → 404; no "note message" exists | `api/services/exchangeRequestService.ts:192-209` | Merge into one blocked case; remove AD-52. |
| 33 | **AD-55** | Remover → legacy delete; table reloads | Delete fails; red `Erro ao remover período.` remains | `.../AdminExchangeCourseSettings.tsx:112-125` | Expected error. |
| 34 | **AD-59** | "Uses occurrence id where legacy expects course-unit id" | Legacy route absent; v1 occurrence writes use id+year; the note is stale | `.../admin/AdminExchangeCourseUnitSettings.tsx:31-32`; `occurrences.routes.ts:318-407` | Rewrite for v1. |
| 35 | **AD-61/64** | Stats show 0 / global-not-scoped semantics | No statistics endpoint exists; values are always `N/A`; legacy semantics cannot be observed | `apps/frontend/src/hooks/admin/useAdminExchangeStatistics.tsx:8-19` | Mark unverifiable on this branch. |
| 36 | **AUTH-16** | Body `{Authentication required unauthorized}` | Actual `{ "error": "Authentication required", "code": "unauthorized" }` | `apps/backend/src/interface/errors/errors.ts:74` | Use the literal JSON shape. |
| 37 | **AD-10** | Logout and navigate to `/` | Navigates to `/`, which immediately redirects to `/planner`; the POST is not awaited | `.../admin/AdminSidebar.tsx:23-28`; `apps/frontend/src/App.tsx:100-101` | Expected end state `/planner`. |

## C. Path-map / API-checklist statements that are wrong

| # | Claim | Source truth | file:line | Proposed fix |
| --- | --- | --- | --- | --- |
| 38 | G.1.2 logout "POST … spinner; **navigation**" | Header logout only revalidates SWR; no navigation (admin sidebar does navigate) | `apps/frontend/src/components/auth/HeaderProfileDropdown.tsx:30-34` | Remove navigation; add AUTH-24. |
| 39 | G.1.6 "Scroll-to-top on route change" | No global scroll-to-top; only About/FAQs/HeroPlanner/TimeTableSelector scroll locally | `apps/frontend/src/App.tsx` (no ScrollToTop) | Remove or reclassify per page. |
| 40 | G.1.3 footer inventory | Omits the `© NIAEFEUP™` external link | `apps/frontend/src/components/layout/Footer.tsx:61-67` | Add control + case. |
| 41 | G.1.4 "Feedback → dialog" only | Omits tabs Sugestão/Bug, Email (opcional), Descrição, Submeter, validation and toasts | `apps/frontend/src/components/FeedbackReport.tsx:108-154` | Add child nodes/controls (XC-44…51). |
| 42 | PL.1.2.2 "majors loading → spinner" | No body spinner while loading; only the search input spins while validating | `.../course-picker/MajorSearchCombobox.tsx:86-89` | Correct the state. |
| 43 | §9.2 "Selecionar Todos/Apagar todos" as two controls | One toggle button whose label changes | `.../CoursesController/ClassSelectorDropdownController.tsx:259-270` | Describe one control. |
| 44 | EX.EN.3 `Remover → remove from enrollCourses (class refetch)` | No refetch; `Remover` only filters local state, and the picker effect can resurrect the card | `.../enrollments/EnrollingCourseUnitCard.tsx:25-28`; `.../sessionController/ExchangeCoursePicker.tsx:22-48` | Fix transition; add EX-238. |
| 45 | EX.V.8 accept success updates motive | Motive stays stale (see #1) | `ReceivedRequestCard.tsx:108-112` | Fix expected. |
| 46 | EX.SC.2 "warning conflict → amber modal" | Alert is red for severity 1 because `severe` is `1` (truthy) | `.../schedules/ConflictsPopover.tsx:59` | Either change code to `severe === 2` or expected to red. |
| 47 | EX.0.7 desktop refresh `md:block` | Parent `.schedule-area` is hidden below `lg`, so refresh is visible only at ≥1024; 768–1023 has two controls | `apps/frontend/src/pages/Exchange.tsx:130-153`; `apps/frontend/src/styles/schedule.css:3-5` | Say `lg`; add EX-202. |
| 48 | §10 line 919 "enrollment … 6 error codes" | Six mapped codes only; POST can also return 401, route 404, 500 and transport failure (unmapped) | `apps/frontend/src/utils/error.ts:7-14`; `.../enrollments/Enrollments.tsx:76-81` | Say "6 mapped + 401/500/transport". |
| 49 | §9.3 course-picker node `EX.EN.1` | The dialog it opens is `EX.EN.2` | `.../sessionController/CoursePicker.tsx:54-64` | Fix node. |
| 50 | §2 `//` / pathPrefix variants redirect | `path=""`/`"/"` do not match `//`; unverified and likely 404 | `apps/frontend/src/App.tsx:102-106` | Mark unverified or add SYS-27. |
| 51 | §8 exchange matrix | Omits item `INVALID`, cycle `adminState`, enrollment-request `adminState` transitions and the period lifecycle | `04-api-checklist.md:318-336` vs `prisma-exchange.repository.ts:490-501` | Add states/edges. |
| 52 | 04 line 203 / SC-07 "closed period checked before type/state" | Period check is inside `if (offer.type === 'MARKETPLACE')`; URGENT/unknown skip it and answer 404 | `apps/backend/src/application/use-cases/exchange/claim-offer.ts:33-36`; `materialise-cycle.ts:74-76` | Say "for a marketplace offer, before its state". |
| 53 | `README:242` period writes "404 / not mounted" | `POST /v1/courses/:id/periods` and `POST|PUT|DELETE /v1/occurrences/:id/periods[/:periodId]` are mounted | `courses.routes.ts:191`; `occurrences.routes.ts:273,318,365` | Fix the README table: UI legacy, API mounted. |
| 54 | 04 §9 error table | Omits `empty-enrollment-request`; `bad-request`/`conflict` factories are unused (correctly omitted) | `enrollment-requests.routes.ts:40`; `errors.ts:73,77` | Add the code with "unreachable over HTTP (minItems 1)". |
| 55 | 04 route table DELETE/accept/revalidate | Omits `401` although the routes declare it | `exchanges.routes.ts:446,470,508` | Add 401. |
| 56 | 04 §10 "CSV export" as unmounted backend route | CSV export is a frontend-only feature; there is no backend route to mount | `.../sessionController/CsvExport.tsx` | Remove from backend 404 list. |
| 57 | 04 §9 `occurrence-not-found` row | A tester may expect `occurrence-not-found` from exchange create/claim, but those use generic `not-found` with "The occurrence was not found"; the distinct code is only occurrence/period/enrollment | `exchanges.routes.ts:141,157,181` | Note the exchange exception in §9. |
| 58 | **API-13** | `GET /v1/courses` → "401 before validation" | No invalid input, so it cannot demonstrate ordering | `apps/backend/src/interface/middleware/auth.middleware.ts:32-41` | Use an invalid body/query anonymously (SC-12 #7). |
| 59 | **API-19** | Actors `admin` for `GET /v1/courses/:id/periods` | Route only requires a session | `courses.routes.ts:173` | Actors `1`/any. |
| 60 | **API-56 / API-63 / API-40 / API-80** | One row each covering 3 outcomes/2 endpoints | Non-atomic; failures cannot be attributed | CSV | Split by branch/endpoint. |
| 61 | `README:128` | "Every row has 11 columns" | 16 columns | `docs/manual-testing/02-cases.csv` header | Fix to 16. |
| 62 | `README:394` | "Accept success always shows 'pending'" | Badge pending, but motive stays "Ainda não aceitaste." | `ReceivedRequestCard.tsx:108-112` | Add "motive stale". |
| 63 | `EX.SC.3` wording | Implies conflict severity blocks *submission* | Create submit is never disabled by conflict; only marketplace `Propôr troca` is | `.../issue/ExchangeSubmissionConfirmation.tsx:120-121`; `RequestCard.tsx:136-143` | Distinguish create submit vs propose. |
| 64 | `XC-27` | "Warning severity; exchange submit allowed" | Submit is allowed in both flag states; the flag changes severity/`Propôr troca`, not submit | same as above | Reword. |
| 65 | `XC-29/XC-30` | Duplicate `PL-115` (prod hides collab) | Same `VITE_APP_PROD` gate | `.../ui/DevMode.tsx:8-9` | Merge. |

## D. Stale after beta merge (not wrong at `9591f73f`)

| # | Item | Why stale on `origin/beta` | Fix |
| --- | --- | --- | --- |
| 66 | `API-56`, `API-66/67/68`, `SC-04/05`, `01 §8` message/revalidate edges | `update-exchange-message.ts`, `revalidate-cycle.ts`, `timetable-conflicts.ts`, `PUT /:id/message`, `POST /:id/revalidate` are feature-only | Land the feature PR first, or mark these BLOCKED on beta. |
| 67 | `04 §5.3/5.8` codes `not-urgent`, `offer-not-open`, `cycle-accepted` (revalidate) | Unreachable on beta | Same. |
| 68 | `endpoints.md` numbering references | Beta has 228 fewer lines | Rebase the pack after the feature merge. |
