# Cost estimate per run

The planner itself (twin, schedule, purchasing, explanation) is code and costs nothing per run. The AI model is used for
two things only: reading each inbox message (`facts_v1`) and wording the summary of each plan version (`summary_v1`).

## Tokens per call

Measured on the real prompts filled with a real message and a real plan (`logs/tokens.out`, counted by the local model's
tokenizer; the cloud model's tokenizer differs by about 10 to 15 %):

| Call | Input tokens | Output tokens | When |
| --- | --- | --- | --- |
| `facts_v1`: read one message | 1,500 | 90 | Once per new message (answers are cached: the same message is never paid twice) |
| `summary_v1`: word one plan summary | 1,450 | 140 | Once per plan version with a model configured; identical inputs are cached |

Most of the `facts_v1` input is fixed (stations, products, the 35 material codes, the calendar), which is why one
message costs about 1,500 tokens whatever its length.

## Price

`gpt-6-luna`, standard tier: USD 0.10 per 1M input tokens and USD 0.50 per 1M output tokens (OpenAI pricing page,
https://developers.openai.com/api/docs/pricing, as read on 2026-12-07; check it again before budgeting). Prices are kept
in `server/ai/models.ts`; an unknown model is priced at USD 2.00 / 8.00 on purpose so the daily cap errs on the safe side.

| Call | USD per call |
| --- | --- |
| Read a message | 1,500 × 0.10/1M + 90 × 0.50/1M = **0.000195** |
| Word a summary | 1,450 × 0.10/1M + 140 × 0.50/1M = **0.000215** |

## Per day, per 25-day run, per month

| Volume | Messages per day | Plan versions per day | USD per day | Per 25-day run | Per month (22 working days) |
| --- | --- | --- | --- | --- | --- |
| As in the test runs (15 to 18 messages in 25 days; about 3 versions a day with the model re-reading) | 0.7 | 3 | 0.0008 | **USD 0.02** | USD 0.02 |
| Production, one factory (busier inbox, two planners deciding during the day) | 5 | 10 | 0.0031 | USD 0.08 | **USD 0.07 (about RM 0.30)** |
| Ten times busier | 50 | 60 | 0.023 | USD 0.57 | USD 0.50 |

The daily cap (`DAILY_COST_CAP_USD`, 2.00 by default) is far above any of these; it exists to stop a loop, not to ration
normal use. When it is reached the rules read the messages and the code writes the summary.

**How to confirm with measured numbers:** with `LLM_API_KEY` set, `npm run eval-facts -- --ai` and
`npm run run-days -- practice1 --ai` record every call's real tokens and cost in their result files and in the AI
trace (Administration page), by prompt version.

## Ways to make it cheaper

- Send only the materials and calendar days a message could mean (about 40 % fewer input tokens per message).
- Word the summary only for the version a planner is looking at, not for every version.
- A local model (Ollama) as the reader costs nothing per call; on this laptop's CPU it took about 150 s per message with
  a 4B model, too slow for the live loop, fine as an overnight second reader.
