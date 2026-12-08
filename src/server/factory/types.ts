// The simulator's API as it answers: field names are kept exactly as the simulator sends them.

export interface StationMaster { name: string, capacity_min_per_day: number, setup_min: number }
export interface BomLine { material: string, qty: number, station: string }
export interface ProductMaster { name: string, routing_min_per_unit: Record<string, number>, bom: BomLine[] }
export interface SupplierOption { supplier: string, lead_days: number, moq: number, order_multiple: number, price_factor: number }
export interface MaterialMaster { name: string, unit_cost: number, supplier_options: SupplierOption[] }

export interface Master {
  stations: Record<string, StationMaster>
  overtime: { max_min_per_station_per_day: number, cost_per_min: number }
  products: Record<string, ProductMaster>
  materials: Record<string, MaterialMaster>
  suppliers: Record<string, string>
  expedite: { lead_days: number, price_factor: number }
  costs: { holding_rate_per_day: number }
  calendar: Record<string, string>
}

export interface InboxMessage { id: string, day: number, from_: string, channel: string, text: string }
export interface OpenOrder { id: string, product: string, qty: number, due: number, penalty_per_day: number, rush: boolean, received_day: number,
  wip: Record<string, number> }
export interface PurchaseOrder { id: string, material: string, supplier: string, qty: number, ordered_day: number, promised_arrival: number }
export type StationState = 'UP' | 'DEGRADED' | 'DOWN'

export interface Clock { mode: 'manual' | 'auto', paused: boolean, day: number, last_day: number, finished: boolean, day_seconds: number,
  seconds_left_in_day: number | null, plan_submitted_today: boolean }

export interface Briefing {
  day: number
  last_day: number
  finished: boolean
  inbox: InboxMessage[]
  orders: OpenOrder[]
  stock: Record<string, number>
  purchase_orders: PurchaseOrder[]
  station_status: Record<string, StationState>
  last_product_on_station: Record<string, string | null>
  cost_so_far: number
  clock?: Clock
}

export interface PlanRun { order: string, station: string, qty: number }
export interface PlanPurchase { material: string, supplier: string, qty: number, expedite: boolean }
export interface FactoryPlan { day: number, runs: PlanRun[], overtime: Record<string, number>, purchases: PlanPurchase[] }

export interface RunOutcome { order: string, station: string, requested: number, done: number, limited_by: string | null, scrapped?: number }
export interface PlanOutcome {
  day: number
  runs: RunOutcome[]
  purchases: { po: string, material: string, supplier: string, qty: number, arrival_day: number, expedite: boolean }[]
  warnings: string[]
  capacity_used: Record<string, { used: number, capacity: number }>
  arrivals?: { po: string, material: string, qty: number }[]
  holds?: { material: string, qty: number }[]
  cost_so_far?: number
  error?: string
}

export interface Report {
  scenario: string
  day: number
  total_cost: number
  cost: Record<string, number>
  kpi: Record<string, number>
}
