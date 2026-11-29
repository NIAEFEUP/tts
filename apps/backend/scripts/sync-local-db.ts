// Keep the local development database in step with the committed migrations.
//
// `contract.json` is git-ignored, so after pulling a branch that adds a
// migration the local artifact can be stale and `bun run migrate` may not see
// the new migration at all. A plain `migrate` also leaves the `db` ref behind.
// This script emits the contract first, reports what is pending, applies it,
// advances the ref, and verifies the result in one go.
//
// It is deliberately local-only: it refuses a DATABASE_URL that is not a
// loopback address, so it can never be pointed at staging or production.
//
// Run from the repo root or from apps/backend:
//   bun run db:sync
//   bun run db:sync -- --dry-run   # emit the contract, apply nothing
//   bun run db:sync -- --reseed    # also rebuild the demo data (destructive)

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isIP } from 'node:net'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BACKEND_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DRY_RUN = process.argv.includes('--dry-run') || process.argv.includes('-n')
const RESEED = process.argv.includes('--reseed')
const CATALOG_YEARS_MIGRATION = '20261115T1830_add_course_unit_year'

const COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR
const paint = (code: string, text: string): string => (COLOR ? `\x1b[${code}m${text}\x1b[0m` : text)
const green = (text: string): string => paint('32', text)
const yellow = (text: string): string => paint('33', text)
const red = (text: string): string => paint('31', text)
const dim = (text: string): string => paint('2', text)
const bold = (text: string): string => paint('1', text)

type PrismaError = {
  code?: string
  summary?: string
  why?: string
  nextActions?: Array<{ label?: string; command?: string }>
}

type PrismaDiagnostic = {
  code?: string
  severity?: string
  summary?: string
  why?: string
  nextActions?: Array<{ label?: string; command?: string }>
}

type PrismaEnvelope<T> = {
  ok: boolean
  result?: T
  error?: PrismaError
  diagnostics?: PrismaDiagnostic[]
}

type PrismaRun = {
  code: number
  stdout: string
  stderr: string
}

type Migration = {
  name: string
  status: 'pending' | 'applied' | 'unreachable' | null
  operationCount: number
  fromContract: string | null
  toContract: string
}

type MigrationSpace = {
  space: string
  currentContract: string | null
  targetContract: string
  migrations: Migration[]
}

type MigrationStatusResult = {
  ok: boolean
  spaces: MigrationSpace[]
  summary: string
}

type MigrateResult = {
  ok: boolean
  migrationsApplied: number
  migrationsTotal: number
  applied: Array<{ spaceId: string; dirName: string; operationsExecuted: number }>
  summary: string
}

const ERROR_HINTS: Record<string, string[]> = {
  'DRIVER.CONNECTION_FAILED': [
    'Is PostgreSQL running? Start it from the repo root:',
    '  docker compose up -d --wait',
    'Then check DATABASE_URL in apps/backend/.env.',
  ],
  'MIGRATION.UNFILLED_PLACEHOLDER': [
    'The migration still has an unfilled data transform.',
    'Fill the placeholder in migrations/app/<dir>/migration.ts, self-emit it with',
    '  node migrations/app/<dir>/migration.ts',
    'then run `bun run db:sync` again.',
  ],
  'MIGRATION.HASH_MISMATCH': [
    'A migration.ts file was edited without re-emitting it. Run:',
    '  node migrations/app/<dir>/migration.ts',
  ],
  'MIGRATION.PATH_UNREACHABLE': [
    'There is no on-disk migration path from the local database to the current contract.',
    'If you changed contract.prisma, plan the missing migration first:',
    '  cd apps/backend && bun run migration:plan -- --name <slug>',
    'Otherwise inspect the graph:',
    '  cd apps/backend && bun run migration:status',
  ],
  'MIGRATION.MARKER_MISMATCH': [
    'The local database marker is not part of the on-disk migration graph.',
    'Inspect the drift before touching anything:',
    '  cd apps/backend && bun run db:verify',
  ],
  'MIGRATION.PLAN_ORIGIN_UNKNOWN': [
    'The local `db` ref is missing or does not point at the migration graph. Realign it with:',
    '  cd apps/backend && bun run db:update',
  ],
}

function resolvePrismaBin(): string {
  const candidates = [
    resolve(BACKEND_DIR, 'node_modules/.bin/prisma'),
    resolve(BACKEND_DIR, '../../node_modules/.bin/prisma'),
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? 'prisma'
}

function runPrisma(args: string[]): PrismaRun {
  const result = spawnSync(resolvePrismaBin(), args, {
    cwd: BACKEND_DIR,
    encoding: 'utf8',
    env: process.env,
  })

  if (result.error) {
    fail(`Could not start the Prisma CLI: ${result.error.message}`)
  }

  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

function runBunScript(script: string): PrismaRun {
  const result = spawnSync(process.execPath, ['run', script], {
    cwd: BACKEND_DIR,
    encoding: 'utf8',
    env: process.env,
  })

  if (result.error) {
    fail(`Could not start \`bun run ${script}\`: ${result.error.message}`)
  }

  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

function lastLine(output: string): string | null {
  return (
    output
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1) ?? null
  )
}

function parseEnvelope<T>(run: PrismaRun): PrismaEnvelope<T> | null {
  const lines = run.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]
    if (!line?.startsWith('{')) continue

    try {
      const parsed = JSON.parse(line) as { envelope?: PrismaEnvelope<T> }
      if (parsed.envelope) return parsed.envelope
    } catch {
      // Command progress lines are not JSON; keep looking for the result.
    }
  }

  return null
}

function fail(message: string): never {
  console.error(`${red('✗')} ${message}`)
  process.exit(1)
}

function reportFailure(run: PrismaRun, fallback: string): never {
  const envelope = parseEnvelope<unknown>(run)
  if (!envelope?.error) {
    console.error(`${red('✗')} ${fallback}`)
    const detail = (run.stderr.trim() || run.stdout.trim()).split('\n').slice(-8).join('\n')
    if (detail) console.error(dim(detail))
    process.exit(1)
  }

  const { error } = envelope
  console.error(`${red('✗')} ${error.summary ?? fallback}`)
  if (error.why) console.error(`  ${error.why}`)

  const hints = error.code ? ERROR_HINTS[error.code] : undefined
  if (hints) {
    console.error()
    for (const hint of hints) console.error(`  ${hint}`)
  } else {
    for (const action of error.nextActions ?? []) {
      const text = action.command ?? action.label
      if (text) console.error(`  ${dim('→')} ${text}`)
    }
  }

  if (error.code) console.error(`\n  ${dim(error.code)}`)
  process.exit(1)
}

function describeDatabase(): string | null {
  const raw = process.env.DATABASE_URL
  if (!raw) return null

  try {
    const url = new URL(raw)
    const name = url.pathname.replace(/^\//, '')
    return `${url.hostname}${url.port ? `:${url.port}` : ''}${name ? `/${name}` : ''}`
  } catch {
    return null
  }
}

function databaseHosts(): string[] | null {
  const raw = process.env.DATABASE_URL
  if (!raw) return null

  try {
    const url = new URL(raw)
    // `pg-connection-string` lets a query parameter override the URL host, so
    // the guard must inspect both forms.
    return [url.hostname, ...url.searchParams.getAll('host'), ...url.searchParams.getAll('hostaddr')].filter(
      (host) => host.trim() !== '',
    )
  } catch {
    return null
  }
}

function isLoopbackHost(value: string): boolean {
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
  if (host === 'localhost' || host === '0.0.0.0') return true
  if (host.startsWith('/')) return true // Unix socket path.

  if (isIP(host) === 4) return host.startsWith('127.')
  if (isIP(host) === 6) return host === '::1' || host.startsWith('::ffff:127.')
  return false
}

function nonLoopbackHost(): string | null {
  const hosts = databaseHosts()
  if (!hosts) return null
  return hosts.find((host) => !isLoopbackHost(host)) ?? null
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`
}

// `migration status` only tags the migration that produced the marker, so walk
// the on-disk graph back from the marker's contract to learn what the database
// has actually applied.
function appliedHistory(space: MigrationSpace): Migration[] {
  const byTarget = new Map(space.migrations.map((migration) => [migration.toContract, migration]))
  const history: Migration[] = []
  let contract = space.currentContract

  while (contract !== null) {
    const migration = byTarget.get(contract)
    if (!migration || history.includes(migration)) break
    history.push(migration)
    contract = migration.fromContract
  }

  return history
}

function printPending(pending: Array<Migration & { space: string }>, spaces: MigrationSpace[]): void {
  console.log(`${yellow('●')} ${plural(pending.length, 'new migration')}:`)
  console.log()

  // `migration status` lists newest first; apply order is oldest first.
  for (const migration of [...pending].reverse()) {
    const space = spaces.length > 1 ? `${dim(`${migration.space} · `)}` : ''
    const operations = dim(`(${plural(migration.operationCount, 'operation')})`)
    console.log(`  ${space}${migration.name}  ${operations}`)
  }
}

function main(): void {
  const database = describeDatabase()

  console.log()
  console.log(`${bold('TTS')} ${dim('·')} local database sync`)
  if (database) console.log(`  ${dim('database')}  ${database}`)
  console.log()

  const remoteHost = nonLoopbackHost()
  if (remoteHost) {
    console.error(`${red('✗')} DATABASE_URL points at ${remoteHost}, which is not a loopback address.`)
    console.error('  db:sync only migrates the local development database.')
    process.exit(1)
  }

  const emit = runPrisma(['contract', 'emit', '--quiet'])
  if (emit.code !== 0) reportFailure(emit, 'Could not emit the Prisma contract.')
  console.log(`${dim('›')} Emit Prisma contract  ${green('done')}`)

  const statusRun = runPrisma(['migration', 'status', '--json', '--quiet'])
  const status = parseEnvelope<MigrationStatusResult>(statusRun)
  if (statusRun.code !== 0 || !status?.ok || !status.result) {
    reportFailure(statusRun, 'Could not read the local migration status.')
  }

  const result = status.result
  const spaces = result.spaces ?? []

  for (const diagnostic of status.diagnostics ?? []) {
    console.log(`${yellow('!')} ${diagnostic.summary ?? diagnostic.code ?? 'Migration warning'}`)
  }

  if (spaces.length > 0 && spaces.every((space) => space.currentContract === null)) {
    console.error(`${yellow('!')} The database has no migration marker yet.`)
    console.error()
    console.error('  If this is a brand-new database, initialise it once:')
    console.error()
    console.error('    cd apps/backend')
    console.error('    bun run db:init')
    console.error('    bun run db:seed:demo')
    console.error()
    console.error('  Then run `bun run db:sync` after pulling new migrations.')
    if (RESEED) {
      console.error()
      console.error('  `--reseed` was skipped: the setup above already seeds the demo data.')
    }
    // Not a script failure: a fresh database needs a one-time manual setup.
    return
  }

  const pending = spaces.flatMap((space) =>
    space.migrations
      .filter((migration) => migration.status === 'pending')
      .map((migration) => ({ ...migration, space: space.space })),
  )

  const unreachable = spaces.flatMap((space) =>
    space.migrations
      .filter((migration) => migration.status === 'unreachable')
      .map((migration) => ({ ...migration, space: space.space })),
  )

  if (unreachable.length > 0) {
    console.error(`${red('✗')} The local database is on a migration branch that cannot reach this contract.`)
    console.error('  This usually means a migration from another branch was applied and later removed.')
    console.error()
    console.error('  Inspect the graph and the drift:')
    console.error('    cd apps/backend && bun run migration:status')
    console.error('    cd apps/backend && bun run db:verify')
    process.exit(1)
  }

  // A marker that no on-disk migration produced, or a contract the graph cannot
  // reach, leaves every migration "applied" or unknown and nothing pending, so
  // the per-migration statuses alone would report success. When nothing is
  // pending, compare the marker's contract with the target instead.
  const diverged = spaces.filter(
    (space) => space.currentContract !== null && space.currentContract !== space.targetContract,
  )

  if (pending.length === 0 && diverged.length > 0) {
    console.error(`${red('✗')} ${result.summary}`)
    console.error()
    console.error('  The local database is not on a migration path to the current contract.')
    console.error('  The marker may have been written outside the migration system.')
    console.error()
    console.error('  Inspect the drift, then re-sign the marker once it matches:')
    console.error('    cd apps/backend && bun run db:verify')
    console.error('    cd apps/backend && bun run db:sign')
    process.exit(1)
  }

  if (pending.length > 0) {
    printPending(pending, spaces)
    console.log()
  } else {
    console.log(`${green('✓')} The local database is up to date.`)
  }

  if (DRY_RUN) {
    if (pending.length > 0) {
      console.log(dim('Dry run: nothing applied. Run `bun run db:sync` to apply.'))
    }
    return
  }

  if (pending.length > 0) {
    console.log(`${dim('›')} Applying migrations  ${dim('…')}`)
  }

  const migrateRun = runPrisma(['db', 'migrate', '--advance-ref', 'db', '--json', '--quiet'])
  const migrate = parseEnvelope<MigrateResult>(migrateRun)
  if (migrateRun.code !== 0 || !migrate?.ok || !migrate.result) {
    reportFailure(migrateRun, 'Could not apply the pending migrations.')
  }

  const applied = migrate.result.applied ?? []

  if (applied.length > 0) {
    console.log()
    for (const migration of applied) {
      console.log(
        `  ${green('✓')} ${migration.dirName} ${dim(`(${plural(migration.operationsExecuted, 'operation')})`)}`,
      )
    }
  }

  // The repair matters whenever the backfill migration is in the database's
  // history, not only when this run applied it — a database that went through
  // the old `migrate` / `db:update` flows can still carry the placeholder
  // years. `db:verify` does not catch that, so gate on history plus this run's
  // batch. The seed below already writes the real years, so skip it when
  // reseeding. Empty/partial catalogs make this script refuse to guess, so a
  // failure is a warning rather than a failed sync. Run it before verification
  // so a later schema-drift failure cannot skip the repair.
  const needsCatalogYears =
    !RESEED &&
    (applied.some((migration) => migration.dirName.startsWith(CATALOG_YEARS_MIGRATION)) ||
      spaces.some((space) =>
        appliedHistory(space).some((migration) => migration.name.startsWith(CATALOG_YEARS_MIGRATION)),
      ))

  if (needsCatalogYears) {
    console.log(`${dim('›')} Syncing course-unit years  ${dim('…')}`)
    const sync = runBunScript('catalog:sync-years')
    if (sync.code === 0) {
      console.log(`  ${green('✓')} ${lastLine(sync.stdout) ?? 'Catalog years synced.'}`)
    } else {
      console.log(`  ${yellow('!')} Could not sync course-unit years automatically.`)
      console.log('    Once the catalog is seeded, run `bun run catalog:sync-years` (apps/backend).')
    }
  }

  console.log()
  console.log(`${dim('›')} Verifying database  ${dim('…')}`)
  const verifyRun = runPrisma(['db', 'verify', '--json', '--quiet'])
  const verify = parseEnvelope<{ ok: boolean; summary: string }>(verifyRun)

  if (verifyRun.code !== 0 || !verify?.ok || !verify.result?.ok) {
    const diagnostics = verify?.diagnostics ?? []
    if (diagnostics.length > 0) {
      console.error(`${red('✗')} The database does not match the contract.`)
      for (const diagnostic of diagnostics) {
        if (diagnostic.summary) console.error(`  ${diagnostic.summary}`)
        if (diagnostic.why) console.error(`  ${diagnostic.why}`)
        for (const action of diagnostic.nextActions ?? []) {
          const text = action.command ?? action.label
          if (text) console.error(`  ${dim('→')} ${text}`)
        }
      }
      console.error('  Inspect the drift with `cd apps/backend && bun run db:verify`.')
      process.exit(1)
    }

    reportFailure(verifyRun, 'The database did not verify against the contract.')
  }

  for (const diagnostic of verify.diagnostics ?? []) {
    console.log(`${yellow('!')} ${diagnostic.summary ?? diagnostic.code ?? 'Verification warning'}`)
  }
  console.log(`  ${green('✓')} ${verify.result.summary}`)

  if (RESEED) {
    console.log()
    console.log(`${dim('›')} Reseeding demo data  ${dim('…')}`)
    const seed = runBunScript('db:seed:demo')
    if (seed.code !== 0) {
      console.error(`${red('✗')} Could not reseed the demo data.`)
      const detail = (seed.stderr.trim() || seed.stdout.trim()).split('\n').slice(-8).join('\n')
      if (detail) console.error(dim(detail))
      process.exit(1)
    }
    console.log(`  ${green('✓')} ${lastLine(seed.stdout) ?? 'Demo data reseeded.'}`)
  }

  if (applied.length > 0) {
    console.log()
    console.log(`${green('✓')} Applied ${plural(applied.length, 'migration')}. The local database is up to date.`)
  }
}

main()
