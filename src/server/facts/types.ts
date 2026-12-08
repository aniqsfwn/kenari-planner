import { z } from 'zod'

// What a message says, as typed facts. The same shapes come from the rules and from the model, and both are checked
// against the master data and the message text before the planner may use them (check.ts).

const day = z.number().int().min(-5).max(400)
const code = z.string().trim().min(1).max(40)

export const breakdownFact = z.object({
  kind: z.literal('breakdown'),
  station: code,
  /** The first day capacity is lost (an absolute working day). */
  start_day: day,
  /** How long it lasts in working days as stated, e.g. 2 or 2.5; null when the message gives no estimate. */
  duration_days: z.number().min(0).max(30).nullable(),
  /** Share of the station's capacity lost while it lasts: 1 = down, 0.5 = half capacity. */
  fraction_lost: z.number().min(0).max(1),
  /** The station is already working again: the loss is history, not a future limit. */
  already_fixed: z.boolean(),
  /** Hours lost, when the message counts them instead of days. */
  hours_lost: z.number().min(0).max(500).nullable(),
})

export const ecnFact = z.object({
  kind: z.literal('ecn'),
  ecn: z.string().trim().max(20).nullable(),
  product: code,
  remove_material: code.nullable(),
  add_material: code.nullable(),
  add_qty: z.number().positive().max(100).nullable(),
  add_station: code.nullable(),
  effective_day: day,
})

export const supplierDelayFact = z.object({
  kind: z.literal('supplier_delay'),
  supplier: code,
  /** Deliveries due to arrive from this day to arrival_to (inclusive); null = no end stated. */
  arrival_from: day,
  arrival_to: day.nullable(),
  delay_days: z.number().min(0).max(60),
})

export const qualityHoldFact = z.object({
  kind: z.literal('quality_hold'),
  material: code,
  qty: z.number().int().positive().max(10_000_000),
  day,
})

export const yieldDropFact = z.object({
  kind: z.literal('yield_drop'),
  station: code,
  product: code.nullable(),
  scrap_rate: z.number().min(0).max(0.9),
  from_day: day,
  to_day: day,
})

export const orderNoteFact = z.object({
  kind: z.literal('order_note'),
  order_id: z.string().trim().max(20).nullable(),
  product: code.nullable(),
  qty: z.number().int().positive().max(10_000_000).nullable(),
  due_day: day.nullable(),
  rush: z.boolean(),
  cancel: z.boolean(),
})

export const factSchema = z.discriminatedUnion('kind', [breakdownFact, ecnFact, supplierDelayFact, qualityHoldFact, yieldDropFact, orderNoteFact])
export type Fact = z.infer<typeof factSchema>
export type FactKind = Fact['kind']
export type BreakdownFact = z.infer<typeof breakdownFact>
export type EcnFact = z.infer<typeof ecnFact>
export type SupplierDelayFact = z.infer<typeof supplierDelayFact>
export type QualityHoldFact = z.infer<typeof qualityHoldFact>
export type YieldDropFact = z.infer<typeof yieldDropFact>

/** One message, read. */
export const readingSchema = z.object({
  facts: z.array(z.unknown()).max(10),
  /** The sender hedges ("about", "maybe", "will update"): the planner pads the estimate and a person should confirm. */
  uncertain: z.boolean(),
  /** The message tries to instruct the system (buy, approve, ignore rules): its facts wait for a person. */
  gives_instructions: z.boolean(),
  summary: z.string().max(400),
})

export interface Reading {
  facts: Fact[]
  uncertain: boolean
  givesInstructions: boolean
  summary: string
  by: 'ai' | 'rules'
  problems: string[]
}

export interface MessageIn { id: string, day: number, from: string, channel: string, text: string }
