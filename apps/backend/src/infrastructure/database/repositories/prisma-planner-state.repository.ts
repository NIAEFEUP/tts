import type { PlannerState, PlannerStateRepository } from '@/domain/ports/planner-state.repository'
import type { Db } from '@/infrastructure/database/prisma'

type PlannerStateRow = { year: number; state: string; updatedAt: { epochMilliseconds: number } }

const toPlannerState = (row: PlannerStateRow): PlannerState => ({
  year: row.year,
  state: row.state,
  updatedAt: new Date(row.updatedAt.epochMilliseconds),
})

/** Prisma implementation of `PlannerStateRepository`. (userId, year) is the primary key. */
export function createPlannerStateRepository({ db }: { db: Db }): PlannerStateRepository {
  return {
    async find(userId, year) {
      const row = await db.orm.public.PlannerState.where({ userId, year }).select('year', 'state', 'updatedAt').first()
      return row ? toPlannerState(row) : null
    },

    async save(userId, year, state) {
      // One atomic insert-or-update on the primary key, so two devices saving
      // at once cannot both insert and trip the key. `updatedAt` is set by the
      // column default on insert and by the ORM on update.
      const row = await db.orm.public.PlannerState.upsert({
        create: { userId, year, state },
        update: { state },
      })
      return toPlannerState(row)
    },

    async delete(userId, year) {
      await db.orm.public.PlannerState.where({ userId, year }).deleteAll()
    },
  }
}
