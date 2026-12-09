# Planner screens

Five pages, one shared live state. Every page updates by itself when anything changes (a new plan version, a message,
a decision, a submission): the server pushes an event, the page re-reads the state.

Every page has the same frame:

- **The production line across the top.** S1 to S6 in routing order, as one strip: each station's state today (running,
  reduced, down, and the day it is back), and a bar for the load this plan puts on it. A breakdown message turns its
  segment amber or red on every screen within a second, before the planner has opened anything. A segment opens that
  station's card.
- **The rail on the left.** The pages, the number of decisions waiting, and the system's own state: factory connected,
  the day and clock, whether today's plan is sent, live updates, and what the AI has cost today. A planner never trusts a
  stale screen without knowing it.

Colour is kept for state: green running or done, amber reduced or waiting for a person, red down, late or short. Actions
are steel blue. Headings, station codes and figures are set in a condensed industrial face (Barlow Condensed) so six
stations and six figures fit on one line.

![Today's plan](screens/overview.png)

## 1. Today's plan: what to do now

| Element | Why a planner needs it |
| --- | --- |
| Summary at the top (AI-worded, checked; code fallback) | The one thing to read first after a change: what changed, what the plan does about it, what waits for them |
| Cost so far, predicted late penalties, orders late and at risk, overtime and expedite spend | Whether today is going well or badly, in the same money the factory is measured on |
| **Needs a planner's decision** with Approve / Reject (Confirm / Reject for facts) | The only decisions that need a person, each with its reason and amount; nothing else asks for attention. The note says what happens if they are not decided by submission time |
| What changed and its effect | Every message, new, rush, changed or cancelled order since the last plan of the previous day, each with its effect on the plan ("S2 down day 6 to 8; O0006 5 days late (+2)") |
| Risks | Late orders and why they wait (a station, a part, the station before), orders with no slack, parts still short after today's buys |
| Decisions in this plan | The sequencing rule chosen and why, overtime, each purchase and expedite with its reason |
| Re-plan now, Submit plan, Before and after | Act; and see the previous version against this one after any change |

## 2. Job queue: orders and their progress

| Element | Why |
| --- | --- |
| Open orders sorted by risk, then due day, then penalty; filter "late or at risk" | The orders that cost money come first |
| Progress bar per station the product uses (good units done / quantity) | How far each order is, and where it is stuck; products use different stations |
| Predicted finish day, risk badge and the reason ("waits 3 days for S2, capacity lost to a breakdown") | Why it is late, in words that point to the fix (a repair, a part, overtime) |
| Planned today per order, and the running order at each station with minutes and setups | What the plan actually runs tomorrow at each station, and in what order (changeovers visible) |

## 3. Materials: needs, stock, arrivals and purchases

| Element | Why |
| --- | --- |
| Status (short / covered by today's buy / ok), filter "needs attention" | 35 materials; only the few that need attention are shown first |
| Stock, and stock going on quality hold (with its day) | Stock in the briefing still includes a lot that will be quarantined tomorrow |
| Need for the next 10 days: known orders (dark) and expected new orders (light) | What the material is for and when; the forecast part shows how much is a guess |
| On order: promised day → expected day, delayed or overdue | Purchase orders keep the supplier's original promise; the real day after the delays in the messages is shown next to it |
| First short day, before and after today's purchases; "order by day N" | Whether today's purchases solve it, or when a purchase must be placed at the latest |
| Bought today, expedite premium, and "Why": the reason and the orders that use it | The decision and what it protects |

## 4. Stations: machine status

| Element | Why |
| --- | --- |
| Running / reduced / down, and "expected back on day N" | The first question after a breakdown |
| Capacity today, minutes lost, planned load and overtime as a bar (the line is normal capacity) | Whether the station is the bottleneck today and how much overtime is used |
| Capacity for the next 6 days (lost days highlighted) | The plan behind the repair estimate, including the half day added when the message is not sure |
| The message the estimate comes from | So the planner can judge the source ("Technician thinks about 2 days … will update") |
| Running order today | The sequence and setups at that station |

## 5. What changed: messages, facts, before and after

| Element | Why |
| --- | --- |
| Every message with what was read from it: kind, fields, read by the rules or the AI model, status (active, to check, held, confirmed, rejected) and the checks' notes | Trust: the planner sees exactly what the system understood, and why a fact waits for them |
| Before and after: any two plan versions side by side: predicted penalties, overtime, expedite, late orders; orders that finish on another day; runs, overtime and purchases that changed | The effect of a re-plan, change by change |
| Plan versions with trigger, time to re-plan and status | Which event caused which plan, how fast, and which one was submitted |

## Administration (administrator)

Accounts and roles; the AI trace by prompt version (calls, passed checks, tokens, cost, time) with the last 30 calls and
their problems; the audit trail of sign-ins, decisions and submissions.
