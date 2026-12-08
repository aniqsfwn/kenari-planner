import { planning } from '../services/runtime.ts'

// Every message of the current run with what was read from it, newest first.
export default defineEventHandler(async (event) => {
  await requireRole(event, ['viewer', 'planner', 'admin'])
  const runId = planning().currentRunId()
  if (!runId) return { messages: [] }
  const db = useDb()
  const messages = db.prepare(`SELECT id, msg_id AS msgId, day, sender, channel, text, received_at AS receivedAt, read_by AS readBy, uncertain,
    gives_instructions AS givesInstructions, summary, problems FROM messages WHERE run_id = ? ORDER BY id DESC LIMIT 200`).all(runId) as Record<string, unknown>[]
  const facts = db.prepare(`SELECT id, message_id AS messageId, kind, data, source, status, problems FROM facts WHERE run_id = ? AND status != 'replaced' ORDER BY id`)
    .all(runId) as { messageId: number, data: string, problems: string }[]
  return {
    messages: messages.map(m => ({ ...m, problems: JSON.parse(String(m.problems)), uncertain: m.uncertain === 1, givesInstructions: m.givesInstructions === 1,
      facts: facts.filter(f => f.messageId === m.id).map(f => ({ ...f, data: JSON.parse(f.data), problems: JSON.parse(f.problems) })) })),
  }
})
