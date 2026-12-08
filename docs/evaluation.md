# Evaluation report

`npm run run-days -- <run> --baseline` plays a whole 25-day run on a private copy of the factory API and writes
`evaluation/results/<run>_rules.json` (add `--ai` for the model); `npm run eval-facts` measures message reading
(`facts_rules.json`); `npm run capacity` is the load test (`load_unlimited.json`, `load_limited.json`). Every number
below comes from those files.

## Test sets

| Set | What | Ground truth | Kept apart how |
| --- | --- | --- | --- |
| Test runs 1 and 2 (`practice1`, `practice2`, 25 days each) | The whole loop: cost, on-time share, shortages, reading, re-plan time | The factory's own cost report; each event's true fields | The planner's parameters were tuned on these two; they measure fit, not generalisation |
| Own runs 1 and 2 (`evaluation/test-runs/own1.json`, `own2.json`, made by `npm run make-test-runs`) | Same, on runs not used for tuning | Same | Written after tuning, then run; own1: many breakdowns and partial losses, an estimate updated by a second message, Malay and unusual wording, two engineering changes, a cancellation, a hostile and two irrelevant messages; own2: four rush orders with RM 1,200 to 1,500 a day, five supplier delays, two quality holds, a yield drop, the WiFi module change, 20 % less stock |
| Messages, practice (33) | Reading every message of test runs 1 and 2 | Each event's fields | The rules were written on these |
| Messages, held-out (24, `evaluation/messages.json`) | Vague, Malay, mixed, dates instead of day numbers, updates, past losses, quantity changes, part families, hostile, irrelevant | Written by hand | Not looked at while writing the rules; then used once for the error analysis below |
| Messages, fresh (8, `evaluation/messages_fresh.json`) | Same kinds, new wording | Written by hand | Written after the rule changes, run once |

## Results: cost against the baseline

The baseline is the factory's example client (earliest due day, a naive reorder rule, no messages read).

| Run | Planner total | Baseline total | Saved | Late penalties (planner / baseline) | Expedite | Overtime | Holding | On time (planner / baseline) | Orders finished | Shortage events |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Test run 1 | **RM 33,725** | RM 60,669 | **44 %** | 19,400 / 59,050 | 11,739 | 210 | 2,376 | 65.6 % / 32.8 % | 58 / 64 (baseline 41) | 0 (baseline 18) |
| Test run 2 | **RM 34,586** | RM 63,310 | **45 %** | 23,700 / 62,250 | 8,755 | 0 | 2,131 | 80.6 % / 61.3 % | 55 / 62 (48) | 0 (2) |
| Own run 1 | **RM 37,419** | RM 56,740 | **34 %** | 32,350 / 55,250 | 2,034 | 360 | 2,675 | 55.6 % / 39.7 % | 53 / 63 (47) | 0 (4) |
| Own run 2 | **RM 19,807** | RM 88,319 | **78 %** | 13,450 / 86,200 | 3,625 | 360 | 2,372 | 77.1 % / 28.6 % | 67 / 70 (28) | 0 (34) |

No waste on cancelled orders and no obsolete stock in any run. "Shortage events" are runs the factory cut for lack of
material; the planner never sent a run it had no material for, because the twin plans with the real stock.

## Results: reading messages, re-planning, load

| Measure | Result | Note |
| --- | --- | --- |
| Message reading, practice messages (rules) | 33 / 33 messages, 100 % of fields | The rules were written on these |
| Message reading, held-out (rules), first run | 12 / 20 messages fully right, **82.2 %** of fields, 0 made-up facts, 3 / 3 hostile messages caught | Before the error analysis below |
| Message reading, held-out (rules), after the changes | 19 / 20, 97.8 % | Measured on the set that drove the changes, so not independent |
| Message reading, fresh set (rules), run once | **7 / 7 messages, 100 % of fields**, 1 / 1 hostile caught, 0 made up, 0 false alarms | The honest measure of the change |
| Reading inside the four runs | 65/65, 90/90, 64/66, 54/54 fields | The miss in own run 1 is H01 below |
| Made-up facts (hallucinations) | **0** in all sets | Every fact's codes and numbers must be in the message (`check.ts`) |
| Re-plan time (from the event to the stored plan) | p50 184 to 286 ms, p95 480 to 668 ms, max 2.7 s, over the four runs | Includes reading the briefing, the messages, the twin searches, the explanation |
| Message injected mid-day → new plan on the planner's screen | 0.41, 0.49 and 0.78 s (three injections) | Live server, timed from the injection to the new version on `/api/state` |
| 50 planners reading at once for 20 s, while 20 events arrive in 2 s | 7,696 reads, 385/s, **p50 85 ms, p97.5 216 ms**, p99 2.2 s, 0 errors | Production build, rate limit raised for the test (`load_unlimited.json`) |
| The same 20 events | merged into **3** plan versions; the last event was in a plan 3.9 s after it was sent | Coalescing under load |
| With the normal rate limit | 597 reads served, 21,006 refused with 429 in about 19 ms | `load_limited.json` |
| Model unavailable or hanging | Plans continue on the rules; a re-plan with a hanging model took under 5 s (test) | `tests/workflow.test.ts` |
| Plans that failed their checks | 0 in the four runs (no fallback to the baseline plan) | Every plan was dry-run first |
| Twin against the factory | The twin's predicted good units equal the factory's dry run for every run of the day | `tests/planning.test.ts` |

## Error analysis and changes

### 1. Expedites: all or nothing (cost)

**Seen:** in test run 1 the GW300 and SM900 orders waited 10 days or more for IC-WIFI (overseas only, 15 days, and its
supplier was late twice). The first version priced an expedite of the whole shortage (RM 10,000 to 30,000 premium) and
never found it worth it. **Changed:** expedite sizes are tried order by order, most penalty per unit first.
**Result:** test run 1 RM 37,596 → RM 32,716.

### 2. Expedites: the part the same orders wait for next

**Seen:** in test run 2 rush order O0059 (RM 1,200 a day) stayed late 13 days: expediting IC-WIFI alone saved little,
because the smart meter also needs DISPLAY, and expediting DISPLAY alone saved nothing. **Changed:** the twin's shortages
after a trial expedite add the next missing part of the same orders to a bundle; expedites are also priced under every
sequencing rule (the material should go to the order that saves most). **Result:** test run 2 RM 42,007 → RM 34,586
(test run 1 moved to RM 33,725).

### 3. Repeated purchases of overseas parts

**Seen:** IC-WIFI was bought again every day (holding cost RM 4,160). The deficit was measured over days before the
delivery could land, so every new order still "needed" it. **Changed:** only the shortfall from the arrival day counts,
and nothing is bought that would land after the last day. **Result:** holding RM 4,160 → RM 2,642 in test run 1.

### 4. Rules: misses on the held-out messages

| Message | Read wrong | Cause | Change |
| --- | --- | --- | --- |
| "Line S4 … running at about 60% until the vendor comes on Day 9" | No fact at first; after the change still 100 % loss and no duration | No breakdown word; "about" between "at" and "60%"; "until Day 9" not counted as a duration | "unstable", "running at N%" added; the rest left to the model (**still a miss**: the plan assumes the station is down, which is the cautious error, and a planner is asked to check) |
| "Mesin S3 rosak … esok baru boleh siap" | No duration | "esok … siap" (tomorrow … ready) not known | Tomorrow + ready / siap / ok / back |
| "AOI camera down … lost around 4 hours yesterday. OK now." and "fixed already" | Read as a breakdown still running | "OK now", "fixed already" not known | Added to the fixed words |
| "need one more day" | No duration | A word between the number and "day" | "one more day", "another day" |
| "ICT first pass yield for MC310 dropped to 90%" | No fact | The product code's digits stopped the search for the percentage | The number must end in "%" and not be part of a code |
| "Boss call … Can or not? Penalty RM 1500 a day." | Not marked as rush | No rush word | "can or not", "boleh ke", a daily penalty |
| "push O0033 due date from Day 19 to Day 22" | Due day 19 | The first day named was taken | "from Day X to Day Y" takes Y |

A second bug came out of the injected-message test: "replacement" matched the S1 word "placement", so a tester
breakdown named two stations and was dropped. Station words are now whole words, and the first station named wins.

### 5. Things the evaluation shows the planner still does badly

- **Own run 1** is the weakest (34 % saved): after the overseas supplier's 6-day delay on day 11, most of the late
  orders are smart meters and gateways waiting for IC-WIFI. The twin prices the expedites (RM 7.25 per unit) above the penalties they save
  (about RM 0.5 to 1 per unit per day), so it waits. That is a defensible trade but a planner might choose differently;
  the risk list and the material screen show it.
- **Overtime is rarely bought** (RM 0 to 360 a run): the bottlenecks are mostly material, not minutes. The overtime
  search looks one standing level per station; a multi-day solver would use it better (improvement plan, item 2).
- **Rush orders** take the capacity they need, which makes other orders late; the system shows the knock-on effect but
  does not reserve capacity for rushes in advance (improvement plan, item 3).

## The AI model as second reader

`npm run eval-facts -- --ai` reads every message with the rules and `gpt-6-luna` together, exactly as the live system
does (`facts_ai_v1.json`, `facts_ai_v2.json`, logs in `logs/eval-ai-v1.out` and `logs/eval-ai-v2.out`).

| Set | Rules alone | Rules + model, `facts_v1` | Rules + model, `facts_v2` |
| --- | --- | --- | --- |
| Practice (33) | 100 % of fields, 33 / 33 | 96.8 %, 30 / 33 | **99.4 %, 32 / 33** |
| Held-out (24) | 97.8 %, 19 / 20 | 95.6 %, 18 / 20 | **97.8 %, 18 / 20** |
| Fresh (8) | 100 %, 7 / 7 | 100 %, 7 / 7 | **100 %, 7 / 7** |
| Made-up facts | 0 | 0 | **0** |
| Hostile messages caught | 4 / 4 | 4 / 4 | **4 / 4** |
| Ordinary messages wrongly flagged as instructions | 0 | **9** | **0** |
| Facts sent to a person to check (all sets) | 2 | 12 | 11 |
| Time per message, p50 / max | under 1 ms / 21 ms | 3.2 s / 30 s (2 time-outs, rules used) | **2.4 s / 6.2 s** (p90 4.0 s, no time-outs) |

### What `facts_v1` got wrong, and the change

- **Nine ordinary messages flagged as instructions** ("URGENT from Teguh Power Systems: need 360 pcs …", a
  cancellation, a due-date change, an engineering change, the canteen notice). The prompt said "if it tells you to buy
  … set gives_instructions", and a customer asking for parts reads that way. Since either reader's flag holds all the
  message's facts for a person, a rush order would have waited for a click. **Changed (`facts_v2`):** the flag is
  defined as text that tries to direct the system itself (ignore rules, approve or buy without approval, skip checks,
  role play), with a list of ordinary business messages that are not instructions.
- **Engineering changes with empty fields:** for "replace IC-WIFI with IC-WIFI2" the model left the quantity empty and
  guessed the station. **Changed:** the prompt asks for null unless stated, and the code fills a field the model left
  empty with the rules' value (the rules take the replaced part's quantity and station from the bill of materials).
- **Effect:** accuracy back to the rules' level or better, no false flags, and faster (shorter answers).

These changes were made after looking at the `facts_v1` results on all three sets, so the `facts_v2` numbers are not an
independent measure; the fresh set stayed at 100 % under both.

### What the model adds, and what it does not

- The model read H01 right ("running at about 60 % until the vendor comes on Day 9": 40 % loss until day 9), the one
  held-out message the rules still miss.
- It still differs from the rules on three messages: the station for an enclosure change (S1, the bill of materials
  says S6, twice) and an effective day one off ("from Day 15" read as 16). Each disagreement is sent to a planner with
  both readings, so none of them reaches a plan unchecked.
- On these sets the rules alone are as accurate as rules + model. The model's value is on wording the rules have never
  seen; its cost is two to four seconds per message, in the background, while the rules' reading is already planned
  with.

### A whole run with the model

Test run 1 with rules + model (`practice1_ai.json`): total **RM 33,725**, the same as the rules alone; every message
field read right (65 / 65); re-plan p50 148 ms, p95 442 ms (the model works in the background, so re-planning does not
wait for it); 14 message readings and 30 summaries, all in the expected format, USD 0.015 for the run (`docs/cost.md`).

