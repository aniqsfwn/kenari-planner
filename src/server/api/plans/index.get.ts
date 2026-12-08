import { planning } from '../../services/runtime.ts'

// The plan versions of the current run, newest first, with what triggered each and its prediction.
export default defineEventHandler(async (event) => {
  await requireRole(event, ['viewer', 'planner', 'admin'])
  const runId = planning().currentRunId()
  if (!runId) return { plans: [] }
  const rows = useDb().prepare(`SELECT id, day, version, trigger, created_at AS createdAt, status, replan_ms AS replanMs, json_extract(view, '$.kpi') AS kpi
    FROM plans WHERE run_id = ? ORDER BY id DESC LIMIT 300`).all(runId) as { kpi: string }[]
  return { plans: rows.map(r => ({ ...r, kpi: JSON.parse(r.kpi) })) }
})
