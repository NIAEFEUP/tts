// Warm up / backfill the local catalog with the classes and weekly schedule
// slots of every occurrence of one academic year, from Sigarra's faculty
// calendar API (all faculties, not just FEUP).
//
// The API lazily refreshes an occurrence on `GET /v1/occurrences/:id/classes`
// (TTL + retry backoff, see #1069), so this command is optional: run it once
// at semester start so the first student requests are warm, or use it to
// backfill a fresh database without waiting for reads. It claims the same
// per-occurrence lease and stamps `classesSyncedAt` / `classesSyncAttemptedAt`
// too.
//
// The refresh endpoint (`PUT /v1/users/me/schedule/refresh`) only accepts
// classes that already exist locally, so a fresh database cannot refresh a
// real student until this command has run or a read has warmed the occurrence.
//
// Unlike `db:seed` / `db:seed:demo`, this never truncates or deletes classes,
// users, enrollments, exchanges or sessions. It upserts Class, ScheduleSlot,
// SlotClass, Professor and SlotProfessor rows, and prunes the schedule rows
// Sigarra no longer reports for the classes it still returns.
//
// Run (from apps/backend):
//   bun run catalog:sync-classes --year 2026
//   bun run catalog:sync-classes --year 2026 --courses 22841,22862,10861
//
// Requires SIGARRA_USERNAME / SIGARRA_PASSWORD (the same service account the
// schedule refresh uses) and a `varlock run` entry point, which the package
// script provides.

import { pathToFileURL } from 'node:url'
import { ENV } from 'varlock/env'

import { createSyncCatalogClasses } from '@/application/use-cases/catalog/sync-catalog-classes'
import { db } from '@/infrastructure/database/prisma'
import { createCatalogClassStore } from '@/infrastructure/database/repositories/prisma-catalog-class.store'
import { createSigarraCalendarClassSync } from '@/infrastructure/external/sigarra-calendar-class-sync'

const USAGE = 'Usage: bun run catalog:sync-classes --year <academic year> [--courses <id,id,...>]'

export type SyncClassesArgs = {
  year: number
  courseIds?: number[]
}

function parsePositiveInteger(value: string, flag: string): number {
  if (!/^\d+$/.test(value)) throw new Error(`${flag} expects a positive integer, got "${value}"\n${USAGE}`)
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${flag} expects a positive integer, got "${value}"\n${USAGE}`)
  }
  return parsed
}

export function parseSyncClassesArgs(argv: readonly string[]): SyncClassesArgs {
  let year: number | undefined
  let courseIds: number[] | undefined

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!
    const next = () => {
      const value = argv[++index]
      if (value === undefined) throw new Error(`${arg} expects a value\n${USAGE}`)
      return value
    }

    switch (arg) {
      case '--year': {
        year = parsePositiveInteger(next(), '--year')
        break
      }
      case '--courses': {
        const values = next()
          .split(',')
          .map((value) => value.trim())
        if (values.length === 0 || values.some((value) => value === '')) {
          throw new Error(`--courses expects a comma-separated list of course ids\n${USAGE}`)
        }
        courseIds = [...new Set(values.map((value) => parsePositiveInteger(value, '--courses')))]
        break
      }
      default:
        throw new Error(`Unknown argument "${arg}"\n${USAGE}`)
    }
  }

  if (year === undefined) throw new Error(`--year is required\n${USAGE}`)
  return { year, courseIds }
}

async function main(): Promise<void> {
  const args = parseSyncClassesArgs(process.argv.slice(2))
  const username = ENV.SIGARRA_USERNAME?.trim() ?? ''
  const password = ENV.SIGARRA_PASSWORD ?? ''

  if (!username || !password) {
    throw new Error(
      'The class sync needs a Sigarra service account: set SIGARRA_USERNAME and SIGARRA_PASSWORD in apps/backend/.env',
    )
  }

  const store = createCatalogClassStore({ db })
  const source = createSigarraCalendarClassSync({ username, password })
  const sync = createSyncCatalogClasses({ source, store })

  const result = await sync({ year: args.year, courseIds: args.courseIds })
  const { written } = result

  console.log(
    `Catalog classes synced for ${args.year}: ${result.occurrenceCount} occurrences, ` +
      `${written.classes} classes, ${written.slots} slots, ${written.professors} professors created; ` +
      `${written.updatedSlots} slots and ${written.updatedProfessors} professors updated; ` +
      `${written.slotClasses} class links and ${written.slotProfessors} professor links created; ` +
      `${written.removedSlots} stale slots, ${written.removedSlotClasses} class links and ` +
      `${written.removedSlotProfessors} professor links removed.`,
  )

  if (result.emptyOccurrenceIds.length > 0) {
    console.log(
      `No lessons returned for ${result.emptyOccurrenceIds.length} occurrence(s): ` +
        `${result.emptyOccurrenceIds.join(', ')} — their timetable may not be published yet.`,
    )
  }

  if (result.failures.length > 0) {
    console.error(`${result.failures.length} occurrence(s) failed:`)
    for (const failure of result.failures) {
      console.error(`  ${failure.occurrence.id} (${failure.occurrence.year}): ${failure.message}`)
    }
    process.exitCode = 1
  }
}

const isMain =
  'Bun' in globalThis
    ? (import.meta as { main?: boolean }).main === true
    : import.meta.url === pathToFileURL(process.argv[1] ?? '').href

if (isMain) {
  try {
    await main()
  } finally {
    await db.close()
  }
}
