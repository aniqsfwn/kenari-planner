import { decisionSchema } from '../../shared/schemas.ts'
import { planning } from '../services/runtime.ts'

// A planner approves or rejects a flagged decision (an expedite, a large purchase, overtime) or a fact read from a message.
export default defineEventHandler(async (event) => {
  const user = await requireRole(event, ['planner'])
  const { item, decision } = await readValid(event, decisionSchema)
  try {
    await planning().decide(item, decision, user.id, requestIdOf(event))
    return { ok: true }
  }
  catch (error) {
    asHttpError(error)
  }
})
