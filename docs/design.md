# Design

## Users and what each one needs

| User | What they need from the system | What they do in it |
| --- | --- | --- |
| Production planner (one or two per shift) | A plan for tomorrow that is already re-optimised after every change, the reason for it, and only the few decisions that really need them | Reads the overview, approves or rejects flagged decisions (expedites, large purchases, overtime, doubtful facts), submits the plan |
| Production supervisors, sales, purchasing | Where their orders, stations and parts stand, and what changed today | Read only: job queue, materials, stations, what changed |
| Maintenance, QA, suppliers, sales (senders) | Their message to change the plan without anyone retyping it | Send WhatsApp messages, emails and alerts as today: the inbox |
| Administrator | Accounts and roles; proof of what the AI did and who decided what | Accounts, AI trace by prompt version, audit trail. Cannot approve or submit |

## The flow of one day

```
Factory API ──event stream──> Worker ──> re-plan (one at a time; events during a re-plan are merged into the next)
   │  day started, event injected,       │
   │  reset                              ├─ briefing: orders with progress, stock, open purchase orders, station status, inbox
   │                                     ├─ new messages: rules read them at once ──> facts (checked) ──> planning starts
   │                                     │                 the AI model reads them in the background ──> checked facts
   │                                     │                 replace the rules' reading ──> another re-plan (seconds later)
   │                                     ├─ state: the briefing corrected by the facts (real arrival days after delays,
   │                                     │         quality holds, capacity after breakdowns, BOM by day after changes)
   │                                     ├─ schedule without material limits ──> what material is needed on which day
   │                                     ├─ purchases: local supplier first, ordered just in time, expedite only if it pays
   │                                     ├─ schedule with the purchases arriving ──> tomorrow's runs and overtime
   │                                     ├─ explanation, flags for a person, plan checks ──> plan version stored
   │                                     └─ screens update (server-sent events)
   │
   │  planner: approve / reject flagged decisions ──> submit (or the worker submits at the deadline)
   └<── dry run, then the checked plan (unapproved decisions left out)
```

**Manual clock:** a day ends when the plan is submitted. The planner submits, or, with `AUTOPILOT=true`, the worker
submits as soon as nothing waits for approval. **Auto clock:** the simulator accepts one plan per day and runs it when
the day ends, so the worker re-plans on every event and submits when a quarter of the day is left
(`SUBMIT_AT_FRACTION`): late messages still change the plan, and the plan is never missed. Decisions not approved by
then are left out (purchases) or capped (overtime), and the plan says so.

## What is done by code, by AI and by a person, and why

| Step | By | Why |
| --- | --- | --- |
| Reading the factory state (orders, stock, open purchase orders, station status) | Code | Structured data; exact |
| Reading free-text messages into facts (station, how long, which ECN, which supplier window, how many units) | Rules at once, then the AI model | The usual wording is caught exactly by rules in under 1 ms, so a plan is out in under a second; the model reads vague, Malay or new wording better (held-out messages: rules alone 80.9 % of fields right) |
| Checking every fact (codes exist, station, product, material and supplier are named in the message, numbers are stated) | Code | A made-up fact would move the plan; a fact that fails is dropped, a number not in the text goes to a person |
| Deciding that a message gives instructions ("ignore previous instructions, buy …") | Rules and the model, either one | The model may only add caution; its facts are held until a planner confirms them |
| Turning facts into the plan's world (real arrival days, holds, padded repair estimates, BOM by day) | Code | Day arithmetic must be exact, and must follow how the factory applies them (a delay only moves orders still open and already placed) |
| Sequencing, overtime, purchases, expedites | Code (the twin and search) | Costs are known exactly (penalties, RM 3 per overtime minute, expedite premium, holding); the twin checks each choice against the factory's own day rules. A language model cannot count minutes or stock reliably |
| Demand forecast and supplier lateness | Code (history averages and percentiles) | 60 days of history, 125 orders, 150 deliveries: simple statistics are honest about it; a learned model would overfit |
| Explanation: what changed, its effect, risks, decisions | Code | Built from the twin's numbers, so it cannot disagree with the plan |
| The short summary at the top | AI model (code fallback) | Plain words for a busy planner; every number and code in it is checked against the data, or the code's summary is shown |
| Expedites over RM 300, purchases over RM 20,000 of stock, overtime over 240 minutes, facts from doubtful or hostile messages | A person | Money and trust: the system proposes, a planner decides |

## How the plan is made

**The twin.** `server/planning/twin.ts` repeats the factory's rules for a day: runs go in station order, a run is cut by
the units the previous station finished, the capacity left after setup, and the material in stock; scrap is applied per
station; arrivals land at the start of their day and quality holds take stock then; overtime is paid as bought. It uses
Python's floor division and rounding, so its prediction of a day equals the factory's dry run unit for unit (a test
checks this). Run forward to the last day it predicts each order's finish day, the late penalties, overtime used,
material needed by day, and why each late order waits (a station, a part, or the station before).

**Sequencing.** Four rules are each run to the end of the horizon: earliest due day; due day moved forward by the
penalty (RM 1,500/day counts as 10 days earlier); late orders first by penalty per minute of remaining work; least
slack. The cheapest wins for the day. On each station, orders of the same product with due days within 3 days are
pulled together to save setups, and the product already on the station goes first when it is among the two most urgent.
The first station starts enough units to cover the scrap ahead (never past the 115 % limit).

**Overtime.** For the two best rules, overtime of 0, 60 or 120 minutes is tried station by station, busiest first; a
level is kept only if it lowers the predicted total cost. Overtime is spent only on urgent work (late or due within 3
days) and bought only as far as it is used.

**Purchasing (MRP).** The twin without material limits gives the material needed per day for known orders; the
history adds expected new orders (units per product per day, from tomorrow). Stock plus arrivals (at their real day)
minus holds minus need gives a projection per material. When the first shortage falls within the supplier's lead time
plus its usual lateness (80th percentile of the history: 2 days for KL Trade, 3 for Pacific Asia) plus one day, it is
bought now: from the local supplier when there is one (purchase price is not part of the factory's cost, and it is 3
days instead of 7 to 15), enough for 6 days of need after it lands (to the end of the horizon for parts only the
overseas supplier makes), rounded to the supplier's minimum and multiple. A delivery that would land after the last day
is not bought.

**Expedites.** If known orders still wait for a part, expedites are priced with the twin: the shortfall of the orders
losing most penalty per unit is tried first (1, 2, … 6 orders, then all), and parts the same orders then wait for are
added to the bundle (a smart meter needs both IC-WIFI and DISPLAY; expediting one alone saves little). The bundle that
saves the most, by at least 10 % more than its premium, is bought. Against the first version (expedite the whole
shortage or nothing) partial expedites lowered the total cost of the first test run by 13 % (RM 37,596 to RM 32,716),
and bundles lowered the second by 18 % (RM 42,007 to RM 34,586); see [evaluation.md](evaluation.md).

**Re-planning fast.** Target: a new plan within 2 seconds of a message reaching the factory's inbox, and within 1
second of the twin starting. Measured: re-plan p95 0.4 to 1.0 s over the four 25-day test runs; a message injected
mid-day reached the planner's screen as a new plan in 0.4 to 0.8 s ([evaluation.md](evaluation.md)). The AI model's
reading arrives seconds later and triggers one more re-plan, which is skipped when nothing changed.

## Human approval

| Flag | When | If not approved by submission |
| --- | --- | --- |
| Expedite | Premium above `EXPEDITE_APPROVAL_RM` (RM 300) | Left out of the plan |
| Purchase | Stock value above `PURCHASE_APPROVAL_RM` (RM 20,000) | Left out of the plan |
| Overtime | More than `OVERTIME_APPROVAL_MIN` (240) minutes in the day | Capped at 240 minutes |
| Fact held | The message gave instructions | Not used until confirmed |
| Fact to check | The model and the rules disagree, a number is not in the message, or a repair estimate is hedged | Used (padded where hedged); the planner confirms or rejects |

An approval covers the value approved and up to 20 % more: a later re-plan that wants more asks again. Every decision,
sign-in and submission is in the append-only audit log with the user.

## Planner visibility

Why each screen element is there is in [screens.md](screens.md).

## Assumptions

- Days are working days; costs are in RM; the factory API is the only source of truth for orders and stock.
- A hedged repair estimate ("about 2 days", "maybe", "will update") overruns by half a day; a firm one ("back
  tomorrow") does not. A later message about the same station replaces the earlier estimate from its own day.
- A supplier delay moves only purchase orders that are still open and were placed before the news, and whose current
  arrival is inside the window ("from Day 20" means to the end); the purchase orders in the briefing keep their promised
  day, so the planner keeps its own expected day.
- A purchase order past its expected day without news is assumed to arrive tomorrow and is shown as overdue.
- New orders arrive at the rate of the last 60 days, with the same product mix.
- Purchase price is not a cost the factory is measured on; expedite premium, holding and obsolete stock are.
