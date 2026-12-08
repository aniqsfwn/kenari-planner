# Improvement plan

In order of value for the planners, with what each would take.

1. **Re-plan off the request thread.** A re-plan is 0.2 to 1 s of CPU; under 50 readers at once it makes the slowest 1 %
   of screen reads wait up to 2 s. Running `makePlan` in a worker thread keeps reads under 0.3 s. About a day.
2. **Plan several days at once with a solver.** The twin with four rules and an overtime search is fast and explainable,
   but greedy. A small mixed-integer model for the next 3 days (runs, overtime, expedites), with the twin checking the
   rest of the horizon, would find better trade-offs on the bottleneck stations (S2, S5). About a week, plus tuning.
3. **Reserve capacity for rush orders.** Rush orders arrive about once a week with penalties 5 to 7 times the usual.
   Keeping a little of S2 and S5 free in the last days of the horizon (from the history's rush rate) would cut their
   lateness. Measurable on the test runs. Two to three days.
4. **Learn supplier lateness per material and season.** Today it is the 80th percentile per supplier; the history has
   it per material. A delay message could also update the estimate for open orders not named in it. Two days.
5. **Ask the sender when a message is vague.** A one-tap reply to the sender ("How many days for S2?") from the fact
   card, with the answer read like any message. Needs the messaging channel's API. About a week.
6. **Explain a counterfactual on request.** "What if we expedite IC-WIFI?" or "What if S5 runs overtime all week?": the
   twin already prices such changes; a form on the overview would show the answer. Two to three days.
7. **Several factories.** Move the re-plan queue and the state cache to the database or Redis, run the worker as its own
   process, and add a factory id to every table. One to two weeks.
