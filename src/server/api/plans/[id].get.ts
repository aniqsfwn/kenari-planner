import { toRecord, type PlanRow } from '../../services/planning.ts'

export default defineEventHandler(async (event) => {
  await requireRole(event, ['viewer', 'planner', 'admin'])
  const row = useDb().prepare('SELECT * FROM plans WHERE id = ?').get(idParam(event)) as unknown as PlanRow | undefined
  if (!row) throw createError({ statusCode: 404, statusMessage: 'No such plan.' })
  return { plan: toRecord(row) }
})
