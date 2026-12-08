import type { PlanRecord } from '../services/planning.ts'

// Before and after of a re-plan: what moved at each station, in overtime and purchases, and which orders now finish
// earlier or later. Built from two stored plan versions, so any two can be compared.

export interface PlanDiff {
  before: { id: number, day: number, version: number, trigger: string, createdAt: string }
  after: { id: number, day: number, version: number, trigger: string, createdAt: string }
  kpi: { name: string, before: number, after: number }[]
  runs: { station: string, order: string, before: number, after: number }[]
  overtime: { station: string, before: number, after: number }[]
  purchases: { material: string, expedite: boolean, before: number, after: number }[]
  orders: { order: string, before: number | null, after: number | null, lateBefore: number, lateAfter: number }[]
}

export function comparePlans(a: PlanRecord, b: PlanRecord): PlanDiff {
  const head = (p: PlanRecord) => ({ id: p.id, day: p.day, version: p.version, trigger: p.trigger, createdAt: p.createdAt })
  const runKey = (p: PlanRecord) => new Map(p.plan.runs.map(r => [`${r.station}|${r.order}`, r.qty]))
  const ra = runKey(a)
  const rb = runKey(b)
  const runs = [...new Set([...ra.keys(), ...rb.keys()])].map((k) => {
    const [station, order] = k.split('|') as [string, string]
    return { station, order, before: ra.get(k) ?? 0, after: rb.get(k) ?? 0 }
  }).filter(x => x.before !== x.after).sort((x, y) => x.station.localeCompare(y.station) || x.order.localeCompare(y.order))
  const stations = [...new Set([...Object.keys(a.plan.overtime), ...Object.keys(b.plan.overtime)])].sort()
  const overtime = stations.map(s => ({ station: s, before: a.plan.overtime[s] ?? 0, after: b.plan.overtime[s] ?? 0 })).filter(x => x.before !== x.after)
  const buyKey = (p: PlanRecord) => new Map(p.plan.purchases.map(x => [`${x.material}|${x.expedite}`, x.qty]))
  const pa = buyKey(a)
  const pb = buyKey(b)
  const purchases = [...new Set([...pa.keys(), ...pb.keys()])].map((k) => {
    const [material, exp] = k.split('|') as [string, string]
    return { material, expedite: exp === 'true', before: pa.get(k) ?? 0, after: pb.get(k) ?? 0 }
  }).filter(x => x.before !== x.after)
  const ids = [...new Set([...a.view.orders.map(o => o.id), ...b.view.orders.map(o => o.id)])]
  const orders = ids.map((id) => {
    const x = a.view.orders.find(o => o.id === id)
    const y = b.view.orders.find(o => o.id === id)
    return { order: id, before: x?.predicted ?? null, after: y?.predicted ?? null, lateBefore: x?.lateDays ?? 0, lateAfter: y?.lateDays ?? 0 }
  }).filter(o => o.before !== o.after || o.lateBefore !== o.lateAfter)
  const k = (p: PlanRecord) => p.view.kpi
  const kpi = [
    { name: 'Predicted late penalties (RM)', before: k(a).penalty, after: k(b).penalty },
    { name: 'Overtime (RM)', before: k(a).overtime, after: k(b).overtime },
    { name: 'Expedite premium (RM)', before: k(a).expedite, after: k(b).expedite },
    { name: 'Orders predicted late', before: k(a).lateOrders, after: k(b).lateOrders },
    { name: 'Orders at risk', before: k(a).atRisk, after: k(b).atRisk },
  ]
  return { before: head(a), after: head(b), kpi, runs, overtime, purchases, orders }
}
