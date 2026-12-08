import { FactoryClient } from '../factory/client.ts'
import { settings } from '../settings.ts'

let cached: { at: number, value: unknown } | null = null

// The factory's cost and KPIs so far, cached for a few seconds so many screens cost the simulator one call.
export default defineEventHandler(async (event) => {
  await requireRole(event, ['viewer', 'planner', 'admin'])
  if (!cached || Date.now() - cached.at > 5000) cached = { at: Date.now(), value: await new FactoryClient(settings().simUrl, 5000).report() }
  return cached.value
})
