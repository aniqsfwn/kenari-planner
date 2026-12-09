# Code map

| Area | Files | What |
| --- | --- | --- |
| Factory API | `src/server/factory/client.ts`, `types.ts`, `launch.ts` | HTTP client with deadlines and one retry for reads; the event stream; starting a private simulator for tests and evaluation |
| Reading messages | `src/server/facts/rules.ts` | The rule reader: stations by id or machine words, materials, products, suppliers, days ("Day 14", "24 Dec", "tomorrow"), durations, partial losses, instruction patterns |
| | `src/server/facts/read.ts` | Rules first, then the model; merging, disagreement, the model's flags only add caution; cache by prompt version |
| | `src/server/facts/check.ts`, `types.ts` | Fact shapes (zod) and the checks: codes, grounding in the text, stated numbers |
| | `src/server/facts/truth.ts` | Evaluation only: the fact each test event's message should give, and field scoring |
| Planning | `src/server/planning/state.ts` | The factory as the planner believes it: real arrival days, holds, capacity after padded breakdowns, BOM by day |
| | `src/server/planning/twin.ts` | The factory's day rules run forward (Python arithmetic); predictions, waits, material use |
| | `src/server/planning/schedule.ts` | Sequencing rules and the overtime search |
| | `src/server/planning/purchase.ts`, `forecast.ts` | MRP, history forecast and supplier lateness, expedite bundles |
| | `src/server/planning/planner.ts` | One re-plan: schedule without limits, purchases, final schedule |
| | `src/server/planning/explain.ts`, `compare.ts`, `validate.ts` | Views, flags, explanation; before and after; plan checks and the baseline fallback |
| Service | `src/server/services/planning.ts` | Runs, message intake, coalesced re-plans, plan versions, approvals, submission |
| | `src/server/plugins/worker.ts` | Event stream, briefing poll, deadline submission, autopilot |
| | `src/server/services/accounts.ts`, `src/server/db/*` | Accounts (argon2id, lockout), SQLite with numbered migrations, append-only audit |
| AI | `src/server/ai/models.ts`, `summary.ts`, `prompts/*.md` | Cloud and local models, retries, prices, trace, cache; the checked summary |
| API | `src/server/api/**` | `state`, `messages`, `plans`, `plans/compare`, `decisions`, `replan`, `submit`, `stream` (SSE), `report`, `ai-usage`, `auth/*`, `admin/*` |
| Screens | `src/app/pages/*.vue`, `src/app/layouts/default.vue`, `src/app/components/LineStrip.vue`, `src/app/assets/main.css`, `src/app/composables/useLive.ts` | Today's plan, job queue, materials, stations, what changed, administration; the side rail and the production line strip on every page; live state |
| Scripts | `src/scripts/*.ts` | `run-days`, `eval-facts`, `make-test-runs`, `capacity`, `create-user` |
| Tests | `tests/*.test.ts` | Reading, checks, real arrival days; twin against the factory's dry run; plan checks; the planning loop end to end |
