import { submitSchema } from '../../shared/schemas.ts'
import { FactoryError } from '../factory/client.ts'
import { planning } from '../services/runtime.ts'

// Sends today's plan to the factory. Decisions that are not approved are left out; the plan is checked and dry-run first.
export default defineEventHandler(async (event) => {
  const user = await requireRole(event, ['planner'])
  const { reason } = await readValid(event, submitSchema)
  try {
    const sent = await planning().submit(user.id, reason || 'submitted by a planner', requestIdOf(event))
    return { ok: true, held: sent.held, fallback: sent.fallback }
  }
  catch (error) {
    if (error instanceof FactoryError) throw createError({ statusCode: 409, statusMessage: `The factory refused the plan: ${error.message}` })
    asHttpError(error)
  }
})
