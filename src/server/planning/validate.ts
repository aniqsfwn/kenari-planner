import { z } from 'zod'
import type { Briefing, FactoryPlan, Master, PlanOutcome } from '../factory/types.ts'
import { routeOf } from './state.ts'

// Every plan is checked before it is sent: its shape, its rules (the simulator's and ours), and a dry run on the
// simulator itself. A plan that fails is never sent; the previous safe plan or the baseline rule is used instead.

export const MAX_UNITS_PER_PURCHASE = 50_000

const planSchema = z.object({
  day: z.number().int().positive(),
  runs: z.array(z.object({ order: z.string().regex(/^[\w-]{1,20}$/), station: z.string().regex(/^S\d$/), qty: z.number().int().positive().max(100_000) })).max(500),
  overtime: z.record(z.string().regex(/^S\d$/), z.number().int().min(0).max(120)),
  purchases: z.array(z.object({ material: z.string().max(40), supplier: z.string().max(40), qty: z.number().int().positive().max(MAX_UNITS_PER_PURCHASE),
    expedite: z.boolean() })).max(100),
}).strict()

export interface Validation { ok: boolean, errors: string[], warnings: string[], dryRun: { goodUnits: number, cut: number, warnings: string[] } | null }

export function checkPlan(plan: FactoryPlan, briefing: Briefing, master: Master, limits: { maxPurchaseValue: number }): Validation {
  const errors: string[] = []
  const warnings: string[] = []
  const shape = planSchema.safeParse(plan)
  if (!shape.success) return { ok: false, errors: shape.error.issues.slice(0, 5).map(i => `${i.path.join('.')}: ${i.message}`), warnings, dryRun: null }
  if (plan.day !== briefing.day) errors.push(`the plan is for day ${plan.day} but the factory is on day ${briefing.day}`)
  const open = new Map(briefing.orders.map(o => [o.id, o]))
  const started = new Map<string, number>()
  for (const r of plan.runs) {
    const o = open.get(r.order)
    if (!o) {
      errors.push(`run for ${r.order}: not an open order`)
      continue
    }
    const route = routeOf(master, o.product)
    if (!route.includes(r.station)) errors.push(`run for ${r.order}: ${o.product} does not use ${r.station}`)
    if (r.station === route[0]) started.set(r.order, (started.get(r.order) ?? 0) + r.qty)
  }
  for (const [id, qty] of started) {
    const o = open.get(id)!
    const first = routeOf(master, o.product)[0]!
    if ((o.wip[first] ?? 0) + qty > Math.ceil(o.qty * 1.15)) errors.push(`run for ${id}: starts more than 115% of the order`)
  }
  for (const s of Object.keys(plan.overtime)) if (!master.stations[s]) errors.push(`overtime for unknown station ${s}`)
  const seen = new Set<string>()
  for (const p of plan.purchases) {
    const m = master.materials[p.material]
    if (!m) {
      errors.push(`purchase of unknown material ${p.material}`)
      continue
    }
    if (!m.supplier_options.some(o => o.supplier === p.supplier)) errors.push(`${p.supplier} does not supply ${p.material}`)
    const key = `${p.material}:${p.supplier}:${p.expedite}`
    if (seen.has(key)) errors.push(`${p.material} is bought twice from ${p.supplier}`)
    seen.add(key)
    if (p.qty * m.unit_cost > limits.maxPurchaseValue) errors.push(`${p.material}: RM ${Math.round(p.qty * m.unit_cost)} is above the limit for one purchase`)
  }
  return { ok: errors.length === 0, errors, warnings, dryRun: null }
}

/** Reads the simulator's dry run: a rejected purchase or an invalid run is an error, cut runs are warnings. */
export function readDryRun(v: Validation, outcome: PlanOutcome): Validation {
  const errors = [...v.errors]
  const warnings = [...v.warnings]
  if (outcome.error) errors.push(`dry run: ${outcome.error}`)
  for (const w of outcome.warnings ?? []) (w.startsWith('purchase rejected') ? errors : warnings).push(`dry run: ${w}`)
  const invalid = (outcome.runs ?? []).filter(r => r.limited_by === 'invalid')
  for (const r of invalid) errors.push(`dry run: run ${r.order}/${r.station} is invalid`)
  // A run cut by more than scrap means the twin and the simulator disagree: worth a look, not a reason to stop.
  const cut = (outcome.runs ?? []).filter(r => r.limited_by && r.limited_by !== 'invalid' && r.done + (r.scrapped ?? 0) < r.requested)
  for (const r of cut.slice(0, 5)) warnings.push(`dry run: ${r.order}/${r.station} cut to ${r.done + (r.scrapped ?? 0)} of ${r.requested} (${r.limited_by})`)
  const goodUnits = (outcome.runs ?? []).reduce((s, r) => s + r.done, 0)
  return { ok: errors.length === 0, errors, warnings, dryRun: { goodUnits, cut: cut.length, warnings: outcome.warnings ?? [] } }
}

/** The simulator's own baseline rule, used when no checked plan is available: earliest due day, no purchases. */
export function fallbackPlan(briefing: Briefing, master: Master): FactoryPlan {
  const runs: FactoryPlan['runs'] = []
  for (const o of [...briefing.orders].sort((a, b) => a.due - b.due || b.penalty_per_day - a.penalty_per_day)) {
    const route = routeOf(master, o.product)
    for (const s of route) {
      const qty = s === route[0] ? Math.min(Math.ceil(o.qty * 1.03), Math.ceil(o.qty * 1.15)) - (o.wip[s] ?? 0) : o.qty
      if (qty > 0) runs.push({ order: o.id, station: s, qty })
    }
  }
  return { day: briefing.day, runs, overtime: {}, purchases: [] }
}
