import type { SupplierOption } from '../factory/types.ts'
import type { History } from './forecast.ts'
import { bomOn, type PlanningState } from './state.ts'
import { runTwin, totalCost, type Rule, type TwinResult } from './twin.ts'

/** Sequencing rules an expedite is priced under: the material goes where it saves most, which the cheapest rule finds. */
let pricingRules: Rule[] = []
export function setPricingRules(rules: Rule[]): void {
  pricingRules = rules
}

function cheapest(state: PlanningState, rule: Rule, overtime: Record<string, number>, extra: Record<number, Record<string, number>>) {
  let best: TwinResult | null = null
  for (const r of [rule, ...pricingRules.filter(x => x.name !== rule.name)]) {
    const result = runTwin(state, { rule: r, overtime: s => overtime[s] ?? 0, extraArrivals: extra })
    if (!best || totalCost(result) < totalCost(best)) best = result
  }
  return best!
}

// Material planning (MRP): what each material is needed for by day (the production twin without material limits, plus
// the forecast of orders not yet received), what is in stock and on order (at its real arrival day), where it runs
// short, and what to buy now. Purchase price is not part of the factory's cost, so the fast local supplier is preferred;
// expediting costs half the price again and is bought only when the twin shows it saves more in late penalties.

export interface PurchaseDecision {
  material: string
  supplier: string
  qty: number
  expedite: boolean
  /** The day it should arrive (without unknown delays). */
  arrival: number
  /** First day the material would run short without this purchase. */
  shortDay: number | null
  /** Stock value bought (unit cost x quantity) and the expedite premium paid on top. */
  value: number
  premium: number
  /** Late penalties the twin expects this purchase to avoid (expedite only). */
  saves: number
  reason: string
  /** The orders the shortage would hold back. */
  orders: string[]
}

export interface MaterialOutlook {
  material: string
  name: string
  stock: number
  /** Needed per day from today, for known orders (planned production) and for expected new orders. */
  need: Record<number, number>
  forecast: Record<number, number>
  /** What the stock is for: material per open order over the planned days. */
  byOrder: Record<string, number>
  onOrder: { po: string, supplier: string, qty: number, promised: number, expected: number, delayed: boolean, overdue: boolean }[]
  holds: { day: number, qty: number }[]
  /** Projected stock at the end of each day, before and after today's purchases. */
  projected: Record<number, number>
  shortDay: number | null
  shortDayAfter: number | null
  /** Last day to order from the usual supplier and still arrive before the first shortage. */
  orderBy: number | null
}

export const REVIEW_DAYS = 1
/** Days of need a local purchase covers; overseas-only parts are bought to the end of the horizon. */
export const LOCAL_COVER_DAYS = 6
/** Expected new orders count from tomorrow; their material is needed a day after they arrive. */
export const FORECAST_FROM = 1
/** Expedite sizes tried: the shortfall of the first 1, 2, ... orders, most penalty per unit first, then all of it. */
export const EXPEDITE_STEPS = 6
export const EXPEDITE_MARGIN = 1.1

export function roundToSupplier(qty: number, o: SupplierOption): number {
  return Math.ceil(Math.max(qty, o.moq) / o.order_multiple) * o.order_multiple
}

export function padOf(history: History, supplier: string): number {
  return Math.ceil(history.suppliers[supplier]?.p80Delay ?? 1)
}

function forecastNeed(state: PlanningState, history: History): Record<number, Record<string, number>> {
  const out: Record<number, Record<string, number>> = {}
  for (let day = state.day + FORECAST_FROM; day <= state.lastDay; day++) {
    out[day] = {}
    for (const [product, units] of Object.entries(history.demandPerDay)) {
      if (!state.master.products[product]) continue
      for (const l of bomOn(state, product, day)) out[day]![l.material] = (out[day]![l.material] ?? 0) + units * l.qty
    }
  }
  return out
}

export function projection(state: PlanningState, material: string, need: Record<number, number>, extra: Record<number, number> = {}): Record<number, number> {
  const out: Record<number, number> = {}
  let level = state.stock[material] ?? 0
  for (let day = state.day; day <= state.lastDay; day++) {
    level += (state.arrivals[day]?.[material] ?? 0) + (extra[day] ?? 0)
    level -= Math.min(state.holds[day]?.[material] ?? 0, Math.max(0, level))
    level -= need[day] ?? 0
    out[day] = level
  }
  return out
}

const firstBelow = (p: Record<number, number>, floor = -1e-6) => {
  const d = Object.keys(p).map(Number).sort((a, b) => a - b).find(day => p[day]! < floor)
  return d ?? null
}

export interface PurchasePlan { decisions: PurchaseDecision[], outlook: Record<string, MaterialOutlook> }

/**
 * Decides today's purchases. `demand` is the twin run without material limits (when material is needed);
 * `rule` and `overtime` are the chosen schedule, used to price an expedite against the penalties it avoids.
 */
export function planPurchases(state: PlanningState, demand: TwinResult, history: History, rule: Rule, overtime: Record<string, number>): PurchasePlan {
  const master = state.master
  const fc = forecastNeed(state, history)
  const decisions: PurchaseDecision[] = []
  const outlook: Record<string, MaterialOutlook> = {}
  const extra: Record<number, Record<string, number>> = {}

  for (const [material, info] of Object.entries(master.materials)) {
    const known: Record<number, number> = {}
    const forecast: Record<number, number> = {}
    const total: Record<number, number> = {}
    for (let day = state.day; day <= state.lastDay; day++) {
      known[day] = demand.consumption[day]?.[material] ?? 0
      forecast[day] = fc[day]?.[material] ?? 0
      total[day] = known[day]! + forecast[day]!
    }
    const before = projection(state, material, total)
    const shortDay = firstBelow(before)
    const options = [...info.supplier_options].sort((a, b) => a.lead_days - b.lead_days)
    const usual = options[0]
    const byOrder = demand.usage[material] ?? {}
    const knownShort = firstBelow(projection(state, material, known))
    const view: MaterialOutlook = {
      material, name: info.name, stock: state.stock[material] ?? 0, need: known, forecast, byOrder, projected: before, shortDay, shortDayAfter: shortDay,
      onOrder: state.pos.filter(p => p.material === material).map(p => ({ po: p.id, supplier: p.supplier, qty: p.qty, promised: p.promised, expected: p.expected,
        delayed: p.expected > p.promised, overdue: p.overdue })),
      holds: state.holdFacts.filter(h => h.material === material && h.day >= state.day).map(h => ({ day: h.day, qty: h.qty })),
      orderBy: shortDay !== null && usual ? shortDay - usual.lead_days - padOf(history, usual.supplier) : null,
    }
    outlook[material] = view
    if (shortDay === null || !usual) continue
    const lead = usual.lead_days + padOf(history, usual.supplier)
    // Ordering can wait while tomorrow's order would still arrive in time, even if the supplier is late as usual.
    if (shortDay > state.day + lead + REVIEW_DAYS) continue
    const overseasOnly = options.every(o => o.supplier !== 'KLTRADE')
    const coverEnd = overseasOnly ? state.lastDay : Math.min(state.lastDay, Math.max(shortDay, state.day + usual.lead_days) + LOCAL_COVER_DAYS)
    const arrival = state.day + usual.lead_days
    // A delivery after the last planning day helps nothing; one that lands covers the backlog and the use after it.
    if (arrival > state.lastDay) continue
    const deficit = -Math.min(...Object.entries(before).filter(([d]) => Number(d) >= arrival && Number(d) <= coverEnd).map(([, v]) => v))
    if (deficit <= 0) continue
    const qty = roundToSupplier(deficit, usual)
    const orders = Object.keys(byOrder)
    decisions.push({ material, supplier: usual.supplier, qty, expedite: false, arrival, shortDay, value: qty * info.unit_cost, premium: 0, saves: 0, orders,
      reason: `${material} runs short on day ${shortDay}${knownShort === null ? ' counting expected new orders' : ''}; ${usual.supplier} delivers in ${usual.lead_days} days`
        + ` (${padOf(history, usual.supplier)} more if late as usual).` })
    extra[arrival] ??= {}
    extra[arrival]![material] = (extra[arrival]![material] ?? 0) + qty
  }

  // Expedite: only for known orders that would wait for material, and only if the twin shows it pays.
  const base = cheapest(state, rule, overtime, extra)
  let baseCost = totalCost(base)
  const fast = master.expedite.lead_days
  const arrival = state.day + fast
  const premiumFor = (material: string, units: number) => {
    const info = master.materials[material]!
    const option = [...info.supplier_options].map(o => ({ o, qty: roundToSupplier(units, o) }))
      .sort((a, b) => a.qty * a.o.price_factor - b.qty * b.o.price_factor)[0]!
    return { material, supplier: option.o.supplier, qty: option.qty, premium: option.qty * info.unit_cost * option.o.price_factor * (master.expedite.price_factor - 1) }
  }
  const penaltyOf = (id: string) => state.orders.find(o => o.id === id)?.penalty ?? 0
  const shortByMaterial = new Map<string, number>()
  for (const s of base.shortages) if (s.day >= arrival) shortByMaterial.set(s.material, Math.min(shortByMaterial.get(s.material) ?? Infinity, s.day))
  const done = new Set<string>()
  for (const [material, firstDay] of [...shortByMaterial].sort((a, b) => a[1] - b[1])) {
    if (done.has(material)) continue
    // An order waiting several days counts once, at its largest shortfall. The orders that lose the most penalty per
    // unit of material come first, so a small expedite can rescue them without paying the premium on everything.
    const perOrder = new Map<string, number>()
    for (const s of base.shortages) if (s.material === material && s.day >= arrival) perOrder.set(s.order, Math.max(perOrder.get(s.order) ?? 0, s.units))
    const ranked = [...perOrder.entries()].sort((a, b) => penaltyOf(b[0]) / b[1] - penaltyOf(a[0]) / a[1])
    const prefixes = ranked.slice(0, EXPEDITE_STEPS).map((_, i) => ranked.slice(0, i + 1))
    if (ranked.length > EXPEDITE_STEPS) prefixes.push(ranked)
    let best: { buys: ReturnType<typeof premiumFor>[], premium: number, saves: number, extra: typeof extra, cost: number, orders: string[] } | null = null
    const tried = new Set<string>()
    for (const prefix of prefixes) {
      const orders = new Set(prefix.map(([id]) => id))
      const units = new Map<string, number>([[material, prefix.reduce((sum, [, u]) => sum + u, 0) * bomQtyFor(state, material)]])
      let trialExtra = extra
      let trial = base
      // The same orders may then wait for another part (SM900 needs IC-WIFI and DISPLAY): add it to the bundle.
      for (let round = 0; round < 3; round++) {
        const buys = [...units].map(([m, u]) => premiumFor(m, Math.ceil(u)))
        const key = buys.map(b => `${b.material}:${b.qty}`).sort().join(',')
        if (round === 0 && tried.has(key)) break
        tried.add(key)
        trialExtra = structuredClone(extra)
        trialExtra[arrival] ??= {}
        for (const b of buys) trialExtra[arrival]![b.material] = (trialExtra[arrival]![b.material] ?? 0) + b.qty
        trial = cheapest(state, rule, overtime, trialExtra)
        const next = new Map<string, number>()
        for (const s of trial.shortages) {
          if (!orders.has(s.order) || s.day < arrival || units.has(s.material)) continue
          next.set(s.material, Math.max(next.get(s.material) ?? 0, s.units * bomQtyFor(state, s.material)))
        }
        const saves = baseCost - totalCost(trial)
        const premium = buys.reduce((sum, b) => sum + b.premium, 0)
        if (process.env.DEBUG_PURCHASE) console.log('  expedite?', state.day, key, 'premium', Math.round(premium), 'saves', Math.round(saves))
        // A margin of 10% on the premium: the twin's savings are a forecast, the premium is certain.
        if (saves > premium * EXPEDITE_MARGIN && (!best || saves - premium > best.saves - best.premium)) {
          best = { buys, premium, saves, extra: trialExtra, cost: totalCost(trial), orders: [...orders] }
        }
        if (!next.size) break
        for (const [m, u] of next) units.set(m, u)
      }
    }
    if (!best) continue
    const names = best.buys.map(b => `${b.qty} ${b.material}`).join(' and ')
    for (const b of best.buys) {
      done.add(b.material)
      decisions.push({ material: b.material, supplier: b.supplier, qty: b.qty, expedite: true, arrival, shortDay: shortByMaterial.get(b.material) ?? firstDay,
        value: b.qty * master.materials[b.material]!.unit_cost, premium: Math.round(b.premium * 100) / 100,
        saves: Math.round(best.saves * b.premium / best.premium), orders: best.orders,
        reason: `Expedite ${names} to arrive on day ${arrival}: about RM ${Math.round(best.saves)} of late penalties avoided for RM ${Math.round(best.premium)} extra (orders ${best.orders.join(', ')}).` })
    }
    Object.keys(extra).forEach(k => delete extra[Number(k)])
    Object.assign(extra, best.extra)
    baseCost = best.cost
  }

  for (const d of decisions) {
    const view = outlook[d.material]!
    const add: Record<number, number> = {}
    for (const x of decisions.filter(x => x.material === d.material)) add[x.arrival] = (add[x.arrival] ?? 0) + x.qty
    const total: Record<number, number> = {}
    for (const day of Object.keys(view.need).map(Number)) total[day] = view.need[day]! + view.forecast[day]!
    view.projected = projection(state, d.material, total, add)
    view.shortDayAfter = firstBelow(view.projected)
  }
  return { decisions, outlook }
}

/** Units of material per unit of product, averaged over the products that use it (to turn short units into material). */
function bomQtyFor(state: PlanningState, material: string): number {
  const per = Object.keys(state.master.products).flatMap(p => bomOn(state, p, state.day).filter(l => l.material === material).map(l => l.qty))
  return per.length ? Math.max(...per) : 1
}
