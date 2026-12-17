# 01 — Path Tree, State Machine and Control Inventory

Read this with `02-cases.csv`. A **node** is a screen/state; a **case** is one minimal
interaction on it. If a control exists in the app but not in §9, this map is incomplete — report it.

Node IDs are stable; use them verbatim in the case catalog.

---

## 1. How to read the tree

```
EX.V.5.2  →  EX (exchange) · V (view) · 5 (marketplace card) · 2 (expanded body)
```

- `[…]` = condition/precondition.
- `→` = transition caused by the interaction.
- `⚠` = known surprising/buggy behaviour; record actual behaviour rather than assuming.
- `(legacy)` = call goes to a URL the new backend does not mount (see README §0).

### 1.1 High-level navigation

```mermaid
flowchart TD
  R["/"] --> P["/planner"]
  H["/home"] --> A["/about"]
  P --> PA["Planner desktop"]
  P --> PM["Planner mobile tabs"]
  E["/exchange"] --> EO["Signed out: login card"]
  E --> EI["Signed in"]
  EI --> PED["Pedidos"]
  EI --> INS["Inscricoes"]
  PED --> CRE["Criar pedido"]
  PED --> VER["Todos / Enviados / Recebidos"]
  CRE --> DIA["Preview dialog"]
  DIA --> REL["Pedidos relacionados"]
  DIA --> OK["Aceitacao / Falha"]
  INS --> PIC["Escolher UCs"]
  INS --> SUB["Submeter pedido"]
  V["/exchange/verify/:token"] --> VF["Verificacao"]
  A --> F["/faqs"]
  A --> PR["/privacy-policy"]
  N["*"] --> NF["404"]
  AD["/admin"] --> ADP["Pedidos"]
  AD --> ADS["Definicoes"]
  AD --> ADT["Estatisticas"]
  ADV["/admin/vacancies"] --> EMPTY["Empty main"]
```

### 1.2 Exchange request flow

```mermaid
flowchart TD
  S["/exchange signed in"] --> L{"eligible CUs?"}
  L -- error --> ERR["CourseUnitsError"]
  L -- loading --> SK["Skeletons"]
  L -- empty --> NONE["Nenhuma UC para trocar"]
  L -- yes --> V["Pedidos list"]
  V --> C["Criar pedido"]
  C --> P1["Escolher disciplinas"]
  P1 --> P2["Customize cards"]
  P2 --> T{"switch 'tenho pessoas'"}
  T -- off --> CL["Class menu + hover preview"]
  T -- on --> ST["Student picker + class"]
  CL --> SUB["Submeter pedido"]
  ST --> SUB
  SUB --> D{"related requests?"}
  D -- no --> CONF["Confirmacao"]
  D -- yes --> REL["Pedidos relacionados"]
  REL --> URG["Urgente checkbox"]
  REL --> PROP["Propor troca"]
  URG --> CONF
  CONF --> R{"server response"}
  R -- ok --> ACC["Aceitacao"]
  R -- duplicate --> DUP["Cancelar anterior?"]
  R -- error --> FAIL["Falha"]
  ACC --> BACK["Fechar / Ver pedidos"]
  PROP --> TOAST["Toast success/error"]

  V --> TAB{"tab"}
  TAB -- Todos --> MK["Marketplace card"]
  TAB -- Enviados --> MI["Mine card"]
  TAB -- Recebidos --> RC["Received card"]
  MK --> PROPOSE["Propor troca"]
  MI --> CANCEL["Cancelar / editar urgente"]
  RC --> ACCEPT["Aceitar"]
```

---

## 2. Route map

| Path                       | Renders                          | Guard                       | Notes                                               |
| -------------------------- | -------------------------------- | --------------------------- | --------------------------------------------------- |
| `/`                        | redirect → `/planner`            | none                        | `Navigate replace`                                  |
| `//` / pathPrefix variants | redirect → `/planner`            | none                        | `config.pathPrefix` and `.slice(0,-1)`              |
| `/home`                    | redirect → `/about`              | none                        |                                                     |
| `/planner`                 | `TimeTableSelectorPage`          | signed-in for full planner  | signed-out: schedule + login card                   |
| `/exchange`                | `ExchangePage`                   | signed-in for full exchange | signed-out: schedule + login card                   |
| `/exchange/verify/:token`  | `ExchangeVerifyPage`             | public                      | base64 token; POSTs on mount                        |
| `/about`                   | `AboutPage`                      | public                      | `HeroPlanner` + `FeatureCards`                      |
| `/faqs`                    | `FaqsPage`                       | public                      | 9 disclosures                                       |
| `/privacy-policy`          | `PrivacyPolicyPage`              | public                      | static; external link                               |
| `/privacy`                 | `NotFoundPage`                   | public                      | ⚠ sitemap/canonical mention it but no route exists  |
| `/profile`                 | `NotFoundPage`                   | public                      | ⚠ `config.paths.profile` exists but is never routed |
| `*`                        | `NotFoundPage`                   | public                      | “404 / Página não encontrada / Voltar ao Horário”   |
| `/admin`                   | `AdminPage page="pedidos"`       | admin                       | no public Layout                                    |
| `/admin/vacancies`         | `AdminPage page="vacancies"`     | admin                       | ⚠ **empty main**; no sidebar item                   |
| `/admin/settings`          | `AdminPage page="settings"`      | admin                       | periods CRUD                                        |
| `/admin/statistics`        | `AdminPage page="statistics"`    | admin                       | 4 cards                                             |
| `/admin/<unknown>`         | `NotFoundPage`                   | public                      | ⚠ not an admin 404; falls to `*`                    |
| `/feedback`                | Sentry tunnel (nginx/Vite proxy) | public                      | **not a React route**                               |
| any path with a dot        | static 404 in production         | —                           | nginx serves files before the SPA fallback          |

Session guard (`useSession` → `GET /v1/auth/me`):

```
G.0 boot
├─ G.0.1 session loading (data undefined) → signedIn=false (login UI flashes on guarded pages)
├─ G.0.2 401 → anonymous; signedIn=false
├─ G.0.3 5xx/network → `unavailable`; signedIn=false; SWR retries
└─ G.0.4 200 signed → signedIn=true; user {username, name, is_admin, role}
```

Admin guard: `isSessionLoading` → “Loading...”; not signed in → full-page `GET /v1/auth/login`
(**always OIDC, even when `VITE_APP_FEDERATED_AUTH=false`**, so local dev shows a raw 503 when
OIDC is unconfigured); signed in non-admin → `navigate('/exchange')`; admin/superuser → render.

Login has no `return_to`: the frontend never sends it, so after login the user always lands on the
frontend root → `/planner`, even when they started at `/exchange` or `/admin`. The backend only
accepts a `return_to` whose origin equals `FRONTEND_URL`; anything else falls back to the root.

---

## 3. Global shell (G)

```
G.1 Layout (all public pages)
├─ G.1.1 Header (sticky; z-40)
│  ├─ desktop ≥768
│  │  ├─ logo + site title → Link to pathPrefix (/planner)
│  │  ├─ nav: Horários → /planner · Turmas → /exchange · Sobre → /about · FAQs → /faqs
│  │  ├─ nav: Admin only when signedIn && user.is_admin → /admin
│  │  ├─ active item underline/primary color by `location`
│  │  └─ right: signedIn ? profile dropdown : isLoading ? nothing : LoginButton
│  ├─ mobile <768
│  │  ├─ logo → /planner
│  │  ├─ FeedbackReport
│  │  ├─ profile dropdown or LoginButton
│  │  └─ hamburger → slide-down nav (same links; Admin gated)
│  └─ G.1.2 Profile dropdown (signed in)
│     ├─ role badge: ADMIN → “Admin”; SUPERUSER → “Superuser”; USER → none
│     ├─ avatar image/fallback initial
│     ├─ name + NMEC
│     └─ Sair → confirm dialog
│        ├─ Cancelar → close
│        └─ Confirmar → POST /v1/auth/logout; spinner; navigation
├─ G.1.3 Footer
│  ├─ social links: GitHub · Facebook · Twitter · Instagram · LinkedIn · Website · mailto:ni@aefeup.pt
│  └─ NIAEFEUP logo + copyright year
├─ G.1.4 FeedbackReport (fixed bottom-left ≥md; mobile header)
│  └─ opens feedback dialog; Sentry tunnel /feedback
├─ G.1.5 Toaster (global; top-center; stacks; 7s; dismiss)
└─ G.1.6 Scroll-to-top on route change
```

### G.2 Login flows

```
G.2.1 LoginButton [VITE_APP_FEDERATED_AUTH=false]
└─ click Entrar → POST /v1/auth/dev-login (no body)
   ├─ 200 → window.location.reload()
   ├─ 401 invalid-credentials → console only
   ├─ 404 dev-login disabled → console only
   ├─ 503 dev-login-not-configured → console only
   └─ network failure → unhandled/console only

G.2.2 LoginButton [VITE_APP_FEDERATED_AUTH=true]
└─ click Entrar → GET /v1/auth/login (full page)
   ├─ 302 → Sigarra → /v1/auth/callback → session cookie → return_to
   ├─ 503 oidc-not-configured → error response page
   └─ callback errors: 401 oidc-auth-error · 400 oidc-missing-code · 400 oidc-state-mismatch · 502 oidc-callback-failed

G.2.3 Logout
└─ Confirmar → POST /v1/auth/logout → clear cookie → signed-out UI
   ⚠ fetch failure still clears local UI in some callers; SWR caches may persist
```

### G.3 Root/404

```
G.3.1 unknown path → NotFoundPage → “Voltar ao Horário” → pathPrefix (/planner)
G.3.2 deep link served only if the deployment rewrites to index.html
```

---

## 4. Planner (PL)

### PL.0 shell

```
PL.0.1 /planner
├─ PL.0.2 signed out
│  ├─ schedule area (empty; classes=[] slots=[])
│  └─ login card: ShieldExclamationIcon · “Tens de iniciar sessão para poderes usar o Horário” · Entrar
├─ PL.0.3 signed in desktop ≥1024
│  ├─ PL.0.4 info banner (shown unless dismissed for current year+semester)
│  │  ├─ text: “Esta secção funciona apenas como Planner … página de Inscrições e Trocas de Turmas.”
│  │  └─ X → dismiss + persist {year, semester}
│  ├─ PL.0.5 sidebar (left/right per `sidebar-position`)
│  │  ├─ PL.1 session controller
│  │  ├─ PL.2 options strip
│  │  ├─ PL.3 selected option (rename/copy/paste/random)
│  │  ├─ PL.4 course cards + class selectors
│  │  └─ footer: Limpar + “Mudar o lado da Sidebar”
│  └─ PL.5 schedule grid
└─ PL.0.6 signed in mobile <1024
   ├─ tabs: Horário (default) | Turmas
   ├─ Horário → PL.5 mobile layout
   └─ Turmas → PL.0.5 sidebar (no side toggle; no info banner)
```

### PL.1 Session controller

```
PL.1.1 Unidades Curriculares button → PL.1.2 picker dialog
PL.1.2 Picker dialog
├─ PL.1.2.1 close: X · Está feito · Escape · backdrop
├─ PL.1.2.2 MajorSearchCombobox
│  ├─ open → list majors (planner: all)
│  ├─ type query → filter by name/acronym/faculties; accent/dot/colon tolerant; all words required
│  ├─ no match → “Nenhum curso corresponde à tua pesquisa.”
│  ├─ majors loading → spinner
│  ├─ majors error → “Não foi possível carregar a lista de cursos.” + Tentar novamente
│  ├─ majors empty → “Nenhum curso disponível.”
│  ├─ select major → label + check; persist `selected-major`; close
│  ├─ select same major → clear
│  └─ Remover Seleção → clear ⚠ clear not persisted; reload restores
├─ PL.1.2.3 no major & no picked courses → Desert + “Seleciona um curso primeiro.”
├─ PL.1.2.4 CourseYearTabs
│  ├─ loading → skeletons
│  ├─ error → “Não foi possível carregar as unidades curriculares deste curso.” + retry
│  ├─ tabs “Nº Ano” by course_unit_year (assumes contiguous years from 1)
│  ├─ select-all (checked/indeterminate) → select/clear all courses of that year
│  ├─ course checkbox ↔ picked list; adds/removes CourseOption in all 10 options
│  ├─ sort within year by ECTS desc
│  └─ empty units → empty SVG
├─ PL.1.2.5 PickedCoursesList
│  ├─ empty → NoCourseSelectedSVG
│  ├─ course card: ECTS · name (acronym) · X
│  └─ X → remove from all options + checked list
├─ PL.1.2.6 Ects counter
│  ├─ ≤36 → plain
│  ├─ 37–42 → amber info icon + recommendation tooltip
│  └─ >42 → red icon + limit tooltip
└─ PL.1.2.7 Limpar (picker) → clear all picked courses all options; dialog stays open
```

### PL.2 Options strip

```
PL.2.1 10 options “Horário 1..10” (default; no add/delete UI)
├─ hover card → tooltip name
├─ click card → select option (persist selected-option); schedule/course cards swap
├─ drag/drop → reorder; selected follows its id; persist
├─ multi-drag → reorder group
└─ index badge = position+1; avatar regenerates from name
   ⚠ corrupted/out-of-range selected index can crash
```

### PL.3 Selected option

```
PL.3.1 rename input
├─ type ≤35 chars → rename current option; persist
├─ >35 chars → ignored
├─ Enter/blur → commit; empty allowed
└─ avatar/tooltip update
PL.3.2 CopyOption
├─ no picks → clipboard '' + toast “Horário não copiado” / “Não tens nenhuma aula selecionada para copiar.”
└─ picks → base64 `course#class;…` + toast “Horário copiado”
PL.3.3 PasteOption
├─ clipboard API → single “Colar horário” button
├─ fallback menu → input/paste + Enter
├─ valid → decode; add missing courses; apply class ids to current option; toast “Horário colado!”
├─ invalid → toast “O texto do clipboard não é uma opção válida”
└─ class fetch failure → toast “Erro ao colar a opção”
PL.3.4 RandomFill
├─ dice → random valid schedule for current option; locked courses fixed
├─ chevron → popover of unique class names; toggle inclusion
├─ no classes → Desert “Não foi encontrada nenhuma turma”
└─ no valid combination → toast “Não foi possível gerar turmas!” ⚠ then possible TypeError
```

### PL.4 Course cards / class selector

```
PL.4.1 no courses → NoMajorSelectedSVG + “Ainda sem nenhuma unidade curricular selecionada” + Selecionar
PL.4.2 course card
├─ header acronym · name
├─ PL.4.3 class trigger
│  ├─ no class → “Selecionar Opção...” (50% opacity)
│  ├─ click → dropdown; loading “A carregar as aulas...”
│  ├─ error → “Não foi possível carregar as turmas desta disciplina.” + Tentar novamente
│  ├─ no classes → “Esta disciplina não tem nenhuma turma.”
│  ├─ tabs Turmas | Professores
│  ├─ hover class → live preview in schedule
│  ├─ leave class/close → restore committed
│  ├─ select class → commit; close; trigger name updates
│  ├─ Remover Seleção → clear class; close
│  └─ conflict triangle: amber (T-only) / red (practical)
├─ PL.4.4 lock button
│  ├─ disabled when no class
│  ├─ lock → trigger disabled; icon LockOpen; persist per option
│  ├─ unlock → trigger enabled
│  └─ ⚠ can be locked with null class after Remover Seleção; only sidebar Limpar recovers
└─ trash? none on course card (removal is via picker X)
PL.4.5 Professores tab
├─ Selecionar Todos / Apagar todos
├─ toggle teacher → filter classes containing that teacher
└─ none match → “Não há turmas para os professores selecionados.”
```

### PL.5 Schedule grid (shared with EX.SC)

```
PL.5.1 desktop grid Mon–Sat 08:00–23:00; lunch band 13–14
├─ lesson box (duration variants sm/md/lg)
├─ hover lesson → native title tooltip
├─ click lesson:
│  ├─ no conflict → “Inspeção de horário” + “Aula sem conflitos.” + details
│  └─ conflict → “Inspeção de Conflitos de Horários” + alert + all boxes + Ok
├─ hover conflict → “Aulas Sobrepostas” overlay
├─ type filter checkboxes → hide/show lesson types
└─ grid toggle → borders; persist
PL.5.2 mobile <1024
├─ group by day; full-width cards; no click/popover
├─ empty → “Ainda não foram selecionadas turmas!”
└─ no type filters / grid toggle
```

### PL.6 Refresh / exports / collaboration

```
PL.6.1 Refresh (hash mismatch only)
├─ button + red dot + tooltip → gradual
├─ click → refetch classes; remap class ids by name; persist; toast
└─ failure → error toast
PL.6.2 Export menu
├─ PNG → visible .schedule-area clone; download `<option>.png`/horario.png ⚠ silent no-op on mobile
├─ ICS → current option slots; weekly events; horario_tts.ics
└─ CSV → all picked courses × all option names; schedule.csv
PL.6.3 Collaboration (dev only)
├─ users button → modal
├─ create/join session → toast; green button
├─ copy link; rename participant; leave; delete previous
├─ `?session=` auto-join (dev)
└─ unexpected disconnect → toast + clear
PL.6.4 Dead code: ResetDataModal not reachable; PreviewContext unused; no option add/delete; ExchangeClassSelector unused
```

---

## 5. Exchange (EX) — deepest area

### EX.0 shell

```
EX.0.1 /exchange
├─ EX.0.2 session loading → signed-out branch flash (signedIn false)
├─ EX.0.3 signed out
│  ├─ empty schedule grid
│  └─ shield panel “Tens de iniciar sessão para começares a trocar de turmas” + Entrar
└─ EX.0.4 signed in
   ├─ EX.0.5 schedule loading → desktop “Carregando” + spinner; mobile empty text
   ├─ EX.0.6 schedule error (GET) → no UI; looks empty ⚠
   ├─ EX.0.7 refresh button (mobile top lg:hidden; desktop bottom bar hidden md:block when !loading)
   ├─ EX.0.8 schedule grid → EX.SC
   └─ EX.0.9 sidebar tabs
      ├─ Pedidos → EX.V (or EX.CR while creating)
      └─ Inscrições → EX.EN
```

### EX.V — Pedidos (view)

```
EX.V.1 entry
├─ eligible CUs error → CourseUnitsError “Não foi possível carregar …” (no retry)
├─ loading → 2 skeletons
├─ empty → FaceFrown “Nenhuma das tuas unidades curriculares dá para trocar a turma no TTS”
└─ loaded → EX.V.2
EX.V.2 header
├─ title Pedidos
└─ Criar pedido + → EX.CR.1; reset preview to original schedule
EX.V.3 request-type tabs (panels unmount on switch)
├─ Todos (default) → GET /exchange/marketplace/ (legacy)
├─ Enviados → GET /student/exchange/sent/ (legacy)
└─ Recebidos → GET /student/exchange/received/ (legacy)
EX.V.4 filters (per tab; shared state)
├─ course badge toggle → courseUnitNameFilter; refetch page 1; no selected visual
├─ class chevron → menu “Turma de destino” + class checkboxes (GET v1 classes)
│  ├─ classes loading/error → menu with header only (silent)
│  └─ check/uncheck → classesFilter base64; refetch; menu stays open
├─ state select (Enviados/Recebidos only): all | pending | accepted | canceled
│  └─ applied client-side to loaded pages only ⚠ survives tab switch but select resets visually
└─ loading schedule → 5 filter skeletons
EX.V.5 list mechanics
├─ loading → 3 card skeletons
├─ empty raw list → Desert + “Não existem pedidos.”
├─ Ver mais (hasNext) → size+1; spinner while validating
├─ non-OK/network → [] → looks empty; Recebidos may crash on undefined ⚠
└─ no auto-refresh except focus/reconnect/remount
EX.V.6 marketplace card (Todos)
├─ collapsed: avatar · issuer · acronym+from-class badges · chevron
├─ expand → chosenRequest set; grid previews request target classes
├─ collapse → grid restores original schedule
├─ expand another → previous collapses automatically
├─ per-option checkbox → include/exclude from preview/payload
├─ Selecionar todas → all true/false; recompute selectAll
├─ PROPOR TROCA
│  ├─ disabled/red when conflictSeverity
│  ├─ click → POST /exchange/direct/ (legacy) with selected options + issuer as other_student
│  ├─ success toast “Troca proposta com sucesso!”
│  ├─ error toast with mapped error (may be undefined)
│  └─ no list refresh ⚠
└─ hide/archive button never rendered (hideAbility=false) ⚠
EX.V.7 sent card (Enviados)
├─ collapsed: avatar · issuer · destination badges · status badge
├─ status: accepted=green check · pending=amber hourglass · canceled=red X (icon only)
├─ expand → options TO_FROM (Turma onde estás → para onde vais)
├─ urgent request:
│  ├─ message text
│  ├─ Editar → textarea + Salvar + Cancelar
│  ├─ Salvar → PUT /exchange/urgent/ (legacy) → success toast + local cache update
│  └─ error → “Erro a atualizar” with raw response text
├─ pending marketplace: Cancelar → PUT /exchange/marketplace/:id/cancel/ (legacy)
│  ├─ success → local badge canceled; no toast; no refetch ⚠
│  ├─ failure → silent ⚠
│  └─ button stays visible after click ⚠
└─ accepted/canceled/urgent → no Cancel button
EX.V.8 received card (Recebidos)
├─ only direct requests render
├─ collapsed: issuer · destination badges · status · pending motive
├─ motive: “Ainda não aceitaste.” | “As outras pessoas ainda não aceitaram” | “O pedido foi cancelado.”
├─ expand → only viewer’s participant options; “Troca com …”
├─ Aceitar (only pending_motive=USER_DID_NOT_ACCEPT and !accepted)
│  ├─ click → PUT /exchange/direct/:id (legacy)
│  ├─ success → toast; badge pending; motive others-not-accepted
│  ├─ error → toast + local canceled
│  └─ no “Rejeitar” control
└─ after full acceptance elsewhere → UI stays pending until reload ⚠
```

### EX.CR — Criar pedido

```
EX.CR.1 entry from EX.V.2
└─ CreateRequest shell: “Criar pedido” + Disciplina + (hidden while selecting)
   ├─ courseUnitsError → CourseUnitsError
   ├─ Disciplina + → EX.CR.2
   └─ not selecting → EX.CR.4
EX.CR.2 ChooseIncludedCourseUnits
├─ select-all checkbox “Selecionar todas as disciplinas”
│  ├─ from unchecked → select all eligible
│  └─ from checked → clear all
├─ per-CU card checkbox → add/remove from selected list (order = click order)
├─ Confirmar disciplinas → EX.CR.4; reset preview
└─ ⚠ no cancel/back; only Confirmar
EX.CR.3 selected = 0
├─ Desert + “Ainda não adicionaste nenhuma disciplina para fazer uma troca.”
└─ Voltar → EX.V (draft lost)
EX.CR.4 selected ≥1
├─ Voltar → EX.V (⚠ grid may keep last preview)
├─ Submeter pedido → EX.CR.8 dialog
├─ switch “Tenho pessoas com quem trocar”
│  ├─ ON → student picker on every card; class row hidden until student chosen
│  └─ OFF → clears other_student ⚠ card effect can re-add it
├─ one CreateRequestCard per selected CU
│  ├─ trash → remove card/request; restore that CU in grid
│  ├─ origin name = CU class excluding slots[0].lesson_type==='T' (may be blank)
│  ├─ class menu (EX.CR.5)
│  └─ student picker (EX.CR.6)
└─ Disciplina + → EX.CR.2 (adding/removing does not delete existing requests ⚠)
EX.CR.5 class menu
├─ open → classes from metadata minus origin; no loading/empty/error text
├─ hover item → grid preview + conflict recompute
├─ leave → restore selected/origin
├─ select item → commit + addRequest
└─ ⚠ metadata legacy 404 → empty menu (no error)
EX.CR.6 student picker
├─ open → searchable roster (name only)
├─ type no match → “Sem pessoas encontradas”
├─ select student with class → row becomes origin→student class; preview; request updated
├─ select student without class → preview restores; request keeps old/null destination
└─ no clear control; toggle switch off/trash only
EX.CR.7 preview dialog states
├─ NONE → title only; no body/buttons ⚠
├─ CONFIRMATION
│  ├─ direct → email copy; no urgent block
│  ├─ marketplace → marketplace copy; urgent checkbox
│  ├─ urgent checked → required textarea (1..2048)
│  ├─ conflict alert: severe → red “não é possível fazer trocas.”; warning → amber
│  ├─ duplicate alert → “cancelar o pedido anterior?” + button text change
│  ├─ submit → POST direct/marketplace (legacy)
│  ├─ ACCEPTANCE → success icon + copy + Fechar / Ver pedidos (reload)
│  └─ FAILURE → red icon + mapped/“Erro desconhecido” + Fechar
├─ OTHER_REQUESTS (related found)
│  ├─ urgent checkbox → CONFIRMATION with urgent checked
│  ├─ related card expand/collapse; preview its classes
│  ├─ select all/per-option checkboxes
│  ├─ Propor troca → POST direct (legacy); toast; no list refresh
│  ├─ Esconder → hidden + toast (resets on reopen)
│  └─ no options selected → error toast with undefined description ⚠
└─ close: X/Esc/overlay; state not reset ⚠ FAILURE can reappear
EX.CR.8 submission outcomes
├─ 400 duplicate-request → duplicate prompt
├─ 400 classes-overlap → mapped
├─ 400 students-with-incorrect-classes → mapped
├─ 400 closed period/Pedido vazio/other → “Erro desconhecido”
├─ network/HTML/empty → “Erro desconhecido”
└─ 200 → ACCEPTANCE (only res.ok checked)
```

### EX.EN — Inscrições

```
EX.EN.1 tab renders regardless of eligible gating
├─ course picker button → EX.EN.2 dialog
├─ “Cadeiras a inscrever” cards when enrollCourses>0
├─ already-enrolled list
│  ├─ error → CourseUnitsError
│  ├─ loading → 2 skeletons
│  ├─ empty → lock icon + “Não tens inscrição em nenhuma cadeira com período de inscrição aberto”
│  └─ cards: Anular inscrição / Cancelar pedido toggle
└─ Submeter → EX.EN.5
EX.EN.2 picker dialog
├─ close: X · Está feito · Esc · backdrop
├─ major combobox (allowed L.EIC/M.EIC only; persist `enrollMajor`)
├─ year tabs; select all; course checkboxes
├─ picked list X
├─ ECTS counter
├─ Limpar ⚠ clears planner CourseContext not this picker
└─ class fetch on selection change → toast “Erro ao carregar as turmas” on failure
EX.EN.3 enroll cards
└─ Remover → remove from enrollCourses (class refetch)
EX.EN.4 drop cards
└─ Anular inscrição ↔ Cancelar pedido (local selection only)
EX.EN.5 submit
├─ disabled when no selection
├─ guard toast if submitted empty “Nenhuma unidade curricular selecionada”
├─ POST /v1/enrollment-requests
├─ success → toast “Pedido submetido”; clear enroll/drop; stays on Inscrições; no list/revalidation ⚠
├─ error code → mapped toast
└─ double click → blocked by isSubmitting
```

### EX.SC — schedule / conflicts / refresh (exchange variant)

```
EX.SC.1 schedule loads from GET /v1/users/me/schedule
├─ loading → desktop “Carregando” + spinner; mobile empty text
├─ error → empty grid, no message
└─ loaded → grid + type filters + refresh
EX.SC.2 lesson interactions (same components as PL.5)
├─ inspect clean lesson
├─ click warning conflict → amber modal
├─ click severe conflict → red modal
└─ mobile cards not clickable
EX.SC.3 conflict gating
├─ T-only overlap + VITE_APP_T_CLASS_CONFLICTS=false → warning; submit allowed
├─ practical overlap → severe; preview submit still allowed ⚠ (component does not disable)
├─ VITE_APP_T_CLASS_CONFLICTS=true → T overlaps severe
└─ marketplace “Propor troca” disabled when severe
EX.SC.4 refresh
├─ click → PUT /v1/users/me/schedule/refresh then GET schedule + eligible
├─ success → close draft; reset preview/baseline
├─ codes → toasts (internal-error · schedule-classes-not-found · unauthorized)
└─ partial reload failure → “Horário atualizado, mas não foi possível recarregá-lo”
```

### EX.VF — email verify

```
EX.VF.1 /exchange/verify/:token
├─ loading → spinner
├─ valid → check icon + “Verificaste com sucesso…” + Voltar para os pedidos
├─ invalid → ban icon + “token pode estar incorreto…”
├─ expired → “O token desta troca expirou…” + Revalidar a troca
│  └─ Revalidar → POST /exchange/:id/revalidate/ (legacy) + toast (fire-and-forget) ⚠
├─ malformed base64 → atob throws → treated as invalid
└─ reload → POST runs again ⚠
```

---

## 6. Admin (AD)

```
AD.0 /admin guard
├─ loading → “Loading...”
├─ anonymous → window.location = /v1/auth/login
├─ USER → navigate /exchange
└─ ADMIN/SUPERUSER → shell

AD.1 shell
├─ sidebar: Pedidos /admin · Definições /admin/settings · Estatísticas /admin/statistics
├─ active exact-path highlight
├─ footer: Planner (full page /planner) · Sair → confirm → logout → /
└─ no public header/footer; no mobile nav (sidebar hidden md:flex)
AD.1.1 /admin/vacancies → sidebar + empty main ⚠

AD.2 Pedidos /admin
├─ heading + RequestFilters
│  ├─ course: loading/error/empty/select/clear
│  ├─ year: 1..5 only
│  ├─ state multi-select: untreated/awaiting-information/treated/rejected (not accepted)
│  ├─ Limpar (does not reset page)
│  └─ page size 10/25/50/100 (resets page)
├─ tabs: Trocas entre estudantes · Trocas urgentes · Inscrições · Trocas individuais
├─ shared pagination; tab change resets page
├─ list states
│  ├─ loading → BarLoader
│  ├─ empty → per-tab message
│  └─ non-OK → infinite BarLoader ⚠
├─ direct card
│  ├─ collapsed: #id · status · created · last validated · participants
│  ├─ expand: per-person course/vacancy rows · Visualizar · Tratar · Email
│  ├─ Validar → GET direct/validate (legacy)
│  └─ footer: Rejeitar · Marcar como aceite · Email (awaiting info)
├─ urgent card
│  ├─ expand: issuer · options · Motivo · Visualizar
│  └─ footer: Rejeitar · Aceite · Tratar · Email
├─ enrollment card
│  ├─ expand: student · options (✓ enrolling / ✗ dropping) · Visualizar
│  └─ footer: Rejeitar · Aceite · Tratar · Email
├─ marketplace card
│  ├─ expand: options + vacancy diff icon (≤0 red · =1 amber · ≥2 green)
│  └─ footer: Rejeitar · Aceite · Tratar · Email ⚠ uses urgent type
├─ actions
│  ├─ accept/reject: PUT legacy; local badge changes regardless of status ⚠; opens mailto
│  ├─ email: mailto + PUT awaiting-information (legacy) + local badge
│  ├─ treat: external Sigarra link (metadata or fallback)
│  ├─ validate: valid → “Validado agora mesmo”; invalid → “Inválido!” + hides button
│  └─ preview: “Prever horário” dialog (may be partial/empty if schedule fetch fails)
└─ pagination: prev/next/links; totalPages from last loaded tab

AD.3 Settings /admin/settings
├─ tabs Definições de Curso | Definições de Cadeira
├─ course tab
│  ├─ course list: loading/error/empty/select
│  ├─ periods table: loading/error/empty/retry; rows #/Início/Fim/Ações
│  ├─ + add form: start/end DateTimePicker; check submit; no client validation
│  ├─ edit pencil: inline pickers; check save; X cancel
│  └─ delete trash → confirm “Confirmar Exclusão” → Remover
├─ occurrence tab
│  ├─ occurrence list: loading/error/empty/select (name only)
│  ├─ periods table + same CRUD
│  └─ ⚠ occurrence id sent to course-unit legacy write; UUID period ids to int routes
└─ writes are immediate; no Save; no dirty prompt; errors in red box

AD.4 Statistics /admin/statistics
├─ 4 cards: total · accepted · rejected · pending
├─ N/A while loading/failure
├─ red error banner only on thrown SWR error (practically unreachable)
└─ placeholder “Aqui seria o espaço para gráficos”
```

---

## 7. Static pages (ST)

```
ST.1 /about
├─ stamp card flip visual (hover/animation)
├─ anchor button “Time Table Selector” → scroll to top
├─ link “Política de privacidade” → /privacy-policy
├─ section heading button → scroll + `#intro`
├─ link “página das FAQs” → /faqs
├─ features heading → scroll + `#features`
├─ FeatureCards (6 static cards)
└─ “Experimentar” → /planner
ST.2 /faqs
├─ 9 disclosures; first open by default
├─ click header → toggle; chevron rotates; analytics on open
└─ mailto:ni@aefeup.pt
ST.3 /privacy-policy
├─ static text
├─ “tts.niaefeup.pt” link is written without a scheme → resolves relative to the current page ⚠
└─ TermsFeed external link
ST.3b /privacy and /profile → 404 (no routes)
ST.4 404
└─ “Voltar ao Horário” → /planner
ST.5 /exchange/verify/:token → EX.VF
```

---

## 8. State / transition matrix (exchange request model)

Use this when designing multi-user scenarios.

Offer (`ExchangeRequest`): `OPEN → MATCHED → (OPEN on withdraw) → CANCELLED`; `EXPIRED` unused.

```
(none) --POST /v1/exchanges MARKETPLACE|URGENT--> OPEN
OPEN --POST /:id/claim (MARKETPLACE only)--> MATCHED + PENDING cycle
MATCHED --DELETE /:id/claim (claimer/creator/admin)--> OPEN + cycle CANCELLED
OPEN|MATCHED --DELETE /:id (creator/admin)--> CANCELLED
PENDING cycle --POST /:id/accept by each participant--> ACCEPTED when all
PENDING cycle --POST /:id/revalidate invalid--> cycle CANCELLED + offer CANCELLED
ACCEPTED cycle --cancel/withdraw/revalidate--> 409 cycle-accepted
```

Enrollment request: `PENDING → ACCEPTED` (admin) or `PENDING → CANCELLED` (student withdraw);
admin `REJECTED` leaves status `PENDING` and is final.

Period: open iff `startsAt <= now <= endsAt`. Create/claim/enrollment require open; accept/cancel/
withdraw/revalidate do not. Mutating/deleting an occurrence period is blocked if a pending
enrollment request would fall outside the new window.

---

## 8.5 Cross-cutting (XC) and API node names

Cases in `02-cases.csv` use these pseudo-nodes in addition to the tree nodes above.

| Node             | Meaning                                                                   |
| ---------------- | ------------------------------------------------------------------------- |
| `XC.storage`     | localStorage/sessionStorage/cookies, corruption, rollover, multi-tab      |
| `XC.network`     | slow/offline/timeout/401/403/CSRF/HTML/duplicate-submit                   |
| `XC.nav`         | back/forward, reload mid-flow, OIDC return, hash history                  |
| `XC.responsive`  | 360/390/768/1024/1440/200% zoom                                           |
| `XC.a11y`        | keyboard-only, focus trap, labels/announcements                           |
| `XC.flags`       | `T_CLASS_CONFLICTS`, `FEDERATED_AUTH`, prod/dev/staging, analytics/Sentry |
| `XC.data`        | empty/huge/stale/malformed data, period expiry, DST, Sunday slots         |
| `API.health`     | `GET /health`                                                             |
| `API.auth`       | `/v1/auth/*` and compatibility routes                                     |
| `API.catalog`    | faculties/courses/course-units/occurrences/classes/slots/periods          |
| `API.user`       | `/v1/users/me/*` and `/v1/students/*`                                     |
| `API.exchange`   | `/v1/exchanges/*`                                                         |
| `API.enrollment` | `/v1/enrollment-requests/*`                                               |
| `API.admin`      | `/v1/admin/*`                                                             |
| `API.socket`     | Socket.IO handshake absence                                               |
| `API.missing`    | documented-but-not-mounted routes                                         |
| `API.compat`     | legacy paths called by the current UI                                     |

The detailed expectations for `API.*` live in `04-api-checklist.md`.

---

## 9. Control inventory (completeness audit)

Every control that exists in code is listed here. If a tester finds a control not in this table,
add it and a case before executing.

### 9.1 Global / auth

| Control                        | Where                 | Behaviour            | Node  |
| ------------------------------ | --------------------- | -------------------- | ----- |
| Logo/site title                | Header desktop/mobile | `/planner`           | G.1.1 |
| Nav Horários/Turmas/Sobre/FAQs | Header                | route change         | G.1.1 |
| Nav Admin                      | Header (admin only)   | `/admin`             | G.1.1 |
| Hamburger                      | Header mobile         | open/close nav       | G.1.1 |
| Profile trigger                | Header signed in      | popover              | G.1.2 |
| Sair                           | profile dropdown      | confirm dialog       | G.1.2 |
| Cancelar/Confirmar logout      | dialog                | close / logout       | G.1.2 |
| Entrar                         | LoginButton           | dev POST or OIDC GET | G.2   |
| Social links                   | Footer                | external             | G.1.3 |
| Email us                       | Footer                | mailto               | G.1.3 |
| Feedback                       | layout/mobile         | dialog               | G.1.4 |
| Toast dismiss                  | Toaster               | remove               | G.1.5 |
| Voltar ao Horário              | 404                   | `/planner`           | G.3   |

### 9.2 Planner

| Control                                           | Where                            | Behaviour                        | Node       |
| ------------------------------------------------- | -------------------------------- | -------------------------------- | ---------- |
| Info banner X                                     | desktop                          | dismiss + persist                | PL.0.4     |
| Unidades Curriculares                             | session controller               | open picker                      | PL.1.1     |
| Picker close X / Está feito / Esc / backdrop      | dialog                           | close                            | PL.1.2.1   |
| Major trigger                                     | picker                           | open menu                        | PL.1.2.2   |
| Major search input                                | picker                           | filter                           | PL.1.2.2   |
| Major item                                        | picker                           | select/toggle                    | PL.1.2.2   |
| Remover Seleção                                   | picker                           | clear major                      | PL.1.2.2   |
| Retry majors                                      | picker error                     | refetch                          | PL.1.2.2   |
| Year tab                                          | picker                           | switch year                      | PL.1.2.4   |
| Select all year                                   | picker                           | all/none/indeterminate           | PL.1.2.4   |
| Course checkbox                                   | picker                           | add/remove                       | PL.1.2.4   |
| Picked course X                                   | picker                           | remove                           | PL.1.2.5   |
| Limpar (picker)                                   | picker                           | clear all courses                | PL.1.2.7   |
| ECTS icon/tooltip                                 | picker                           | hover                            | PL.1.2.6   |
| Option card                                       | sidebar                          | select                           | PL.2.1     |
| Option drag                                       | sidebar                          | reorder                          | PL.2.1     |
| Rename input                                      | sidebar                          | rename                           | PL.3.1     |
| Copy                                              | sidebar                          | clipboard + toast                | PL.3.2     |
| Paste                                             | sidebar                          | import + toast                   | PL.3.3     |
| Random dice                                       | sidebar                          | fill                             | PL.3.4     |
| Random chevron                                    | sidebar                          | class-name popover               | PL.3.4     |
| Course class trigger                              | sidebar                          | open dropdown                    | PL.4.3     |
| Class item                                        | dropdown                         | hover preview / select           | PL.4.3     |
| Remover Seleção (class)                           | dropdown                         | clear class                      | PL.4.3     |
| Turmas/Professores tabs                           | dropdown                         | switch                           | PL.4.3/4.5 |
| Teacher checkbox                                  | dropdown                         | filter                           | PL.4.5     |
| Selecionar Todos/Apagar todos                     | dropdown                         | toggle all                       | PL.4.5     |
| Retry classes                                     | dropdown error                   | refetch                          | PL.4.3     |
| Lock                                              | course card                      | lock/unlock                      | PL.4.4     |
| Limpar (sidebar)                                  | footer                           | clear current option picks+locks | PL.0.5     |
| Sidebar side toggle                               | footer desktop                   | left/right                       | PL.0.5     |
| Lesson box                                        | schedule                         | inspect/conflict                 | PL.5.1     |
| Type checkbox                                     | schedule bottom                  | hide type                        | PL.5.1     |
| Grid toggle                                       | schedule bottom                  | borders                          | PL.5.1     |
| Refresh                                           | session controller (conditional) | update classes                   | PL.6.1     |
| Export                                            | session controller               | menu                             | PL.6.2     |
| PNG/ICS/CSV                                       | export menu                      | download                         | PL.6.2     |
| Collab users                                      | session controller (dev)         | modal                            | PL.6.3     |
| Collab create/join/enter/delete/copy/rename/leave | modal                            | socket                           | PL.6.3     |

### 9.3 Exchange

| Control                                                  | Where                       | Behaviour                | Node       |
| -------------------------------------------------------- | --------------------------- | ------------------------ | ---------- |
| Refresh                                                  | mobile top / desktop bottom | PUT schedule refresh     | EX.0.7     |
| Pedidos/Inscrições tabs                                  | sidebar                     | switch (unmount)         | EX.0.9     |
| Criar pedido                                             | Pedidos header              | enter create             | EX.V.2     |
| Todos/Enviados/Recebidos tabs                            | Pedidos                     | list endpoint            | EX.V.3     |
| Course badge                                             | filters                     | toggle course filter     | EX.V.4     |
| Class chevron                                            | filters                     | menu                     | EX.V.4     |
| Class checkbox                                           | menu                        | toggle class filter      | EX.V.4     |
| State select                                             | filters                     | client filter            | EX.V.4     |
| Card chevron                                             | every card                  | expand/collapse          | EX.V.6/7/8 |
| Option checkbox                                          | marketplace card            | include/exclude          | EX.V.6     |
| Selecionar todas                                         | marketplace card            | all/none                 | EX.V.6     |
| Propor troca                                             | marketplace card            | submit direct (legacy)   | EX.V.6     |
| Editar/Cancelar/Salvar (urgent)                          | sent card                   | edit message             | EX.V.7     |
| Cancelar (marketplace)                                   | sent card footer            | cancel request           | EX.V.7     |
| Aceitar                                                  | received card               | accept direct            | EX.V.8     |
| Ver mais                                                 | list                        | next page                | EX.V.5     |
| Disciplina +                                             | create                      | picker                   | EX.CR.1    |
| Select-all CUs                                           | picker                      | all/none                 | EX.CR.2    |
| CU card checkbox                                         | picker                      | add/remove               | EX.CR.2    |
| Confirmar disciplinas                                    | picker                      | close picker             | EX.CR.2    |
| Voltar                                                   | customize                   | back to list             | EX.CR.3/4  |
| Submeter pedido                                          | customize                   | open dialog              | EX.CR.4    |
| “Tenho pessoas…” switch                                  | customize                   | toggle student mode      | EX.CR.4    |
| Trash                                                    | request card                | remove CU                | EX.CR.4    |
| Class menu trigger/item                                  | request card                | preview/select           | EX.CR.5    |
| Student picker trigger/search/item                       | request card                | select student           | EX.CR.6    |
| Dialog X / Fechar / Ver pedidos                          | preview                     | close/reload             | EX.CR.7    |
| Urgent checkbox                                          | preview                     | show textarea            | EX.CR.7    |
| Textarea                                                 | preview                     | urgent message           | EX.CR.7    |
| Submit                                                   | preview                     | POST                     | EX.CR.7    |
| Urgent checkbox (related)                                | related list                | jump to confirmation     | EX.CR.7    |
| Related card chevron/checkbox/select all/Propor/Esconder | related list                | preview/propose          | EX.CR.7    |
| Course picker button                                     | Inscrições                  | dialog                   | EX.EN.1    |
| Picker close/done                                        | dialog                      | close                    | EX.EN.2    |
| Major/select/remove                                      | dialog                      | picker                   | EX.EN.2    |
| Year tabs/select all/course checkbox                     | dialog                      | picker                   | EX.EN.2    |
| Picked X                                                 | dialog                      | remove                   | EX.EN.2    |
| Limpar (enrollment picker)                               | dialog                      | ⚠ clears planner         | EX.EN.2    |
| Remover (enroll card)                                    | Inscrições                  | remove                   | EX.EN.3    |
| Anular/Cancelar (drop card)                              | Inscrições                  | toggle                   | EX.EN.4    |
| Submeter                                                 | Inscrições                  | POST enrollment          | EX.EN.5    |
| Revalidar a troca                                        | verify expired              | POST revalidate (legacy) | EX.VF.1    |

### 9.4 Admin

| Control                                 | Where           | Behaviour         | Node |
| --------------------------------------- | --------------- | ----------------- | ---- |
| Sidebar Pedidos/Definições/Estatísticas | AdminSidebar    | navigate          | AD.1 |
| Planner                                 | sidebar footer  | `/planner`        | AD.1 |
| Sair + dialog                           | sidebar footer  | logout            | AD.1 |
| Course filter trigger/item              | Pedidos         | filter            | AD.2 |
| Year filter trigger/item                | Pedidos         | filter            | AD.2 |
| State filter trigger/items              | Pedidos         | filter            | AD.2 |
| Limpar                                  | Pedidos         | reset filters     | AD.2 |
| Page size select                        | Pedidos         | change size       | AD.2 |
| Tab items                               | Pedidos         | switch list       | AD.2 |
| Card chevron                            | cards           | expand            | AD.2 |
| Validar                                 | direct card     | validate          | AD.2 |
| Visualizar                              | cards           | preview dialog    | AD.2 |
| Tratar                                  | cards           | external Sigarra  | AD.2 |
| Email                                   | cards/footer    | mailto + awaiting | AD.2 |
| Rejeitar/Aceite                         | footer          | status change     | AD.2 |
| Pagination prev/next/pages              | bottom          | page change       | AD.2 |
| Settings tabs                           | Definições      | switch            | AD.3 |
| Course/occurrence button                | settings        | select            | AD.3 |
| +                                       | settings        | add form          | AD.3 |
| Date pickers                            | add/edit        | date change       | AD.3 |
| Check/X                                 | add/edit        | submit/cancel     | AD.3 |
| Trash                                   | table           | confirm delete    | AD.3 |
| Cancelar/Remover                        | delete dialog   | close/delete      | AD.3 |
| Retry                                   | settings errors | refetch           | AD.3 |

### 9.5 Static

| Control            | Where   | Behaviour         | Node |
| ------------------ | ------- | ----------------- | ---- |
| Stamp/card hover   | About   | visual            | ST.1 |
| Title heading      | About   | scroll top        | ST.1 |
| Privacy link       | About   | `/privacy-policy` | ST.1 |
| Section heading    | About   | hash scroll       | ST.1 |
| FAQs link          | About   | `/faqs`           | ST.1 |
| Feature heading    | About   | hash scroll       | ST.1 |
| Experimentar       | About   | `/planner`        | ST.1 |
| Disclosure buttons | FAQs    | toggle            | ST.2 |
| Email link         | FAQs    | mailto            | ST.2 |
| “tts.niaefeup.pt”  | Privacy | external          | ST.3 |
| Voltar ao Horário  | 404     | `/planner`        | ST.4 |

---

## 10. Completeness audit — what must exist for each dimension

- [ ] every route in §2 (incl. redirects and the 4 admin pages)
- [ ] 4 session states × 3 guarded pages
- [ ] 3 exchange tabs × 3 list tabs × filters × 4 states × empty/loading/error
- [ ] create flow: 0/1/all CUs × class/student × switch on/off × dialog 5 views × duplicate/conflict/urgent
- [ ] enrollment: picker states × enroll/drop × 6 error codes
- [ ] schedule: 4 lesson types × conflict/warning/none × desktop/mobile × refresh states
- [ ] planner: 10 options × locks × professors × copy/paste/random × exports × storage corruption
- [ ] admin: 4 list tabs × 4 card types × 3 actions × filters/pagination × period CRUD
- [ ] all backend endpoints and error codes in `04-api-checklist.md`
- [ ] 5 viewports, 3 browsers, 2 auth modes, 3 flag combinations

---

## 11. Beta refresh audit nodes (`origin/beta` @ `e8ca7a6a`, 2026-12-17)

Proposed by `audit/beta-refresh-e8ca7a6a.md` §1 and used by `audit/beta-refresh-cases.csv`; see the addendum for descriptions, evidence and variant mapping.

| Node                   | Parent        |
| ---------------------- | ------------- |
| `API.catalog.classes`  | `API.catalog` |
| `API.catalog.calendar` | `API.catalog` |
| `API.catalog.cli`      | `API.catalog` |
| `API.catalog.periods`  | `API.catalog` |
| `API.user.lookup`      | `API.user`    |
| `API.admin.enrollment` | `API.admin`   |
| `API.session`          | `API.auth`    |
| `G.0.5`                | `G.0`         |
| `G.1.2.1`              | `G.1.2`       |
| `G.1.2.2`              | `G.1.2`       |
| `G.1.4.1`              | `G.1.4`       |
| `G.1.4.2`              | `G.1.4`       |
| `G.1.4.3`              | `G.1.4`       |
| `G.1.4.4`              | `G.1.4`       |
| `G.1.5.1`              | `G.1.5`       |
| `G.1.1.1`              | `G.1.1`       |
| `G.1.1.2`              | `G.1.1`       |
| `G.2.4`                | `G.2`         |
| `PL.4.6`               | `PL.4`        |
| `EX.V.6.1`             | `EX.V.6`      |
| `EX.V.6.2`             | `EX.V.6`      |
| `EX.V.7.1`             | `EX.V.7`      |
| `EX.V.8.1`             | `EX.V.8`      |
| `EX.V.8.2`             | `EX.V.8`      |
| `EX.CR.7.1`            | `EX.CR.7`     |
| `EX.CR.7.2`            | `EX.CR.7`     |
| `EX.EN.2.1`            | `EX.EN.2`     |
| `EX.EN.6`              | `EX.EN`       |
| `EX.V.4.1`             | `EX.V.4`      |
| `EX.SC.4.1`            | `EX.SC.4`     |
| `AD.2.LOOKUP`          | `AD.2`        |
| `AD.2.ACTIONS`         | `AD.2`        |
| `AD.2.LIST`            | `AD.2`        |
| `AD.3.COURSE`          | `AD.3`        |
| `AD.3.OCCURRENCE`      | `AD.3`        |
| `AD.3.EDIT`            | `AD.3`        |
| `AD.4.STATS`           | `AD.4`        |
| `SYS.syncClasses`      | `SYS`         |
| `SYS.seed`             | `SYS`         |
| `XC.calendar`          | `XC.data`     |
| `ST.deploy`            | `root`        |
| `ST.seo`               | `ST` / Layout |
