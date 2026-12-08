// The append-only audit trail, newest first: sign-ins, decisions, submissions, account changes.
export default defineEventHandler(async (event) => {
  await requireRole(event, ['planner', 'admin'])
  return { audit: useDb().prepare(`SELECT a.id, a.at, a.action, a.entity, a.entity_id, a.reason, a.new_value, a.request_id, u.name AS actor
    FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 300`).all() }
})
