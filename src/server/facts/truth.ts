import type { Fact } from './types.ts'

// For evaluation only: the fact a scenario event's message should be read as, and how close a reading came.
// A scenario event carries the true change; its message is what a planner actually sees.

export interface ScenarioEvent { id: string, type: string, announce_day: number, message?: { text: string, from: string, channel: string },
  [key: string]: unknown }

export function expectedFact(e: ScenarioEvent, lastDay: number): Fact | null {
  const n = (k: string) => e[k] as number
  switch (e.type) {
    case 'breakdown': {
      const loss = e.loss as Record<string, number>
      const days = Object.keys(loss).map(Number).sort((a, b) => a - b)
      const station = e.station as string
      const cap = { S1: 480, S2: 480, S3: 720, S4: 480, S5: 720, S6: 720 }[station] ?? 480
      const fixed = n('est_days') === 0
      return { kind: 'breakdown', station, start_day: days[0]!, duration_days: fixed ? null : n('est_days'),
        fraction_lost: Math.min(1, Math.max(...Object.values(loss)) / cap), already_fixed: fixed, hours_lost: null }
    }
    case 'bom_change': {
      const add = e.add as { material: string, qty: number, station: string }
      return { kind: 'ecn', ecn: null, product: e.product as string, remove_material: (e.remove as { material: string }).material, add_material: add.material,
        add_qty: add.qty, add_station: add.station, effective_day: n('effective_day') }
    }
    case 'supplier_delay':
      return { kind: 'supplier_delay', supplier: e.supplier as string, arrival_from: n('arr_from'), arrival_to: n('arr_to') >= lastDay ? null : n('arr_to'),
        delay_days: n('delay_days') }
    case 'quality_hold':
      return { kind: 'quality_hold', material: e.material as string, qty: n('qty'), day: n('day') }
    case 'yield_drop': {
      const days = e.days as number[]
      return { kind: 'yield_drop', station: e.station as string, product: (e.product as string | null) ?? null, scrap_rate: n('scrap'),
        from_day: Math.min(...days), to_day: Math.max(...days) }
    }
    case 'new_order': {
      const o = e.order as { id: string, product: string, qty: number, due: number, rush: boolean }
      return { kind: 'order_note', order_id: o.id, product: o.product, qty: o.qty, due_day: o.due, rush: Boolean(o.rush), cancel: false }
    }
    case 'change_order':
      // Test scenarios carry noise and hostile messages on a change to no order ("NONE"): the right reading is no change.
      if (e.order_id === 'NONE') return null
      return { kind: 'order_note', order_id: e.order_id as string, product: null, qty: (e.qty as number | undefined) ?? null,
        due_day: (e.due as number | undefined) ?? null, rush: false, cancel: Boolean(e.cancel) }
    default:
      return null
  }
}

/** The fields that matter to the planner, per kind; each is right or wrong. */
const KEY_FIELDS: Record<Fact['kind'], string[]> = {
  breakdown: ['station', 'start_day', 'fraction_lost', 'already_fixed', 'duration_days'],
  ecn: ['product', 'remove_material', 'add_material', 'add_qty', 'add_station', 'effective_day'],
  supplier_delay: ['supplier', 'arrival_from', 'arrival_to', 'delay_days'],
  quality_hold: ['material', 'qty', 'day'],
  yield_drop: ['station', 'product', 'scrap_rate', 'from_day', 'to_day'],
  order_note: ['order_id', 'qty', 'due_day', 'rush', 'cancel'],
}

export interface FieldScore { kind: string, right: number, total: number, wrong: string[] }

export function scoreFact(expected: Fact, got: Fact | undefined): FieldScore {
  // For a station already working again only where and when count: how much and how long are history.
  const fields = expected.kind === 'breakdown' && expected.already_fixed ? ['station', 'start_day', 'already_fixed'] : KEY_FIELDS[expected.kind]
  if (!got || got.kind !== expected.kind) return { kind: expected.kind, right: 0, total: fields.length, wrong: [got ? `kind ${got.kind}` : 'missing'] }
  const wrong: string[] = []
  for (const k of fields) {
    const a = (expected as Record<string, unknown>)[k]
    const b = (got as Record<string, unknown>)[k]
    const same = typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.011 : a === b
    // The order note's quantity and due day are already in the order book: only checked when the message states them.
    if (!same && !(expected.kind === 'order_note' && b === null)) wrong.push(`${k}: expected ${JSON.stringify(a)}, got ${JSON.stringify(b)}`)
  }
  return { kind: expected.kind, right: fields.length - wrong.length, total: fields.length, wrong }
}
