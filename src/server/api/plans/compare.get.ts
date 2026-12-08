import { z } from 'zod'
import { comparePlans } from '../../planning/compare.ts'
import { toRecord, type PlanRow } from '../../services/planning.ts'

const query = z.object({ a: z.coerce.number().int().positive(), b: z.coerce.number().int().positive() })

// Before and after of two plan versions (any two of the same run).
export default defineEventHandler(async (event) => {
  await requireRole(event, ['viewer', 'planner', 'admin'])
  const { a, b } = queryValid(event, query)
  const get = (id: number) => useDb().prepare('SELECT * FROM plans WHERE id = ?').get(id) as unknown as PlanRow | undefined
  const x = get(a)
  const y = get(b)
  if (!x || !y || x.run_id !== y.run_id) throw createError({ statusCode: 404, statusMessage: 'No such plans.' })
  return { diff: comparePlans(toRecord(x), toRecord(y)) }
})
