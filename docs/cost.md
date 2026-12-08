# Cost estimate per run

The planner itself (twin, schedule, purchasing, explanation) is code and costs nothing per run. The AI model is used for
two things only: reading each inbox message (`facts_v2`) and wording the summary of each plan version (`summary_v1`).

## Tokens per call (measured)

Measured on a full 25-day run with the cloud model (`npm run run-days -- practice1 --ai`, `evaluation/results/practice1_ai.json`;
the same figures are in the AI trace on the Administration page):

| Call | Calls in the run | Input tokens (average) | Output tokens (average) | Time (average) | When |
| --- | --- | --- | --- | --- | --- |
| `facts_v2`: read one message | 14 | 1,450 | 160 | 2.7 s | Once per new message (answers are cached: the same message is never paid twice) |
| `summary_v1`: word one plan summary | 30 | 873 | 600 | 5.4 s | Once per plan version with a model configured; identical inputs are cached |

All 44 answers were in the expected format. Most of the `facts_v2` input is fixed (stations, products, the 35 material
codes, the calendar), which is why one message costs about 1,450 tokens whatever its length. The summary's answers are
longer than first estimated (600 tokens, not 140), so the summary is now most of the cost.

## Price

`gpt-6-luna`, standard tier: USD 0.10 per 1M input tokens and USD 0.50 per 1M output tokens (OpenAI pricing page,
https://developers.openai.com/api/docs/pricing, as read on 2026-12-07; check it again before budgeting). Prices are kept
in `server/ai/models.ts`; an unknown model is priced at USD 2.00 / 8.00 on purpose so the daily cap errs on the safe side.

| Call | USD per call |
| --- | --- |
| Read a message | 1,450 × 0.10/1M + 160 × 0.50/1M = **0.000225** |
| Word a summary | 873 × 0.10/1M + 600 × 0.50/1M = **0.000388** |

## Per day, per 25-day run, per month

| Volume | Messages per day | Plan versions per day | USD per day | Per 25-day run | Per month (22 working days) |
| --- | --- | --- | --- | --- | --- |
| As measured in test run 1 (14 messages, 30 summaries in 25 days) | 0.6 | 1.2 | 0.0006 | **USD 0.015** (measured) | USD 0.013 |
| Production, one factory (busier inbox, two planners deciding during the day) | 5 | 10 | 0.0050 | USD 0.13 | **USD 0.11 (about RM 0.50)** |
| Ten times busier | 50 | 60 | 0.035 | USD 0.86 | USD 0.76 |

The daily cap (`DAILY_COST_CAP_USD`, 2.00 by default) is far above any of these; it exists to stop a loop, not to ration
normal use. When it is reached the rules read the messages and the code writes the summary.

The model did not change the plan's cost in that run (RM 33,725 with and without it): on these messages the rules'
reading is already complete, and the model's value is on wording the rules have not seen (`docs/evaluation.md`).

## Ways to make it cheaper

- Send only the materials and calendar days a message could mean (about 40 % fewer input tokens per message).
- Word the summary only for the version a planner is looking at, not for every version (the summary is about two
  thirds of the measured cost).
- A local model (Ollama) as the reader costs nothing per call; on this laptop's CPU it took about 150 s per message with
  a 4B model, too slow for the live loop, fine as an overnight second reader.
