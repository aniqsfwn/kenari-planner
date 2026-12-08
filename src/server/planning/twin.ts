import type { PlanRun } from '../factory/types.ts'
import { bomOn, capacityOn, scrapOn, type OrderState, type PlanningState } from './state.ts'

// A copy of the simulator's rules for one day, run forward over the coming days. It lets the planner try a sequencing
// rule, an overtime level or a purchase and see the cost before committing: late penalties, overtime, shortages.
// Arithmetic follows Python's (floor division, round half to even), so a plan the twin predicts is the plan the
// simulator runs.

/** Python's float floor division (a // b), including its rounding near whole numbers. */
export function pyFloorDiv(a: number, b: number): number {
  let mod = a % b
  let div = (a - mod) / b
  if (mod && (b < 0) !== (mod < 0)) {
    mod += b
    div -= 1
  }
  if (!div) return 0
  let floor = Math.floor(div)
  if (div - floor > 0.5) floor += 1
  return floor
}

/** Python's round(): half to even. */
export function pyRound(x: number): number {
  const f = Math.floor(x)
  const diff = x - f
  if (diff > 0.5) return f + 1
  if (diff < 0.5) return f
  return f % 2 === 0 ? f : f + 1
}

export interface TwinRun { order: string, product: string, station: string, qty: number, good: number, setup: number, minutes: number }
export type Limit = 'capacity' | 'material' | 'upstream' | 'started'

export interface Rule {
  name: string
  label: string
  /** Lower sorts first. */
  key: (o: OrderState, day: number, ctx: RuleContext) => number
}

export interface RuleContext { remainingMinutes: (o: OrderState) => number, perDay: Record<string, number> }

export interface TwinOptions {
  rule: Rule
  /** Overtime minutes bought at a station on a day (the twin keeps only what is used). */
  overtime?: (station: string, day: number) => number
  unlimitedMaterial?: boolean
  extraArrivals?: Record<number, Record<string, number>>
  horizon?: number
  /** Runs for the first day given as they are (to check a plan), instead of planned by the rule. */
  fixedFirstDay?: PlanRun[]
}

export interface OrderForecast {
  completion: number | null
  lateDays: number
  penalty: number
  /** What held the order back on the days it waited, counted per day: "S2", "material:IC-WIFI2". */
  waits: Record<string, number>
}

export interface TwinResult {
  runs: Record<number, TwinRun[]>
  used: Record<number, Record<string, number>>
  capacity: Record<number, Record<string, number>>
  overtime: Record<number, Record<string, number>>
  orders: Record<string, OrderForecast>
  penalty: number
  overtimeCost: number
  holding: number
  /** Material consumed by day, and by material and order (what the stock is for). */
  consumption: Record<number, Record<string, number>>
  usage: Record<string, Record<string, number>>
  shortages: { day: number, material: string, order: string, units: number }[]
  stockEnd: Record<string, number>
}

export const GROUP_WINDOW_DAYS = 3
/** Overtime is spent only on urgent work: orders late or due within this many days. Early work waits for normal hours. */
export const OT_URGENT_DAYS = 3
const START_CUSHION = 1

const yieldOf = (state: PlanningState, o: OrderState, from: number, day: number) => {
  let y = 1
  for (let k = from; k < o.route.length; k++) y *= 1 - scrapOn(state, o.route[k]!, o.product, day)
  return y
}

/** Good units this order will still finish from what is already in progress (stations ahead lose their scrap). */
export function expectedFinish(state: PlanningState, o: OrderState, day: number): number {
  let total = 0
  for (let k = 0; k < o.route.length; k++) {
    const here = o.done[o.route[k]!]!
    const next = k + 1 < o.route.length ? o.done[o.route[k + 1]!]! : 0
    total += (here - next) * yieldOf(state, o, k + 1, day)
  }
  return total
}

/** How many units the first station may still start: enough to cover scrap, never past the simulator's 115% limit. */
export function startsWanted(state: PlanningState, o: OrderState, day: number): number {
  const first = o.route[0]!
  const limit = Math.ceil(o.qty * 1.15) - o.done[first]!
  const missing = o.qty - expectedFinish(state, o, day)
  if (missing <= 0) return 0
  return Math.max(0, Math.min(limit, Math.ceil(missing / yieldOf(state, o, 0, day)) + START_CUSHION))
}

export function remainingMinutes(state: PlanningState, o: OrderState): number {
  const routing = state.master.products[o.product]!.routing_min_per_unit
  return o.route.reduce((sum, s) => sum + Math.max(0, o.qty - o.done[s]!) * routing[s]!, 0)
}

function cloneOrders(orders: OrderState[]): OrderState[] {
  return orders.map(o => ({ ...o, done: { ...o.done } }))
}

/** The candidates in rule order, with orders of the same product pulled together when their due days are close. */
function sequence<T extends { o: OrderState, key: number }>(items: T[], lastProduct: string | null, day: number): T[] {
  const sorted = [...items].sort((a, b) => a.key - b.key || a.o.due - b.o.due || a.o.id.localeCompare(b.o.id))
  const out: T[] = []
  const taken = new Set<T>()
  // Staying on the product the station already runs saves its setup when that order is among the most urgent.
  const keep = lastProduct ? sorted.slice(0, 2).find(x => x.o.product === lastProduct) : undefined
  const ordered = keep ? [keep, ...sorted.filter(x => x !== keep)] : sorted
  for (const head of ordered) {
    if (taken.has(head)) continue
    out.push(head)
    taken.add(head)
    for (const other of ordered) {
      if (taken.has(other) || other.o.product !== head.o.product) continue
      if (other.o.due <= Math.max(head.o.due, day) + GROUP_WINDOW_DAYS) {
        out.push(other)
        taken.add(other)
      }
    }
  }
  return out
}

export function runTwin(state: PlanningState, opts: TwinOptions): TwinResult {
  const master = state.master
  const horizon = Math.min(opts.horizon ?? state.lastDay, state.lastDay)
  const orders = cloneOrders(state.orders)
  const stock: Record<string, number> = { ...state.stock }
  const last = { ...state.lastProduct }
  const result: TwinResult = { runs: {}, used: {}, capacity: {}, overtime: {}, orders: {}, penalty: 0, overtimeCost: 0, holding: 0, consumption: {},
    usage: {}, shortages: [], stockEnd: stock }
  for (const o of orders) result.orders[o.id] = { completion: null, lateDays: 0, penalty: 0, waits: {} }
  const open = new Set(orders.map(o => o.id))
  const perDay = Object.fromEntries(state.stations.map(s => [s, master.stations[s]!.capacity_min_per_day]))
  const ctx: RuleContext = { remainingMinutes: o => remainingMinutes(state, o), perDay }
  const otCost = master.overtime.cost_per_min
  const otMax = master.overtime.max_min_per_station_per_day

  for (let day = state.day; day <= horizon; day++) {
    for (const src of [state.arrivals[day], opts.extraArrivals?.[day]]) {
      for (const [m, q] of Object.entries(src ?? {})) stock[m] = (stock[m] ?? 0) + q
    }
    for (const [m, q] of Object.entries(state.holds[day] ?? {})) stock[m] = (stock[m] ?? 0) - Math.min(q, stock[m] ?? 0)
    const bought: Record<string, number> = {}
    const cap: Record<string, number> = {}
    const used: Record<string, number> = {}
    for (const s of state.stations) {
      bought[s] = Math.min(otMax, Math.max(0, Math.round(opts.overtime?.(s, day) ?? 0)))
      cap[s] = capacityOn(state, s, day, bought[s])
      used[s] = 0
    }
    const runs: TwinRun[] = []
    const waited = new Map<string, string>()
    const fixed = day === state.day ? opts.fixedFirstDay : undefined

    for (const s of state.stations) {
      const ct = (o: OrderState) => master.products[o.product]!.routing_min_per_unit[s]!
      const available = (o: OrderState) => {
        const i = o.route.indexOf(s)
        return i === 0 ? startsWanted(state, o, day) : o.done[o.route[i - 1]!]! - o.done[s]!
      }
      let queue: { o: OrderState, key: number, want: number }[]
      if (fixed) {
        queue = fixed.filter(r => r.station === s).map(r => ({ o: orders.find(o => o.id === r.order)!, key: 0, want: r.qty }))
          .filter(x => x.o && open.has(x.o.id) && x.o.route.includes(s))
      }
      else {
        const candidates = orders.filter(o => open.has(o.id) && o.route.includes(s)).map(o => ({ o, key: opts.rule.key(o, day, ctx), want: Infinity }))
        queue = sequence(candidates, last[s] ?? null, day)
      }
      for (const { o, want } of queue) {
        const i = o.route.indexOf(s)
        // The simulator's limit at the first station is the 115% rule; the twin also stops when scrap is covered.
        const avail = fixed ? (i === 0 ? Math.ceil(o.qty * 1.15) - o.done[s]! : o.done[o.route[i - 1]!]! - o.done[s]!) : available(o)
        if (avail <= 0) {
          if (i > 0 && o.done[s]! < o.qty && !waited.has(o.id)) waited.set(o.id, 'upstream')
          continue
        }
        const setup = last[s] === o.product ? 0 : master.stations[s]!.setup_min
        const urgent = fixed !== undefined || day >= o.due - OT_URGENT_DAYS
        const left = (urgent ? cap[s]! : Math.min(cap[s]!, capacityOn(state, s, day, 0))) - used[s]!
        const capQty = left > setup ? pyFloorDiv(left - setup, ct(o)) : 0
        const lines = bomOn(state, o.product, day).filter(l => l.station === s)
        let matQty = Number.POSITIVE_INFINITY
        let short = ''
        if (!opts.unlimitedMaterial) {
          for (const l of lines) {
            const q = pyFloorDiv(stock[l.material] ?? 0, l.qty)
            if (q < matQty) {
              matQty = q
              short = l.material
            }
          }
        }
        const qty = Math.max(0, Math.min(want, avail, capQty, matQty))
        if (qty < Math.min(want, avail)) {
          const why = capQty <= matQty ? s : `material:${short}`
          if (!waited.has(o.id) || waited.get(o.id) === 'upstream') waited.set(o.id, why)
          if (why.startsWith('material')) result.shortages.push({ day, material: short, order: o.id, units: Math.min(want, avail) - qty })
        }
        if (qty <= 0) continue
        used[s] = used[s]! + setup + qty * ct(o)
        last[s] = o.product
        for (const l of lines) {
          const q = l.qty * qty
          stock[l.material] = (stock[l.material] ?? 0) - q
          result.consumption[day] ??= {}
          result.consumption[day]![l.material] = (result.consumption[day]![l.material] ?? 0) + q
          result.usage[l.material] ??= {}
          result.usage[l.material]![o.id] = (result.usage[l.material]![o.id] ?? 0) + q
        }
        const good = pyRound(qty * (1 - scrapOn(state, s, o.product, day)))
        o.done[s] = o.done[s]! + good
        runs.push({ order: o.id, product: o.product, station: s, qty, good, setup, minutes: setup + qty * ct(o) })
      }
    }
    // Overtime is paid as bought, so the twin buys only what the day really used beyond normal capacity.
    const ot: Record<string, number> = {}
    for (const s of state.stations) {
      const over = Math.max(0, used[s]! - capacityOn(state, s, day, 0))
      ot[s] = bought[s]! > 0 ? Math.min(bought[s]!, Math.ceil(over / 5) * 5) : 0
      result.overtimeCost += ot[s]! * otCost
    }
    result.runs[day] = runs
    result.used[day] = used
    result.capacity[day] = cap
    result.overtime[day] = ot
    for (const o of orders) {
      if (!open.has(o.id)) continue
      if (o.done[o.route[o.route.length - 1]!]! >= o.qty) {
        open.delete(o.id)
        result.orders[o.id]!.completion = day
        continue
      }
      const why = waited.get(o.id)
      if (why) result.orders[o.id]!.waits[why] = (result.orders[o.id]!.waits[why] ?? 0) + 1
      if (day >= o.due) {
        result.orders[o.id]!.penalty += o.penalty
        result.orders[o.id]!.lateDays += 1
        result.penalty += o.penalty
      }
    }
    result.holding += Object.entries(stock).reduce((sum, [m, q]) => sum + Math.max(0, q) * (master.materials[m]?.unit_cost ?? 0), 0) * master.costs.holding_rate_per_day
  }
  return result
}

export const totalCost = (r: TwinResult) => r.penalty + r.overtimeCost + r.holding
