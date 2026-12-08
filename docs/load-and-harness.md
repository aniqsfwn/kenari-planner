# Load management and the AI harness

## Load: many planners and many events at once

| Concern | What the system does | Where |
| --- | --- | --- |
| A burst of events | Re-plans run one at a time; triggers that arrive during a re-plan are merged into the next one. Ten triggers at once give at most 3 versions (test), 20 injected events in 2 s gave the versions in [evaluation.md](evaluation.md) | `services/planning.ts` `requestReplan` |
| The same input twice | The event stream and the 3-second poll often fire for the same change: a re-plan with the same briefing and the same facts makes no new version | `replanOnce` input hash |
| Many screens | One `/api/state` answer is built once and kept for a second, or until the planning service reports a change; pages listen to server-sent events instead of polling hard (a 15-second poll is the safety net) | `api/state.get.ts`, `composables/useLive.ts` |
| Many requests from one address | 600 API requests per minute per address (`API_RATE_PER_MINUTE`), body size declared and capped at 16 KB, 429 with `Retry-After` | `middleware/02.limits.ts` |
| The factory API slow or down | Every call has a deadline (8 s); reads retry once, a plan is never sent twice by accident; the poll marks the factory "not reachable" on every screen and keeps trying | `factory/client.ts`, `plugins/worker.ts` |
| The event stream drops | Reconnects every 2 s; the briefing poll catches anything missed | `plugins/worker.ts` |
| The AI model slow or down | The rules have already read the message and the plan is out; the model reads in the background with a deadline (20 s) and one retry; a second model (local) can be configured; a daily cost cap switches to rules only. A model that never answers does not delay the plan (test: re-plan in under 5 s with a model that hangs) | `facts/read.ts`, `ai/models.ts` |
| A plan that fails its checks | The baseline rule is sent instead | `services/planning.ts` `submit` |
| The plan deadline (auto clock) | The worker submits when a quarter of the day is left, whether or not anyone is watching | `plugins/worker.ts` |

**Scaling further:** one server instance holds the re-plan queue in memory, which is right for one factory. Several
factories or instances would move the queue and the state cache to the database (or Redis) and run the worker as its own
process; the API is already stateless apart from the session cookie.

## AI harness

| Part | How |
| --- | --- |
| Prompts | Versioned files in `prompts/` (`facts_v1.md`, `facts_v2.md` in use, `summary_v1.md`): what the prompt is for, then `## System` and `## User`. The file name is the version |
| Tracing | One row per model call in `ai_calls`: time, purpose, reference (message or plan), model, prompt version, tokens in and out, seconds, cost in USD, whether the answer passed the checks, who finally wrote the result (model, rules or code), the problems found, the input and the output. Shown by prompt version on the Administration page |
| Structured output | JSON mode; parsed with zod (`readingSchema`, `factSchema`); a fact that does not parse is dropped and recorded |
| Validation and guardrails | Codes exist; grounding in the message text; numbers stated; instruction flag can only add caution; disagreement with the rules goes to a person; the summary's numbers and codes must be in its data |
| Retries and deadlines | Two attempts within one overall deadline (`withRetry`); a rejected key is not retried |
| Fallbacks | Rules for reading; code for the explanation and summary; baseline plan for submission |
| Cost control | Daily cap in USD (`DAILY_COST_CAP_USD`) on the cloud model; answers are cached by prompt version and input (the same message is never paid for twice); unknown models are priced high so the cap errs on the safe side |
| Model choice | `LLM_MODEL` (cloud, OpenAI-compatible API) and `LOCAL_LLM_MODEL` (Ollama). The planner works with neither |
