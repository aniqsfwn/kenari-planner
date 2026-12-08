// What the planner screens show, as the server builds it for each plan version. Shared by the server and the pages.

export type Risk = 'late' | 'at_risk' | 'ok'

export interface RunView { order: string, product: string, qty: number, minutes: number, setup: number }

export interface StationView {
  id: string
  name: string
  status: 'UP' | 'DEGRADED' | 'DOWN'
  capacity: number
  lossToday: number
  overtime: number
  plannedMinutes: number
  /** First day from today with no known loss; null when it is up today. */
  returnDay: number | null
  /** Capacity (minutes, before overtime) for today and the next days. */
  next: { day: number, capacity: number, loss: number }[]
  source: { messageId: string, text: string } | null
  runs: RunView[]
}

export interface OrderView {
  id: string
  product: string
  qty: number
  due: number
  penalty: number
  rush: boolean
  received: number
  progress: { station: string, done: number }[]
  predicted: number | null
  lateDays: number
  risk: Risk
  reason: string
  today: { station: string, qty: number }[]
}

export interface MaterialView {
  material: string
  name: string
  stock: number
  /** Need per day for the next days, for known orders and for expected new orders. */
  need: number[]
  forecast: number[]
  onOrder: { po: string, supplier: string, qty: number, promised: number, expected: number, delayed: boolean, overdue: boolean }[]
  holds: { day: number, qty: number }[]
  shortDay: number | null
  shortDayAfter: number | null
  orderBy: number | null
  buys: { qty: number, supplier: string, expedite: boolean, arrival: number, premium: number, reason: string }[]
  usedBy: { order: string, qty: number }[]
  /** short: still short after today's buys and too late for a normal order to fix; watch: covered for now, a later normal order will do. */
  status: 'short' | 'watch' | 'covered' | 'ok'
}

export interface FlagView {
  item: string
  kind: 'expedite' | 'purchase' | 'overtime' | 'fact'
  title: string
  detail: string
  value: number
  status: 'pending' | 'approved' | 'rejected'
}

export interface ChangeView { kind: string, title: string, effect: string, messageId: string | null }

export interface PlanView {
  day: number
  lastDay: number
  date: string
  days: number[]
  /** Working day number to its date ("Wed 16 Dec 2026"). */
  calendar: Record<string, string>
  costSoFar: number
  kpi: { penalty: number, overtime: number, expedite: number, holding: number, lateOrders: number, atRisk: number, openOrders: number }
  rule: { name: string, label: string, tried: { rule: string, cost: number }[] }
  stations: StationView[]
  orders: OrderView[]
  materials: MaterialView[]
}

export interface Explanation {
  headline: string
  changes: ChangeView[]
  risks: string[]
  decisions: string[]
  summary: string
  summaryBy: 'ai' | 'code'
}
