import type { Setting, SettingsRepository } from '@/domain/ports/settings.repository'
import type { Db } from '@/infrastructure/database/prisma'

type InstantLike = { epochMilliseconds: number }

type SettingRow = {
  key: string
  value: string
  updatedAt: InstantLike
  updatedBy: string | null
}

const SETTING_COLUMNS = ['key', 'value', 'updatedAt', 'updatedBy'] as const

function toSetting(row: SettingRow): Setting {
  return {
    key: row.key,
    value: row.value,
    updatedAt: new Date(row.updatedAt.epochMilliseconds),
    updatedBy: row.updatedBy,
  }
}

/** Prisma implementation of `SettingsRepository` over the `Setting` table. */
export function createSettingsRepository({ db }: { db: Db }): SettingsRepository {
  return {
    async find(key) {
      const row = await db.orm.public.Setting.where({ key })
        .select(...SETTING_COLUMNS)
        .first()
      return row ? toSetting(row) : null
    },

    async upsert(input) {
      const row = await db.orm.public.Setting.select(...SETTING_COLUMNS).upsert({
        create: {
          key: input.key,
          value: input.value,
          updatedBy: input.updatedBy,
        },
        update: {
          value: input.value,
          updatedBy: input.updatedBy,
        },
      })
      return toSetting(row)
    },
  }
}
