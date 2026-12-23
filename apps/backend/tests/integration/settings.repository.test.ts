import { afterAll, expect, it } from 'bun:test'

import { ACTIVE_TERM_SETTING_KEY, parseActiveTerm } from '@/domain/value-objects/active-term'
import { db } from '@/infrastructure/database/prisma'
import { createSettingsRepository } from '@/infrastructure/database/repositories/prisma-settings.repository'

import { describeDb } from './support/db-test-utils'

// Exercises the real Prisma implementation of the settings key/value store.
// Needs a seeded PostgreSQL database; run with `bun run test:db`.
const TEST_KEYS = ['settings-test-created', 'settings-test-updated']

describeDb('settings repository against the database', () => {
  const settings = createSettingsRepository({ db })

  afterAll(async () => {
    for (const key of TEST_KEYS) {
      await db.orm.public.Setting.where({ key }).delete()
    }
  })

  it('returns the seeded active term', async () => {
    const setting = await settings.find(ACTIVE_TERM_SETTING_KEY)

    expect(setting).not.toBeNull()
    expect(setting!.key).toBe(ACTIVE_TERM_SETTING_KEY)
    expect(parseActiveTerm(setting!.value)).toBeDefined()
    expect(setting!.updatedAt).toBeInstanceOf(Date)
  })

  it('upserts a row, records updatedBy, and overwrites the value on a second write', async () => {
    const key = TEST_KEYS[0]!
    await db.orm.public.Setting.where({ key }).delete()

    expect(await settings.find(key)).toBeNull()

    const firstValue = JSON.stringify({ year: 2026, semester: 1 })
    const created = await settings.upsert({ key, value: firstValue, updatedBy: 'up202012345' })

    expect(created).toMatchObject({ key, value: firstValue, updatedBy: 'up202012345' })
    expect(created.updatedAt).toBeInstanceOf(Date)
    expect(await settings.find(key)).toMatchObject({ key, value: firstValue, updatedBy: 'up202012345' })

    const secondValue = JSON.stringify({ year: 2026, semester: 2 })
    const updated = await settings.upsert({ key, value: secondValue, updatedBy: 'up202099999' })

    expect(updated).toMatchObject({ key, value: secondValue, updatedBy: 'up202099999' })
    expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(created.updatedAt.getTime())
    expect(await settings.find(key)).toMatchObject({ key, value: secondValue, updatedBy: 'up202099999' })
  })
})
