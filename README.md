# Kenari planner

A production and material planning assistant for an electronics contract manufacturer (SMT boards, controllers, power
modules, meters) with six stations and ten products. Every day, and again whenever something changes, it reads the
factory's state and its inbox (WhatsApp, email and alerts, in English and Malay), turns the messages into checked facts
(breakdowns and repair estimates, engineering changes, supplier delays, quality holds, yield drops, rush and changed
orders), re-plans tomorrow's work at each station and what to buy, explains the plan and every change in plain words,
and asks a planner to approve the decisions that need a person before the plan is sent to the factory.

- Author: Mohamad Aniq Safwan

## Problem

A plan made on Monday is wrong by Tuesday. Rush orders arrive with penalties of RM 1,200 to 1,500 a day, a reflow oven
breaks down "for about 2 days", an engineering change swaps a WiFi module for one with a 15-day lead time, the overseas
supplier's shipments slip a week, a lot of microcontrollers fails inspection. The order book updates by itself, but repair
estimates, engineering changes, supplier delays and quality holds arrive only as messages, and purchase orders keep
showing the supplier's original promised day. The planner has to read all of it, work out its effect on 20 to 40 open
orders that each use some of the six stations, decide sequencing, overtime and purchases, and explain the result,
before the day ends.

## What it does

**Built and working:**
- **Reading messages:** rules read the usual wording at once (under 1 ms) and the AI model reads it again in the
  background; every fact is checked against the master data and the message text (codes exist, the station, product,
  material and supplier are named, the numbers are stated). Messages that try to give instructions are caught and their
  facts held for a planner. Hedged estimates ("about 2 days, will update") are padded and flagged for confirmation.
- **The factory as it really is:** real arrival days after supplier delays (a delay moves only orders still open and
  placed before the news), stock going on quality hold, capacity after breakdowns, the bill of materials by day after
  engineering changes, scrap after yield drops.
- **Production plan:** a copy of the factory's day rules (the twin) runs the coming days forward; four sequencing rules
  and an overtime search are compared on predicted cost; same-product runs are grouped to save setups; enough units are
  started to cover scrap; downstream stations are fed the same day.
- **Purchasing:** need by day from the plan plus expected new orders (60 days of history), the local supplier first,
  ordered just in time with each supplier's usual lateness as padding; expedites only when the twin shows they save more
  than they cost, sized order by order and bundled with the other parts the same orders wait for.
- **Explanation and approval:** what changed and its effect on named orders, risks and why each late order waits, every
  decision with its reason; an AI-worded summary checked against the numbers; expedites, large purchases, overtime and
  doubtful facts wait for a planner; unapproved ones are left out when the plan is sent.
- **Fast re-planning:** the worker follows the factory's event stream; a message reaches the planner's screen as a new
  plan in under a second; bursts of events are merged; with the factory's auto clock the plan is submitted by itself
  when a quarter of the day is left.
- **Every plan checked before it is sent:** shape, rules (115 % start limit, overtime limits, valid suppliers) and the
  factory's own dry run; the baseline rule is sent if a plan fails, so the factory never runs idle.
- **Planner screens** (below), roles checked on the server, audit trail, rate limits, AI trace by prompt version, daily
  AI cost cap, fallbacks when the model or the factory API is down.

**Designed only:** a multi-day solver for the bottleneck stations, capacity reserved for rush orders, a reply to the
sender when a message is vague, several factories ([improvement plan](docs/improvement-plan.md)).

## Planner screens

| | |
| --- | --- |
| ![Today's plan](docs/screens/overview.png) **Today's plan:** summary, cost, decisions waiting, what changed and its effect, risks | ![Job queue](docs/screens/orders.png) **Job queue:** orders by risk, progress per station, predicted finish and why late, tomorrow at each station |
| ![Materials](docs/screens/materials.png) **Materials:** need by day, stock and holds, promised and real arrival days, shortages, today's purchases | ![Stations](docs/screens/stations.png) **Stations:** running, reduced or down, back on which day, capacity ahead, load and overtime |
| ![What changed](docs/screens/changes.png) **What changed:** each message and what was read from it, before and after of any two plan versions | |

Why each element is there: [docs/screens.md](docs/screens.md).

## Architecture

![Architecture](docs/architecture.png)

Users, the daily flow, what is done by code, by AI and by a person and why, the planning method and the assumptions:
[docs/design.md](docs/design.md). Where each part lives: [docs/code-map.md](docs/code-map.md).

## How to run

1. **Prerequisites:** Node.js 24 or later; the factory API running (Python 3 with Flask: `pip install flask`, then
   `python app/server.py` in the factory API folder, http://127.0.0.1:8090); optionally an API key for the cloud model.
2. **Install:** `cd src`, then `npm ci`.
3. **Settings:** copy `.env.example` to `.env` and fill it in: `SIM_URL`, `HISTORY_DIR` (the folder with the 60-day
   history CSV files), a random `NUXT_APP_SECRET` (32+ characters), `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters)
   for the first administrator, and `LLM_API_KEY` for the cloud model (leave it empty to run on the rules alone).
4. **Users:** the administrator creates planner and viewer accounts on the Administration page, or
   `STAFF_PASSWORD=... npm run create-user -- you@example.com planner "Your Name"`.
5. **Start:** `npm run dev` (or `npm run build` then `npm start`) and open http://127.0.0.1:3200. The first plan appears
   within a second of the factory API answering.
6. **Checks:** `npm test` (30 tests; they start their own copy of the factory API), `npm run lint`, `npm run typecheck`;
   `npm run run-days -- practice1 --baseline` (a whole 25-day run against the baseline, add `--ai` for the model),
   `npm run eval-facts` (message reading), `npm run make-test-runs` (the two own test runs), `npm run capacity` (load
   test against a running server).

## Roles

| Role | Sees and does |
| --- | --- |
| Planner | All screens; approves or rejects decisions and facts; re-plans; submits the plan |
| Viewer (production, sales, purchasing) | All screens, read only |
| Administrator | Accounts and roles, AI trace, audit trail. **Cannot approve or submit** |

Checked on the server on every request: [docs/security.md](docs/security.md).

## Results

Whole 25-day runs on a private copy of the factory API, against the factory's example client (the baseline):

| Run | Planner | Baseline | Saved | On time (planner / baseline) |
| --- | --- | --- | --- | --- |
| Test run 1 | RM 33,725 | RM 60,669 | 44 % | 65.6 % / 32.8 % |
| Test run 2 | RM 34,586 | RM 63,310 | 45 % | 80.6 % / 61.3 % |
| Own run 1 (breakdowns, unusual wording, hostile messages) | RM 37,419 | RM 56,740 | 34 % | 55.6 % / 39.7 % |
| Own run 2 (rush orders, supplier delays, less stock) | RM 19,807 | RM 88,319 | 78 % | 77.1 % / 28.6 % |

Message reading by the rules: 100 % of fields on the factory's own messages, 82.2 % on 24 held-out messages before the
error analysis and 100 % on 8 fresh messages after it; 0 made-up facts; every hostile message caught. With
`gpt-6-luna` as second reader: 99.4 %, 97.8 % and 100 % on the same sets, 0 ordinary messages wrongly held, 2.4 s
per message in the background. Re-plan p95 under
0.7 s; 50 planners reading at once: p50 85 ms, 0 errors. Details, test sets and error analysis:
[docs/evaluation.md](docs/evaluation.md).

## Security, load and AI harness

Access control, secrets, prompt-injection defence and plan validation: [docs/security.md](docs/security.md). Queueing,
caching, timeouts, fallbacks and the AI harness (prompts, structured output, checks, retries, tracing, versioning):
[docs/load-and-harness.md](docs/load-and-harness.md).

## Cost

Measured with `gpt-6-luna`: USD 0.000225 per message read and USD 0.000388 per plan summary; USD 0.015 for a whole
25-day run, about USD 0.11 a month for one factory with a busy inbox. The planning itself is code and costs nothing per
run. Tokens, prices with their source and the calculation: [docs/cost.md](docs/cost.md).

## Assumptions, risks and limits

- **When not to trust the plan:** when a station's status or a message's fact is marked "to check" and nobody has
  confirmed it; when the side rail says the factory is not reachable (the screens show the last plan); when a large
  share of tomorrow's need is the forecast (light bars on the materials screen) rather than known orders.
- **Repair estimates** are padded by half a day when the sender hedges; a message saying a station is back replaces the
  estimate. An estimate nobody updates may still be wrong.
- **Expedites** are bought only when the predicted penalties saved exceed the premium by 10 %. A planner who values a
  customer more than its contract penalty should approve more than the system proposes.
- **The twin is greedy:** it compares four sequencing rules and one overtime level per station; it is not an optimum.
  It predicts one day exactly (tested against the factory's dry run); further days depend on orders not yet received.
- **Unknown future orders** are forecast from 60 days of history at the same product mix.
- The factory API has no sign-in of its own; it must stay on the factory network.
- More assumptions: [docs/design.md](docs/design.md#assumptions).

## Improvement plan

[docs/improvement-plan.md](docs/improvement-plan.md): planning in a worker thread, a multi-day solver for the
bottlenecks, capacity reserved for rush orders, supplier lateness per material, asking the sender when a message is
vague, what-if questions, several factories. Live demo steps: [docs/demo-script.md](docs/demo-script.md).

## License

MIT, see [LICENSE](LICENSE).
