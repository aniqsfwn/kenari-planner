import type { Briefing, FactoryPlan, Master, PlanPurchase, PlanRun } from '../factory/types.ts'
import type { History } from './forecast.ts'
import { planPurchases, type PurchasePlan } from './purchase.ts'
import { chooseSchedule, type ScheduleChoice } from './schedule.ts'
import { buildState, type KnownFact, type PlanningState } from './state.ts'

// One re-plan: the factory state, a schedule without material limits (to learn what is needed when), purchases, then
// the final schedule with the purchases arriving. Today's runs and overtime come from the final schedule's first day.

export interface PlannedDay {
  plan: FactoryPlan
  state: PlanningState
  schedule: ScheduleChoice
  purchases: PurchasePlan
  ms: number
}

export function makePlan(master: Master, briefing: Briefing, facts: KnownFact[], history: History): PlannedDay {
  const started = performance.now()
  const state = buildState(master, briefing, facts)
  const demand = chooseSchedule(state, { unlimitedMaterial: true })
  const purchases = planPurchases(state, demand.result, history, demand.rule, demand.overtime)
  const extra: Record<number, Record<string, number>> = {}
  for (const d of purchases.decisions) {
    extra[d.arrival] ??= {}
    extra[d.arrival]![d.material] = (extra[d.arrival]![d.material] ?? 0) + d.qty
  }
  const schedule = chooseSchedule(state, { extraArrivals: extra })
  const today = state.day
  const runs: PlanRun[] = (schedule.result.runs[today] ?? []).map(r => ({ order: r.order, station: r.station, qty: r.qty }))
  const overtime = Object.fromEntries(Object.entries(schedule.result.overtime[today] ?? {}).filter(([, v]) => v > 0))
  const buys: PlanPurchase[] = purchases.decisions.map(d => ({ material: d.material, supplier: d.supplier, qty: d.qty, expedite: d.expedite }))
  return { plan: { day: today, runs, overtime, purchases: buys }, state, schedule, purchases, ms: Math.round(performance.now() - started) }
}
