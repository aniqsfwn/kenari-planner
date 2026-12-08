import { setPricingRules } from './purchase.ts'
import type { PlanningState } from './state.ts'
import { runTwin, totalCost, type Rule, type TwinOptions, type TwinResult } from './twin.ts'

// Production sequencing and overtime: several sequencing rules are each run forward with the twin, and the cheapest
// one (late penalties + overtime + holding) wins. Overtime is then raised station by station while it pays for itself.

export const RULES: Rule[] = [
  { name: 'edd', label: 'earliest due day first', key: o => o.due - o.penalty / 100_000 },
  // A heavy penalty moves an order forward: RM 1,500 a day counts as 10 days earlier than its due day.
  { name: 'penalty_due', label: 'due day weighted by the late penalty', key: o => o.due - o.penalty / 150 },
  // Orders already late cost their penalty every day: the most penalty per remaining minute of work goes first.
  { name: 'late_first', label: 'late orders first, most penalty per minute of work', key: (o, day, ctx) =>
    day >= o.due ? -1_000_000 - (o.penalty / Math.max(1, ctx.remainingMinutes(o))) * 1000 : o.due - o.penalty / 100_000 },
  { name: 'least_slack', label: 'least slack (due day minus the work left)', key: (o, day, ctx) =>
    o.due - day - ctx.remainingMinutes(o) / 480 - o.penalty / 300 },
]

setPricingRules(RULES)

export const OT_LEVELS = [0, 60, 120]

export interface ScheduleChoice {
  rule: Rule
  /** Standing overtime per station: the most the station may use on any day when urgent work waits. */
  overtime: Record<string, number>
  result: TwinResult
  cost: number
  tried: { rule: string, cost: number }[]
}

function evaluate(state: PlanningState, base: Omit<TwinOptions, 'rule' | 'overtime'>, rule: Rule, ot: Record<string, number>) {
  const result = runTwin(state, { ...base, rule, overtime: s => ot[s] ?? 0 })
  return { result, cost: totalCost(result) }
}

export function chooseSchedule(state: PlanningState, base: Omit<TwinOptions, 'rule' | 'overtime'> = {}, rules = RULES): ScheduleChoice {
  const none = Object.fromEntries(state.stations.map(s => [s, 0]))
  const tried = rules.map(rule => ({ rule, ...evaluate(state, base, rule, none) }))
  tried.sort((a, b) => a.cost - b.cost)
  let best: ScheduleChoice = { rule: tried[0]!.rule, overtime: none, result: tried[0]!.result, cost: tried[0]!.cost,
    tried: tried.map(t => ({ rule: t.rule.name, cost: Math.round(t.cost) })) }
  // Overtime search on the two best rules: one station at a time, the busiest first, keep a level only if it lowers cost.
  for (const candidate of tried.slice(0, 2)) {
    let ot = { ...none }
    let current = { result: candidate.result, cost: candidate.cost }
    for (let pass = 0; pass < 2; pass++) {
      let improved = false
      const busiest = [...state.stations].sort((a, b) => load(current.result, b) - load(current.result, a))
      for (const s of busiest) {
        for (const level of OT_LEVELS) {
          if (level === ot[s]) continue
          const next = evaluate(state, base, candidate.rule, { ...ot, [s]: level })
          if (next.cost < current.cost - 1) {
            ot = { ...ot, [s]: level }
            current = next
            improved = true
          }
        }
      }
      if (!improved) break
    }
    if (current.cost < best.cost) best = { ...best, rule: candidate.rule, overtime: ot, result: current.result, cost: current.cost }
  }
  return best
}

function load(r: TwinResult, station: string): number {
  return Object.values(r.used).reduce((sum, u) => sum + (u[station] ?? 0), 0)
}
