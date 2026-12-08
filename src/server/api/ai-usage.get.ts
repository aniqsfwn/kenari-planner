// Model calls by purpose and prompt version: tokens, cost, time and how many answers passed the checks (the trace).
export default defineEventHandler(async (event) => {
  await requireRole(event, ['planner', 'admin'])
  const rows = useDb().prepare(`SELECT purpose, prompt_version AS prompt, model, count(*) AS calls, sum(valid) AS valid, sum(input_tokens) AS inputTokens,
    sum(output_tokens) AS outputTokens, round(sum(cast(cost_usd AS REAL)), 6) AS usd, round(avg(seconds), 2) AS avgSeconds
    FROM ai_calls GROUP BY purpose, prompt_version, model ORDER BY purpose`).all()
  const recent = useDb().prepare(`SELECT at, purpose, ref, model, prompt_version AS prompt, input_tokens AS inputTokens, output_tokens AS outputTokens, seconds,
    cost_usd AS usd, valid, written_by AS writtenBy, problems FROM ai_calls ORDER BY id DESC LIMIT 30`).all()
  return { byPrompt: rows, recent }
})
