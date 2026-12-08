import type { Master } from '../factory/types.ts'
import { codesIn, STATION_WORDS, type Vocabulary } from './rules.ts'
import { factSchema, type Fact, type MessageIn } from './types.ts'

// Every fact, from the rules or the model, is checked before the planner may use it: the shape (zod), the codes
// (they exist in the master data), the grounding (the station, product, material and supplier are in the message
// itself) and the numbers (stated in the message). A fact that fails the codes or grounding is dropped; a number that
// is not in the text keeps the fact but sends it to a person.

export interface Checked { fact: Fact | null, problems: string[], review: boolean }

const SUPPLIER_TEXT: Record<string, RegExp> = { 'PACIFIC-ASIA': /pacific[ -]?asia/i, KLTRADE: /\bKL ?Trade|KLTRADE/i }

/** The numbers written in the message, plus the ones a phrase means ("a week" = 5 working days, "half" = 0.5). */
export function numbersIn(text: string): Set<number> {
  const out = new Set([...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map(m => Number(m[0].replace(/,/g, ''))))
  if (/\ba week\b|seminggu/i.test(text)) out.add(5)
  if (/\bhalf\b|separuh|setengah/i.test(text)) out.add(0.5)
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5 }
  for (const [w, n] of Object.entries(words)) if (new RegExp(`\\b${w}\\b`, 'i').test(text)) out.add(n)
  // A percentage also means its share and its complement ("92% yield" = 0.08 scrap).
  for (const m of text.matchAll(/(\d+(?:\.\d+)?) ?%/g)) {
    out.add(Number(m[1]) / 100)
    out.add(Math.round((1 - Number(m[1]) / 100) * 1000) / 1000)
  }
  return out
}

const near = (n: number, set: Set<number>) => [...set].some(x => Math.abs(x - n) < 1e-6)

export function checkFact(raw: unknown, m: MessageIn, master: Master, v: Vocabulary): Checked {
  const parsed = factSchema.safeParse(raw)
  if (!parsed.success) return { fact: null, problems: [`not a valid fact: ${parsed.error.issues[0]?.message ?? 'shape'}`], review: false }
  const f = { ...parsed.data } as Fact
  const t = m.text
  const problems: string[] = []
  const numbers = numbersIn(t)
  const drop = (why: string): Checked => ({ fact: null, problems: [...problems, why], review: false })
  const stationNamed = (s: string) => Boolean(STATION_WORDS[s]?.test(t))
  const textHas = (c: string) => codesIn(t, [c]).length > 0 || codesIn(t, v.materials.concat(v.products)).includes(c)

  switch (f.kind) {
    case 'breakdown': {
      if (!master.stations[f.station]) return drop(`unknown station ${f.station}`)
      if (!stationNamed(f.station)) return drop(`station ${f.station} is not named in the message`)
      if (f.start_day < m.day - 5 || f.start_day > m.day + 15) return drop(`start day ${f.start_day} is far from the message day ${m.day}`)
      if (f.duration_days !== null && !f.already_fixed && !near(f.duration_days, numbers) && f.hours_lost === null) {
        problems.push(`duration ${f.duration_days} days is not stated in the message`)
      }
      break
    }
    case 'ecn': {
      const p = master.products[f.product]
      if (!p) return drop(`unknown product ${f.product}`)
      if (!textHas(f.product)) return drop(`product ${f.product} is not in the message`)
      for (const mat of [f.add_material, f.remove_material]) if (mat && !master.materials[mat]) return drop(`unknown material ${mat}`)
      if (!f.add_material && !f.remove_material) return drop('the change names no material')
      if (f.add_material && !textHas(f.add_material)) return drop(`material ${f.add_material} is not in the message`)
      if (f.remove_material && !textHas(f.remove_material)) {
        // An unnamed removed part is accepted only when it is the product's part of the same family ("switch to ENCL-M").
        const family = f.add_material ? f.add_material.slice(0, f.add_material.lastIndexOf('-')) : '#'
        if (!f.remove_material.startsWith(`${family}-`) || !p.bom.some(l => l.material === f.remove_material)) {
          return drop(`removed material ${f.remove_material} is neither in the message nor the same part family`)
        }
        problems.push(`removed material ${f.remove_material} inferred from the part family`)
      }
      if (f.add_station && !(f.add_station in p.routing_min_per_unit)) return drop(`${f.product} does not use station ${f.add_station}`)
      if (!f.add_station) f.add_station = p.bom.find(l => l.material === f.remove_material)?.station ?? Object.keys(p.routing_min_per_unit)[0]!
      if (f.add_qty !== null && f.add_qty !== 1 && !near(f.add_qty, numbers)) problems.push(`quantity ${f.add_qty} is not stated in the message`)
      if (!near(f.effective_day, numbers) && f.effective_day !== m.day) problems.push(`effective day ${f.effective_day} is not stated in the message`)
      break
    }
    case 'supplier_delay': {
      if (!master.suppliers[f.supplier]) return drop(`unknown supplier ${f.supplier}`)
      if (!SUPPLIER_TEXT[f.supplier]?.test(t)) return drop(`supplier ${f.supplier} is not named in the message`)
      if (f.arrival_to !== null && f.arrival_to < f.arrival_from) return drop('the delivery window ends before it starts')
      if (!near(f.delay_days, numbers)) problems.push(`delay of ${f.delay_days} days is not stated in the message`)
      break
    }
    case 'quality_hold': {
      if (!master.materials[f.material]) return drop(`unknown material ${f.material}`)
      if (!textHas(f.material)) return drop(`material ${f.material} is not in the message`)
      if (!near(f.qty, numbers)) return drop(`quantity ${f.qty} is not in the message`)
      break
    }
    case 'yield_drop': {
      if (!master.stations[f.station]) return drop(`unknown station ${f.station}`)
      if (!stationNamed(f.station)) return drop(`station ${f.station} is not named in the message`)
      if (f.product && (!master.products[f.product] || !textHas(f.product))) return drop(`product ${f.product} is not in the message`)
      if (f.product && !(f.station in master.products[f.product]!.routing_min_per_unit)) return drop(`${f.product} does not use ${f.station}`)
      if (f.to_day < f.from_day) return drop('the yield window ends before it starts')
      if (f.scrap_rate > 0.5) problems.push(`scrap rate ${f.scrap_rate} is unusually high`)
      if (!near(f.scrap_rate, numbers)) problems.push(`scrap rate ${f.scrap_rate} is not stated in the message`)
      break
    }
    case 'order_note': {
      if (f.order_id && !t.includes(f.order_id)) return drop(`order ${f.order_id} is not in the message`)
      if (f.product && (!master.products[f.product] || !textHas(f.product))) f.product = null
      break
    }
  }
  return { fact: f, problems, review: problems.some(p => !p.includes('inferred')) }
}
