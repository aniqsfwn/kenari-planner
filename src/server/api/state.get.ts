import { spentToday } from '../ai/models.ts'
import { link, planning } from '../services/runtime.ts'
import { settings } from '../settings.ts'

// Everything the planner screens need in one answer: the latest plan of the current day with its views, explanation
// and flags, the version list of the day, the connection state and the AI budget. Many screens poll it, so the answer
// is built once and kept for a second, or until the planning service reports a change.
let cache: { at: number, body: string } | null = null
let listening = false

function build() {
  const service = planning()
  const runId = service.currentRunId()
  const plan = runId ? service.latest(runId) : null
  const versions = runId && plan
    ? useDb().prepare('SELECT id, version, trigger, created_at AS createdAt, status, replan_ms AS replanMs FROM plans WHERE run_id = ? AND day = ? ORDER BY version DESC')
      .all(runId, plan.day)
    : []
  const s = settings()
  return {
    link, plan, versions, lastError: service.lastError,
    ai: { configured: Boolean(s.llmApiKey || s.localLlmModel), model: s.llmApiKey ? s.llmModel : (s.localLlmModel || null), spentTodayUsd: spentToday(useDb()), capUsd: s.dailyCostCapUsd },
    thresholds: { expediteRm: s.expediteApprovalRm, purchaseRm: s.purchaseApprovalRm, overtimeMin: s.overtimeApprovalMin },
  }
}

export default defineEventHandler(async (event) => {
  await requireRole(event, ['viewer', 'planner', 'admin'])
  if (!listening) {
    planning().bus.on('event', () => {
      cache = null
    })
    listening = true
  }
  // Kept as text: serialising the plan once serves every screen that asks within the second.
  if (!cache || Date.now() - cache.at > 1000) cache = { at: Date.now(), body: JSON.stringify(build()) }
  setResponseHeader(event, 'Content-Type', 'application/json; charset=utf-8')
  return cache.body
})
