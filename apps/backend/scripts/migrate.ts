// Applies pending migrations on deploy (run by the init container before the app starts).
//
// Uses the migration engine that `@prisma/orm-postgres` already ships in the production
// image, so the ~1 GB Prisma CLI stays a devDependency. Same behaviour as `prisma db migrate`:
// all pending migrations run in one transaction, so a failure rolls back the whole run.
// It then checks the live schema strictly, even when nothing was pending.
//
//   bun run db:deploy   # needs DATABASE_URL and an emitted contract.json

import { resolve } from 'node:path'

import { createPostgresControlClient } from '@prisma/orm-postgres/control'

import contract from '../src/infrastructure/database/contract.json' with { type: 'json' }

const connection = process.env.DATABASE_URL
if (!connection) {
  console.error('DATABASE_URL is not set')
  process.exit(1)
}

const client = createPostgresControlClient({ connection })
try {
  const result = await client.migrate({
    contract,
    migrationsDir: resolve(import.meta.dir, '../migrations'),
  })
  if (!result.ok) {
    console.error(`Migration failed (${result.failure.code}): ${result.failure.summary}`)
    if (result.failure.why) console.error(result.failure.why)
    process.exitCode = 1
  } else {
    console.log(result.value.summary)
    for (const m of result.value.applied) console.log(`  applied ${m.dirName}`)

    // The marker can say "up to date" while the live schema has drifted, so check the schema itself
    // (same as `db:verify --strict`) before the app is allowed to start.
    const verified = await client.schemaVerify({ contract, strict: true })
    if (!verified.ok) {
      console.error(`Schema verification failed: ${verified.summary}`)
      for (const issue of verified.schema.issues) console.error(`  ${JSON.stringify(issue)}`)
      process.exitCode = 1
    } else {
      console.log('Schema matches the contract')
    }
  }
} finally {
  await client.close()
}
