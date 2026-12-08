import { planning } from '../services/runtime.ts'

// Server-sent events to the planner screens: a new plan, new messages, a decision, a submission. Pages re-read /api/state.
export default defineEventHandler(async (event) => {
  await requireRole(event, ['viewer', 'planner', 'admin'])
  const stream = createEventStream(event)
  const bus = planning().bus
  const forward = (e: Record<string, unknown>) => void stream.push({ event: String(e.type), data: JSON.stringify(e) })
  bus.on('event', forward)
  const keepalive = setInterval(() => void stream.push({ event: 'ping', data: '{}' }), 20_000)
  stream.onClosed(() => {
    bus.off('event', forward)
    clearInterval(keepalive)
  })
  return stream.send()
})
