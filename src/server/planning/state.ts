import type { BomLine, Briefing, Master, StationState } from '../factory/types.ts'
import type { BreakdownFact, EcnFact, Fact, QualityHoldFact, SupplierDelayFact, YieldDropFact } from '../facts/types.ts'

// The factory as the planner believes it is: the briefing (the simulator's own state) corrected by what the messages
// said. The briefing alone is not enough: purchase orders keep their promised date after a supplier delay, a quality
// hold removes stock only when its day starts, and repair estimates are only in the messages.

/** A fact the planner uses, with the day its message arrived (it decides which purchase orders a delay touches). */
export interface KnownFact { fact: Fact, day: number, messageId: string, uncertain: boolean }

export interface OrderState {
  id: string, product: string, qty: number, due: number, penalty: number, rush: boolean, receivedDay: number,
  route: string[], done: Record<string, number>,
}

export interface ExpectedPo {
  id: string, material: string, supplier: string, qty: number, orderedDay: number, promised: number, expected: number,
  /** Message ids of the delays applied to it. */
  delayedBy: string[],
  /** Past its expected day and not received: late without any news. */
  overdue: boolean,
}

export interface PlanningState {
  day: number
  lastDay: number
  master: Master
  stations: string[]
  orders: OrderState[]
  stock: Record<string, number>
  pos: ExpectedPo[]
  arrivals: Record<number, Record<string, number>>
  holds: Record<number, Record<string, number>>
  /** Minutes lost by station and day, and the message each loss comes from. */
  loss: Record<string, Record<number, number>>
  lossSource: Record<string, Record<number, string>>
  statusToday: Record<string, StationState>
  lastProduct: Record<string, string | null>
  ecns: (EcnFact & { messageId: string })[]
  yields: (YieldDropFact & { messageId: string })[]
  /** Holds announced for a day that has not started: the stock is still in the briefing but will not be usable. */
  holdFacts: (QualityHoldFact & { messageId: string })[]
}

export const STATION_ORDER = (master: Master) => Object.keys(master.stations).sort()
export const routeOf = (master: Master, product: string) => Object.keys(master.products[product]!.routing_min_per_unit).sort()

/** Padding for a hedged estimate ("about 2 days", "maybe"): repairs overrun more often than they finish early. */
export const UNCERTAIN_PAD_DAYS = 0.5

/** Minutes lost per day for one breakdown fact. A fixed station costs nothing from now on. */
export function breakdownLoss(f: BreakdownFact, capacity: number, uncertain: boolean): Record<number, number> {
  if (f.already_fixed) return f.hours_lost ? { [f.start_day]: Math.min(capacity, Math.round(f.hours_lost * 60)) } : {}
  const stated = f.duration_days ?? 1
  const days = stated + (uncertain || f.duration_days === null ? UNCERTAIN_PAD_DAYS : 0)
  const out: Record<number, number> = {}
  for (let i = 0; i < Math.ceil(days - 1e-9); i++) {
    const share = Math.min(1, days - i)
    out[f.start_day + i] = Math.round(capacity * f.fraction_lost * share)
  }
  return out
}

/** The expected arrival of each open purchase order: its promised day moved by every delay that touched it. */
export function expectedArrivals(briefing: Briefing, delays: { fact: SupplierDelayFact, day: number, messageId: string }[]): ExpectedPo[] {
  const ordered = [...delays].sort((a, b) => a.day - b.day)
  return briefing.purchase_orders.map((p) => {
    let expected = p.promised_arrival
    const delayedBy: string[] = []
    for (const d of ordered) {
      // The simulator moves the orders that are still open when the news comes (arriving that day or later),
      // that already existed (placed before that day), and whose current arrival is inside the window.
      const to = d.fact.arrival_to ?? Number.POSITIVE_INFINITY
      if (d.fact.supplier === p.supplier && p.ordered_day < d.day && expected >= d.day && expected >= d.fact.arrival_from && expected <= to) {
        expected += Math.round(d.fact.delay_days)
        delayedBy.push(d.messageId)
      }
    }
    const overdue = expected < briefing.day
    return { id: p.id, material: p.material, supplier: p.supplier, qty: p.qty, orderedDay: p.ordered_day, promised: p.promised_arrival,
      // Overdue without news: assume it comes tomorrow, and show it as late.
      expected: overdue ? briefing.day + 1 : expected, delayedBy, overdue }
  })
}

export function bomOn(state: Pick<PlanningState, 'master' | 'ecns'>, product: string, day: number): BomLine[] {
  let lines = state.master.products[product]!.bom.map(l => ({ ...l }))
  for (const e of [...state.ecns].sort((a, b) => a.effective_day - b.effective_day)) {
    if (e.product !== product || day < e.effective_day) continue
    if (e.remove_material) lines = lines.filter(l => l.material !== e.remove_material)
    if (e.add_material) lines.push({ material: e.add_material, qty: e.add_qty ?? 1, station: e.add_station ?? lines[0]?.station ?? 'S1' })
  }
  return lines
}

export function scrapOn(state: Pick<PlanningState, 'yields'>, station: string, product: string, day: number): number {
  let rate = station === 'S5' ? 0.01 : 0.005
  for (const y of state.yields) {
    if (y.station === station && day >= y.from_day && day <= y.to_day && (y.product === null || y.product === product)) rate = Math.max(rate, y.scrap_rate)
  }
  return rate
}

/**
 * `arrivalPad`: days added to the arrival of each open purchase order still on its promised day, by supplier, from the
 * history of how late each one usually is. Orders already moved by a delay message are taken at their new day.
 */
export function buildState(master: Master, briefing: Briefing, facts: KnownFact[], arrivalPad: Record<string, number> = {}): PlanningState {
  const stations = STATION_ORDER(master)
  const day = briefing.day
  const loss: PlanningState['loss'] = Object.fromEntries(stations.map(s => [s, {}]))
  const lossSource: PlanningState['lossSource'] = Object.fromEntries(stations.map(s => [s, {}]))
  // A later message about the same station replaces what earlier ones said from its own day on ("now 1 more day").
  for (const k of facts.filter(k => k.fact.kind === 'breakdown').sort((a, b) => a.day - b.day)) {
    const f = k.fact as BreakdownFact
    if (!loss[f.station]) continue
    const cap = master.stations[f.station]!.capacity_min_per_day
    for (const d of Object.keys(loss[f.station]!).map(Number)) {
      if (d >= k.day && d >= f.start_day) {
        delete loss[f.station]![d]
        delete lossSource[f.station]![d]
      }
    }
    for (const [d, m] of Object.entries(breakdownLoss(f, cap, k.uncertain))) {
      loss[f.station]![Number(d)] = Math.min(cap, (loss[f.station]![Number(d)] ?? 0) + m)
      lossSource[f.station]![Number(d)] = k.messageId
    }
  }
  // Today the simulator's own station status is the truth: it already knows what was announced.
  for (const s of stations) {
    const cap = master.stations[s]!.capacity_min_per_day
    const status = briefing.station_status[s] ?? 'UP'
    const known = loss[s]![day] ?? 0
    if (status === 'DOWN') loss[s]![day] = cap
    else if (status === 'UP') delete loss[s]![day]
    else if (known <= 0 || known >= cap) loss[s]![day] = Math.round(cap / 2)
  }

  const delays = facts.filter(k => k.fact.kind === 'supplier_delay').map(k => ({ fact: k.fact as SupplierDelayFact, day: k.day, messageId: k.messageId }))
  const pos = expectedArrivals(briefing, delays).map(p => {
    const pad = arrivalPad[p.supplier] ?? 0
    return pad && !p.delayedBy.length && !p.overdue && p.expected > briefing.day ? { ...p, expected: p.expected + pad } : p
  })
  const arrivals: PlanningState['arrivals'] = {}
  for (const p of pos) {
    arrivals[p.expected] ??= {}
    arrivals[p.expected]![p.material] = (arrivals[p.expected]![p.material] ?? 0) + p.qty
  }
  const holds: PlanningState['holds'] = {}
  const holdFacts = facts.filter(k => k.fact.kind === 'quality_hold').map(k => ({ ...(k.fact as QualityHoldFact), messageId: k.messageId }))
  for (const h of holdFacts) {
    if (h.day < day) continue
    holds[h.day] ??= {}
    holds[h.day]![h.material] = (holds[h.day]![h.material] ?? 0) + h.qty
  }
  const orders: OrderState[] = briefing.orders.map(o => ({
    id: o.id, product: o.product, qty: o.qty, due: o.due, penalty: o.penalty_per_day, rush: o.rush, receivedDay: o.received_day,
    route: routeOf(master, o.product), done: Object.fromEntries(routeOf(master, o.product).map(s => [s, o.wip[s] ?? 0])),
  }))
  return {
    day, lastDay: briefing.last_day, master, stations, orders, stock: { ...briefing.stock }, pos, arrivals, holds, loss, lossSource,
    statusToday: briefing.station_status, lastProduct: { ...briefing.last_product_on_station },
    ecns: facts.filter(k => k.fact.kind === 'ecn').map(k => ({ ...(k.fact as EcnFact), messageId: k.messageId })),
    yields: facts.filter(k => k.fact.kind === 'yield_drop').map(k => ({ ...(k.fact as YieldDropFact), messageId: k.messageId })),
    holdFacts,
  }
}

export function capacityOn(state: PlanningState, station: string, day: number, overtime = 0): number {
  return Math.max(0, state.master.stations[station]!.capacity_min_per_day + overtime - (state.loss[station]?.[day] ?? 0))
}
