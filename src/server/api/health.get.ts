import { link } from '../services/runtime.ts'

// For load balancers and the load test: no data, no sign-in.
export default defineEventHandler(() => {
  useDb().prepare('SELECT 1').get()
  return { ok: true, simulator: link.simulator, stream: link.stream }
})
