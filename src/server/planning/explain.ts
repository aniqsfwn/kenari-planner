import type { Settings } from '../settings.ts'
import type { Briefing } from '../factory/types.ts'
import type { Fact } from '../facts/types.ts'
import type { ChangeView, Explanation, FlagView, MaterialView, OrderView, PlanView, Risk, StationView } from '../../shared/view.ts'
import type { PlannedDay } from './planner.ts'
import { capacityOn, type KnownFact } from './state.ts'

// What the planner sees: the plan turned into the four views, the flags that need a person, and a plain-words
// explanation of what changed and why. All of it is built by code from the twin's numbers; the model may only reword
// the summary (ai/summary.ts), and its wording is checked against these numbers.

const AHEAD_DAYS = 6
const STATUS_ORDER: MaterialView['status'][] = ['short', 'covered', 'watch', 'ok']
const NEED_DAYS = 10

export interface FactRow { id: number, messageId: string, messageText: string, day: number, status: string, fact: Fact, uncertain: boolean }

const round = (n: number) => Math.round(n)

/** Short only when the shortage left after today's purchases is too close for a normal order to fix. */
function statusOf(m: { shortDay: number | null, shortDayAfter: number | null, orderBy: number | null }, today: number): MaterialView['status'] {
  if (m.shortDayAfter === null) return m.shortDay !== null ? 'covered' : 'ok'
  const lead = m.shortDay !== null && m.orderBy !== null ? m.shortDay - m.orderBy : null
  return lead !== null && m.shortDayAfter - lead > today ? 'watch' : 'short'
}

function waitReason(waits: Record<string, number>, state: PlannedDay['state']): string {
  const top = Object.entries(waits).sort((a, b) => b[1] - a[1])[0]
  if (!top) return ''
  const [what, days] = top
  if (what.startsWith('material:')) return `waits ${days} day(s) for ${what.slice(9)}`
  if (what === 'upstream') return `waits ${days} day(s) for the previous station`
  const down = Object.entries(state.loss[what] ?? {}).some(([d, m]) => Number(d) >= state.day && m > 0)
  return `waits ${days} day(s) for ${what} (${state.master.stations[what]?.name ?? what}${down ? ', capacity lost to a breakdown' : ', fully loaded'})`
}

export function buildView(p: PlannedDay, briefing: Briefing, facts: FactRow[]): PlanView {
  const { state, schedule, purchases } = p
  const r = schedule.result
  const today = state.day
  const days = Array.from({ length: Math.min(AHEAD_DAYS, state.lastDay - today + 1) }, (_, i) => today + i)
  const stations: StationView[] = state.stations.map((s) => {
    const info = state.master.stations[s]!
    const loss = state.loss[s]?.[today] ?? 0
    const lossDays = Object.entries(state.loss[s] ?? {}).filter(([d, m]) => Number(d) >= today && m > 0).map(([d]) => Number(d))
    let back: number | null = null
    if (loss > 0) {
      back = today
      while (lossDays.includes(back)) back++
    }
    const srcId = state.lossSource[s]?.[today] ?? state.lossSource[s]?.[lossDays[0] ?? -1] ?? null
    const src = srcId ? facts.find(f => f.messageId === srcId) : undefined
    return {
      id: s, name: info.name, status: state.statusToday[s] ?? 'UP', capacity: capacityOn(state, s, today), lossToday: loss,
      overtime: p.plan.overtime[s] ?? 0, plannedMinutes: round(r.used[today]?.[s] ?? 0), returnDay: back,
      next: days.map(d => ({ day: d, capacity: capacityOn(state, s, d), loss: state.loss[s]?.[d] ?? 0 })),
      source: src ? { messageId: src.messageId, text: src.messageText } : null,
      runs: (r.runs[today] ?? []).filter(x => x.station === s).map(x => ({ order: x.order, product: x.product, qty: x.qty, minutes: round(x.minutes), setup: x.setup })),
    }
  })
  const orders: OrderView[] = state.orders.map((o) => {
    const f = r.orders[o.id]!
    const finish = f.completion
    const late = finish === null ? Math.max(0, state.lastDay - o.due + 1) : Math.max(0, finish - o.due)
    const risk: Risk = late > 0 ? 'late' : finish !== null && finish >= o.due - 1 ? 'at_risk' : 'ok'
    const why = waitReason(f.waits, state)
    // The reason says why; how late is shown next to it (lateDays), so it is not repeated here.
    const reason = risk === 'ok' ? ''
      : finish === null ? `not finished by day ${state.lastDay}${why ? `: ${why}` : ''}`
      : why || (risk === 'late' ? 'late on the plan' : 'finishes on its due day or the day before')
    return {
      id: o.id, product: o.product, qty: o.qty, due: o.due, penalty: o.penalty, rush: o.rush, received: o.receivedDay,
      progress: o.route.map(s => ({ station: s, done: o.done[s]! })), predicted: finish, lateDays: late, risk, reason,
      today: (r.runs[today] ?? []).filter(x => x.order === o.id).map(x => ({ station: x.station, qty: x.qty })),
    }
  }).sort((a, b) => (a.risk === b.risk ? 0 : a.risk === 'late' ? -1 : b.risk === 'late' ? 1 : a.risk === 'at_risk' ? -1 : 1) || a.due - b.due || b.penalty - a.penalty)
  const materials: MaterialView[] = Object.values(purchases.outlook).filter(m => m.stock > 0 || m.onOrder.length || Object.values(m.need).some(v => v > 0)
    || purchases.decisions.some(d => d.material === m.material)).map((m) => {
    const buys = purchases.decisions.filter(d => d.material === m.material)
    const range = Array.from({ length: Math.min(NEED_DAYS, state.lastDay - today + 1) }, (_, i) => today + i)
    return {
      material: m.material, name: m.name, stock: round(m.stock * 100) / 100,
      need: range.map(d => round((m.need[d] ?? 0) * 100) / 100), forecast: range.map(d => round((m.forecast[d] ?? 0) * 100) / 100),
      onOrder: m.onOrder, holds: m.holds, shortDay: m.shortDay, shortDayAfter: m.shortDayAfter, orderBy: m.orderBy,
      buys: buys.map(b => ({ qty: b.qty, supplier: b.supplier, expedite: b.expedite, arrival: b.arrival, premium: b.premium, reason: b.reason })),
      usedBy: Object.entries(m.byOrder).map(([order, qty]) => ({ order, qty: round(qty * 100) / 100 })).sort((a, b) => b.qty - a.qty),
      status: statusOf(m, today),
    }
  }).sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || (a.shortDay ?? 99) - (b.shortDay ?? 99))
  const premium = purchases.decisions.reduce((s, d) => s + d.premium, 0)
  return {
    day: today, lastDay: state.lastDay, date: state.master.calendar[String(today)] ?? `Day ${today}`, days, calendar: state.master.calendar, costSoFar: briefing.cost_so_far,
    kpi: { penalty: round(r.penalty), overtime: round(r.overtimeCost), expedite: round(premium), holding: round(r.holding),
      lateOrders: orders.filter(o => o.risk === 'late').length, atRisk: orders.filter(o => o.risk === 'at_risk').length, openOrders: orders.length },
    rule: { name: schedule.rule.name, label: schedule.rule.label, tried: schedule.tried },
    stations, orders, materials,
  }
}

/** Decisions a person should approve, by the thresholds in the settings, and facts that wait for a person. */
export function flagsFor(p: PlannedDay, facts: FactRow[], s: Pick<Settings, 'expediteApprovalRm' | 'purchaseApprovalRm' | 'overtimeApprovalMin'>): FlagView[] {
  const flags: FlagView[] = []
  for (const d of p.purchases.decisions) {
    if (d.expedite && d.premium > s.expediteApprovalRm) {
      flags.push({ item: `expedite:${d.material}`, kind: 'expedite', title: `Expedite ${d.qty} ${d.material} (RM ${round(d.premium)} extra)`, detail: d.reason, value: d.premium, status: 'pending' })
    }
    else if (!d.expedite && d.value > s.purchaseApprovalRm) {
      flags.push({ item: `purchase:${d.material}`, kind: 'purchase', title: `Buy ${d.qty} ${d.material} from ${d.supplier} (RM ${round(d.value)} of stock)`, detail: d.reason, value: d.value, status: 'pending' })
    }
  }
  const ot = Object.values(p.plan.overtime).reduce((a, b) => a + b, 0)
  if (ot > s.overtimeApprovalMin) {
    flags.push({ item: 'overtime', kind: 'overtime', title: `Overtime ${ot} minutes (RM ${ot * 3})`,
      detail: `${Object.entries(p.plan.overtime).map(([st, m]) => `${st} ${m} min`).join(', ')}: urgent orders would otherwise finish later.`, value: ot, status: 'pending' })
  }
  for (const f of facts.filter(f => f.status === 'held' || f.status === 'review')) {
    flags.push({ item: `fact:${f.id}`, kind: 'fact', title: f.status === 'held' ? `Message ${f.messageId} gives instructions: confirm its facts before they are used`
      : `Check what was read from message ${f.messageId}`, detail: `${describeFact(f.fact)} — "${f.messageText.slice(0, 160)}"`, value: 0, status: 'pending' })
  }
  return flags
}

export function describeFact(f: Fact): string {
  switch (f.kind) {
    case 'breakdown':
      return f.already_fixed ? `${f.station} lost ${f.hours_lost ?? '?'} hours on day ${f.start_day}, already fixed`
        : `${f.station} ${f.fraction_lost >= 1 ? 'down' : `at ${round((1 - f.fraction_lost) * 100)}% capacity`} from day ${f.start_day} for ${f.duration_days ?? 'an unknown number of'} day(s)`
    case 'ecn':
      return `${f.ecn ?? 'Change'}: ${f.product} ${f.remove_material === f.add_material ? `needs ${f.add_qty} x ${f.add_material}` : `uses ${f.add_material ?? 'nothing'} instead of ${f.remove_material ?? 'nothing'}`} from day ${f.effective_day}`
    case 'supplier_delay':
      return `${f.supplier} deliveries due day ${f.arrival_from}${f.arrival_to === null ? ' onwards' : `–${f.arrival_to}`} are ${f.delay_days} day(s) late`
    case 'quality_hold':
      return `${f.qty} ${f.material} on quality hold from day ${f.day}`
    case 'yield_drop':
      return `${f.station} scrap ${round(f.scrap_rate * 100)}%${f.product ? ` for ${f.product}` : ' for all products'}, days ${f.from_day}–${f.to_day}`
    case 'order_note':
      if (f.cancel) return `Order ${f.order_id ?? '(unnamed)'} cancelled`
      if (!f.rush) return `Order ${f.order_id ?? '(unnamed)'} changed${f.qty ? `: ${f.qty} pcs` : ''}${f.due_day ? `, due day ${f.due_day}` : ''}`
      return `Rush order ${f.order_id ?? '(unnamed)'}${f.product ? ` ${f.product}` : ''}${f.qty ? ` ${f.qty} pcs` : ''}${f.due_day ? ` due day ${f.due_day}` : ''}`
  }
}

/** The effect of one fact on the plan, in plain words, using the plan's own numbers. */
function effectOf(f: KnownFact, view: PlanView, before: PlanView | null): string {
  const fact = f.fact
  const later = (ids: string[]) => ids.map((id) => {
    const now = view.orders.find(o => o.id === id)
    const was = before?.orders.find(o => o.id === id)
    if (!now) return null
    const shift = was && now.predicted !== null && was.predicted !== null ? now.predicted - was.predicted : 0
    return now.risk === 'late' ? `${id} ${now.lateDays} day(s) late${shift > 0 ? ` (+${shift})` : ''}` : shift > 0 ? `${id} finishes ${shift} day(s) later, still on time` : null
  }).filter(Boolean).join(', ')
  switch (fact.kind) {
    case 'breakdown': {
      const st = view.stations.find(s => s.id === fact.station)
      if (fact.already_fixed) return `${fact.station} is working again; the lost hours only explain yesterday's shortfall.`
      const lost = st?.next.filter(n => n.loss > 0).map(n => `day ${n.day} ${n.loss} min`).join(', ')
      // Only orders that actually wait for this station are blamed on it (others wait for parts or other stations).
      const users = view.orders.filter(o => o.risk !== 'ok' && o.reason.includes(`for ${fact.station} `)).map(o => o.id)
      return `Planned capacity loss on ${fact.station}: ${lost || 'none left'}${st?.returnDay ? `; expected back on day ${st.returnDay}` : ''}${f.uncertain ? ' (estimate padded by half a day because the message is not sure)' : ''}.`
        + (users.length ? ` At risk: ${later(users) || users.join(', ')}.` : ' No order is late because of it.')
    }
    case 'ecn': {
      const m = view.materials.find(x => x.material === fact.add_material)
      const buy = m?.buys.map(b => `${b.expedite ? 'expedite ' : ''}${b.qty} from ${b.supplier}, arriving day ${b.arrival}`).join('; ')
      return `From day ${fact.effective_day} ${fact.product} needs ${fact.add_qty ?? 1} ${fact.add_material} per unit${fact.remove_material && fact.remove_material !== fact.add_material ? ` instead of ${fact.remove_material}; old stock is used first` : ''}.`
        + (m?.shortDay ? ` ${fact.add_material} would run short on day ${m.shortDay}${buy ? `; bought: ${buy}` : ''}.` : '')
    }
    case 'supplier_delay': {
      const moved = view.materials.flatMap(m => m.onOrder.filter(o => o.delayed && o.supplier === fact.supplier).map(o => `${o.po} ${m.material} day ${o.promised} → ${o.expected}`))
      return moved.length ? `Open orders moved: ${moved.join('; ')}.` : 'No open purchase order falls in that window.'
    }
    case 'quality_hold':
      return `${fact.qty} ${fact.material} cannot be used from day ${fact.day}; the purchase plan counts the stock without it.`
    case 'yield_drop':
      return `More units are started to cover ${round(fact.scrap_rate * 100)}% scrap on ${fact.station} on days ${fact.from_day}–${fact.to_day}.`
    case 'order_note': {
      const o = view.orders.find(x => x.id === fact.order_id)
      if (!o) return fact.cancel ? 'The order is no longer open.' : 'The order book has not got this order yet.'
      return o.risk === 'late' ? `${o.id} is predicted ${o.lateDays} day(s) late (RM ${o.penalty} per day); it ${o.reason}.`
        : `${o.id} is planned to finish on day ${o.predicted} (due day ${o.due}).`
    }
  }
}

/** `before`: the last plan of the previous day (what changed since); `previous`: the previous version of today (the delta). */
export function explain(view: PlanView, before: PlanView | null, newFacts: KnownFact[], flags: FlagView[], p: PlannedDay, previous: PlanView | null = null): Explanation {
  const changes: ChangeView[] = []
  for (const f of newFacts) changes.push({ kind: f.fact.kind, title: describeFact(f.fact), effect: effectOf(f, view, before), messageId: f.messageId })
  if (before) {
    for (const o of view.orders.filter(o => !before.orders.some(b => b.id === o.id))) {
      if (!newFacts.some(f => f.fact.kind === 'order_note' && f.fact.order_id === o.id)) {
        changes.push({ kind: 'new_order', title: `New ${o.rush ? 'rush ' : ''}order ${o.id}: ${o.qty} ${o.product} due day ${o.due} (RM ${o.penalty}/day late)`,
          effect: o.risk === 'late' ? `Predicted ${o.lateDays} day(s) late; it ${o.reason}.` : `Planned to finish on day ${o.predicted}.`, messageId: null })
      }
    }
    for (const o of view.orders) {
      const b = before.orders.find(x => x.id === o.id)
      if (b && (b.qty !== o.qty || b.due !== o.due) && !newFacts.some(f => f.fact.kind === 'order_note' && f.fact.order_id === o.id)) {
        changes.push({ kind: 'changed_order', title: `Order ${o.id} changed: ${b.qty !== o.qty ? `quantity ${b.qty} → ${o.qty}` : ''}${b.qty !== o.qty && b.due !== o.due ? ', ' : ''}${b.due !== o.due ? `due day ${b.due} → ${o.due}` : ''}`,
          effect: o.risk === 'late' ? `Predicted ${o.lateDays} day(s) late.` : `Planned to finish on day ${o.predicted}.`, messageId: null })
      }
    }
    // An order that left the book without being finished was cancelled: its predicted finish was still ahead.
    for (const b of before.orders.filter(b => !view.orders.some(o => o.id === b.id) && (b.predicted === null || b.predicted >= view.day))) {
      changes.push({ kind: 'closed_order', title: `Order ${b.id} left the order book before it was finished (cancelled)`, effect: 'Its planned work is released to other orders.', messageId: null })
    }
  }
  const late = view.orders.filter(o => o.risk === 'late')
  const risks = late.slice(0, 8).map(o => `${o.id} (${o.qty} ${o.product}, due day ${o.due}, RM ${o.penalty}/day): ${o.lateDays} day(s) late, ${o.reason}.`)
  for (const o of view.orders.filter(o => o.risk === 'at_risk').slice(0, 4)) risks.push(`${o.id} (${o.product}, due day ${o.due}) has no slack: ${o.reason || 'any further loss makes it late'}.`)
  for (const m of view.materials.filter(m => m.status === 'short').slice(0, 4)) risks.push(`${m.material} still runs short on day ${m.shortDayAfter} after today's purchases: no normal delivery can arrive before then.`)
  const decisions: string[] = []
  decisions.push(`Sequencing: ${view.rule.label} (lowest predicted cost of the rules tried).`)
  const ot = Object.entries(p.plan.overtime)
  if (ot.length) decisions.push(`Overtime ${ot.map(([s, m]) => `${s} ${m} min`).join(', ')}: it lets urgent orders finish sooner than the late penalty it costs.`)
  for (const d of p.purchases.decisions) decisions.push(d.reason.replace(/\.$/, '') + ` → buy ${d.qty} ${d.material} from ${d.supplier}${d.expedite ? ' (expedited)' : ''}.`)
  const delta = previous ? (view.kpi.penalty + view.kpi.overtime + view.kpi.expedite) - (previous.kpi.penalty + previous.kpi.overtime + previous.kpi.expedite) : 0
  const pending = flags.filter(f => f.status === 'pending').length
  const headline = `Day ${view.day} (${view.date}): ${view.kpi.openOrders} open orders, ${view.kpi.lateOrders} predicted late, predicted late penalties RM ${view.kpi.penalty}`
    + (previous && delta !== 0 ? ` (${delta > 0 ? '+' : ''}RM ${delta} against the previous version)` : '')
    + (pending ? `. ${pending} decision(s) wait for a planner.` : '.')
  return { headline, changes, risks, decisions, summary: [headline, ...changes.slice(0, 3).map(c => `${c.title}: ${c.effect}`)].join(' '), summaryBy: 'code' }
}
