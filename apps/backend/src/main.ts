import { node } from '@elysiajs/node'
import { Elysia, t } from 'elysia'
import { cors } from '@elysiajs/cors'
import { pathToFileURL } from 'node:url'
import { ENV } from 'varlock/env'
import { errorHandler } from '@/interface/middleware/error-handler'
import { loadAuthConfig } from '@/core/config/auth'
import { apiDetail } from '@/interface/openapi/operation'
import { openapiPlugin } from '@/interface/openapi/plugin'
import { createApiRoutes } from '@/interface/routes/api.routes'
import { createRepositories } from '@/infrastructure/database/repositories'
import { db } from '@/infrastructure/database/prisma'
import { createSigarraOidcProvider } from '@/infrastructure/external/sigarra-oidc.provider'
import { createSigarraDirectAuth } from '@/infrastructure/external/sigarra-direct-auth'
import {
  createSigarraScheduleSync,
  createUnconfiguredScheduleSync,
} from '@/infrastructure/external/sigarra-schedule-sync'
import { createSigarraCalendarClassSync } from '@/infrastructure/external/sigarra-calendar-class-sync'
import { createSigarraStudentPhotoSource } from '@/infrastructure/external/sigarra-student-photo'
import { createSigarraStudentCourseMetadataSource } from '@/infrastructure/external/sigarra-student-course-metadata'
import { createEnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import { createSyncStudentCourseMetadata } from '@/application/use-cases/students/sync-student-course-metadata'
import { createGetActiveTerm } from '@/application/use-cases/config/active-term'
import { createCheckTermSchedules } from '@/application/use-cases/config/check-term-schedules'
import type { CheckTermSchedules } from '@/application/use-cases/config/check-term-schedules'
import { createCatalogClassStore } from '@/infrastructure/database/repositories/prisma-catalog-class.store'
import { createEnsureOccurrenceClasses } from '@/application/use-cases/catalog/ensure-occurrence-classes'
import type { EnsureOccurrenceClasses } from '@/application/use-cases/catalog/ensure-occurrence-classes'
import type { Repositories } from '@/infrastructure/database/repositories'
import type { AuthConfig } from '@/core/config/auth'
import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import type { StudentPhotoSource } from '@/domain/ports/student-photo.source'
import type { StudentCourseMetadataSource } from '@/domain/ports/student-course-metadata.source'
import type { ActiveTerm } from '@/domain/value-objects/active-term'

/**
 * Dependencies the interface layer receives from the composition root. Every
 * one can be overridden by a test, which is what keeps `tests/` free of a
 * database: pass a fake and the whole app still boots through `createApp()`.
 */
export type AppDependencies = {
  repositories: Partial<Repositories>
  auth: Partial<{
    config: AuthConfig
  }>
  scheduleSync?: ScheduleSync
  classesRefresh?: EnsureOccurrenceClasses
  classesRefreshWaitMs?: number
  studentPhotos?: StudentPhotoSource
  studentCourseMetadataSync?: StudentCourseMetadataSource
  /** `null` explicitly disables the schedule check (tests); omit to build it from credentials. */
  checkTermSchedules?: CheckTermSchedules | null
}

/**
 * Chooses the schedule-sync implementation from the configured Sigarra
 * credentials. Extracted from `createApp` so the selection (real sync in dev
 * included) can be tested without starting the server or reaching Sigarra.
 *
 * Both credentials must be present; when either is missing the route keeps its
 * unconfigured stub, which fails without touching enrollments.
 */
export type ActiveTermReader = () => Promise<ActiveTerm>

export function createScheduleSync(
  credentials: { username: string; password: string },
  activeTerm: ActiveTermReader,
  override?: ScheduleSync,
  createReal: (credentials: { username: string; password: string }, activeTerm: ActiveTermReader) => ScheduleSync = (
    creds,
    resolveTerm,
  ) => createSigarraScheduleSync({ ...creds, activeTerm: resolveTerm }),
  createUnconfigured: () => ScheduleSync = createUnconfiguredScheduleSync,
): ScheduleSync {
  if (override) return override

  return credentials.username && credentials.password ? createReal(credentials, activeTerm) : createUnconfigured()
}

/**
 * Builds the student course-metadata source when a Sigarra service account is
 * configured. Without credentials it returns `undefined`, disabling the
 * metadata step; the default schedule refresh also cannot sign in to Sigarra
 * and fails before replacing enrollments. Extracted like `createScheduleSync`
 * so credential selection is testable without Sigarra.
 */
export function createStudentCourseMetadataSync(
  credentials: { username: string; password: string },
  override?: StudentCourseMetadataSource,
  createReal: (credentials: {
    username: string
    password: string
  }) => StudentCourseMetadataSource = createSigarraStudentCourseMetadataSource,
): StudentCourseMetadataSource | undefined {
  if (override) return override
  if (!credentials.username || !credentials.password) return undefined
  return createReal(credentials)
}

/**
 * Builds the lazy class-refresh use case when a Sigarra service account is
 * configured. Without credentials the route keeps serving the database only —
 * the same behaviour as before #1069. Extracted like `createScheduleSync` so
 * the credential selection is testable without Sigarra or a database.
 */
export function createClassesRefresh(
  credentials: { username: string; password: string },
  override?: EnsureOccurrenceClasses,
  createReal: (credentials: { username: string; password: string }) => EnsureOccurrenceClasses = (creds) => {
    const source = createSigarraCalendarClassSync(creds)
    const store = createCatalogClassStore({ db })
    return createEnsureOccurrenceClasses({
      source,
      store,
      ttlMinutes: ENV.CLASSES_SYNC_TTL_MINUTES,
      retryMinutes: ENV.CLASSES_SYNC_RETRY_MINUTES,
    })
  },
): EnsureOccurrenceClasses | undefined {
  if (override) return override
  if (!credentials.username || !credentials.password) return undefined
  return createReal(credentials)
}

/**
 * Builds the admin term schedule check when a Sigarra service account is
 * configured. Like `createClassesRefresh`, credentials gate it; without them
 * the admin route answers 503 instead of pretending the check passed.
 */
export function createTermScheduleChecker(
  credentials: { username: string; password: string },
  override?: CheckTermSchedules | null,
  createReal: (credentials: { username: string; password: string }) => CheckTermSchedules = (creds) => {
    const source = createSigarraCalendarClassSync(creds)
    const store = createCatalogClassStore({ db })
    return createCheckTermSchedules({ source, store })
  },
): CheckTermSchedules | undefined {
  if (override === null) return undefined
  if (override) return override
  if (!credentials.username || !credentials.password) return undefined
  return createReal(credentials)
}

export function createApp(dependencies: Partial<AppDependencies> = {}) {
  const defaults = createRepositories(db, { adminDecisionKeepDays: ENV.ADMIN_DECISION_KEEP_DAYS })
  const config = dependencies.auth?.config ?? loadAuthConfig()

  const repositories: Repositories = {
    ...defaults,
    ...dependencies.repositories,
  }

  const provider = createSigarraOidcProvider({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: config.redirectUri,
    authorizeEndpoint: config.authorizeEndpoint,
    tokenEndpoint: config.tokenEndpoint,
    userinfoEndpoint: config.userinfoEndpoint,
    scopes: config.scopes,
  })
  const sigarraDirect = createSigarraDirectAuth()
  // The active term is one admin-controlled Setting, shared by the public
  // config endpoint and the schedule sync so they can never disagree.
  const getActiveTerm = createGetActiveTerm({ settings: repositories.settingsRepository })
  // The same Sigarra account backs the dev login, schedule refresh, lazy class refresh and photos.
  const scheduleSync = createScheduleSync(config.devAccount, getActiveTerm, dependencies.scheduleSync)
  const studentCourseMetadataSync = createStudentCourseMetadataSync(
    config.devAccount,
    dependencies.studentCourseMetadataSync,
  )
  // Created once so the per-student refresh queue spans concurrent requests.
  const refreshStudentCourseMetadata = studentCourseMetadataSync
    ? createSyncStudentCourseMetadata({
        source: studentCourseMetadataSync,
        courses: repositories.courseRepository,
        metadata: repositories.studentCourseMetadataRepository,
      })
    : undefined
  // Admin decisions only need the schedule to exist, so they never wait on
  // Sigarra for a student who is already initialized.
  const ensureEnrollments = createEnsureEnrollments({
    sync: scheduleSync,
    enrollments: repositories.enrollmentRepository,
  })
  // One instance for every read route, so parallel reads share a fetch.
  const ensureFreshEnrollments = createEnsureEnrollments({
    sync: scheduleSync,
    enrollments: repositories.enrollmentRepository,
    ttlMinutes: ENV.SCHEDULE_SYNC_TTL_MINUTES,
  })
  const classesRefresh = createClassesRefresh(config.devAccount, dependencies.classesRefresh)
  const checkTermSchedules = createTermScheduleChecker(config.devAccount, dependencies.checkTermSchedules)
  const studentPhotos =
    dependencies.studentPhotos ??
    createSigarraStudentPhotoSource({
      username: config.devAccount.username,
      password: config.devAccount.password,
    })

  const app = new Elysia({ adapter: 'Bun' in globalThis ? undefined : node() })
    // Composition root: the interface layer gets its dependencies from the
    // context and never imports `@/infrastructure/**` itself, which the
    // clean-architecture lint rule in `.oxlintrc.json` forbids. Constructing
    // the repository does not connect — the client is lazy — so `createApp()`
    // stays usable in tests without a database.
    .decorate('repositories', repositories)
    // Credentialed CORS: the frontend sends the session cookie cross-origin
    // in dev (`:3100` → `:3000`), so the origin must be explicit.
    .use(cors({ origin: config.allowedOrigins, credentials: true }))
    .use(errorHandler)

  if (ENV.NODE_ENV !== 'production') {
    app.use(openapiPlugin)
  }

  return app
    .use(
      createApiRoutes({
        provider,
        users: repositories.userRepository,
        sessions: repositories.sessionRepository,
        sigarraDirect,
        config,
        scheduleSync,
        ensureEnrollments,
        ensureFreshEnrollments,
        classesRefresh,
        classesRefreshWaitMs: dependencies.classesRefreshWaitMs,
        studentPhotos,
        refreshStudentCourseMetadata,
        checkTermSchedules,
      }),
    )
    .get('/', () => ({ message: 'Hello from tts-be!' }), {
      response: { 200: t.Object({ message: t.String() }) },
      detail: apiDetail({ tag: 'health', summary: 'Service greeting', operationId: 'getRoot', public: true }),
    })
}

export type App = ReturnType<typeof createApp>

// `import.meta.main` only exists under Bun. When the production bundle runs
// under Node (`node dist/server.mjs`), detect the entry module via argv[1].
const isMain =
  'Bun' in globalThis
    ? (import.meta as { main?: boolean }).main === true
    : import.meta.url === pathToFileURL(process.argv[1] ?? '').href

if (isMain) {
  const port = ENV.PORT
  const app = createApp().listen(port)
  console.log(`Server running at http://localhost:${app.server?.port ?? port}`)
}
