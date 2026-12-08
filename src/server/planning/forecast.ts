import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// What 60 days of history say about the future: how much of each product customers order per day (for orders not
// received yet) and how late each supplier really delivers compared with its promise (for purchase timing).

export interface History {
  /** Units ordered per working day, by product. */
  demandPerDay: Record<string, number>
  /** Usual days between an order arriving and its due day. */
  leadDays: number
  /** Days late, by supplier: the share of deliveries at each delay, its mean and the 80th percentile used as padding. */
  suppliers: Record<string, { samples: number, meanDelay: number, p80Delay: number, onTimeShare: number }>
  /** Station downtime hours per day, from the maintenance log (shown with the station status). */
  downtimeHoursPerDay: Record<string, number>
}

function rows(path: string): Record<string, string>[] {
  if (!existsSync(path)) return []
  const [head, ...lines] = readFileSync(path, 'utf8').trim().split(/\r?\n/)
  const cols = head!.split(',')
  return lines.map(l => Object.fromEntries(l.split(',').map((v, i) => [cols[i]!, v.trim()])))
}

const percentile = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! : 0
}

export const EMPTY_HISTORY: History = { demandPerDay: {}, leadDays: 7, suppliers: {}, downtimeHoursPerDay: {} }

export function loadHistory(dir: string): History {
  const orders = rows(join(dir, 'orders_history.csv'))
  const supply = rows(join(dir, 'supplier_history.csv'))
  const maintenance = rows(join(dir, 'maintenance_history.csv'))
  if (!orders.length && !supply.length) return EMPTY_HISTORY
  const days = new Set(orders.map(r => r.order_day)).size || 1
  const span = orders.length ? Math.max(...orders.map(r => Number(r.order_day))) - Math.min(...orders.map(r => Number(r.order_day))) + 1 : days
  const demandPerDay: Record<string, number> = {}
  for (const r of orders) demandPerDay[r.product!] = (demandPerDay[r.product!] ?? 0) + Number(r.qty) / span
  const suppliers: History['suppliers'] = {}
  const bySupplier = new Map<string, number[]>()
  for (const r of supply) bySupplier.set(r.supplier!, [...(bySupplier.get(r.supplier!) ?? []), Number(r.actual_lead_days) - Number(r.promised_lead_days)])
  for (const [s, delays] of bySupplier) {
    suppliers[s] = { samples: delays.length, meanDelay: delays.reduce((a, b) => a + b, 0) / delays.length, p80Delay: percentile(delays, 0.8),
      onTimeShare: delays.filter(d => d <= 0).length / delays.length }
  }
  const downtime: Record<string, number> = {}
  const mspan = maintenance.length ? Math.max(1, -Math.min(...maintenance.map(r => Number(r.day))) + 1) : 1
  for (const r of maintenance) downtime[r.station!] = (downtime[r.station!] ?? 0) + Number(r.downtime_hours) / mspan
  const leads = orders.map(r => Number(r.requested_lead_days)).filter(Number.isFinite)
  return { demandPerDay, leadDays: leads.length ? percentile(leads, 0.5) : 7, suppliers, downtimeHoursPerDay: downtime }
}
