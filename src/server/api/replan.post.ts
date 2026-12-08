import { planning } from '../services/runtime.ts'

export default defineEventHandler(async (event) => {
  const user = await requireRole(event, ['planner'])
  await planning().requestReplan(`requested by ${user.name}`)
  return { ok: true }
})
