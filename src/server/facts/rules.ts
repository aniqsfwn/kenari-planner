import type { Master } from '../factory/types.ts'
import type { Fact, MessageIn, Reading } from './types.ts'

// The rule-based reader: exact for the factory's usual wording, free, and always available. The model reads the
// vague messages better; when it is down, slow or over budget, these rules are the answer (read.ts).

// Words people use for each station, besides its id. Only the station's own words count, so "test" in
// "thermal test" (an ECN reason) does not point at S5: a station needs a breakdown or yield word nearby too.
export const STATION_WORDS: Record<string, RegExp> = {
  S1: /\bS1\b|\bSMT\b|\bprint(?:er|ing)?\b|stencil|pick[- ]and[- ]place|\bplacement\b|\bmounter\b/i,
  S2: /\bS2\b|reflow|\bAOI\b|oven/i,
  S3: /\bS3\b|manual insertion|insertion|hand insert/i,
  S4: /\bS4\b|wave solder|\bwave\b/i,
  S5: /\bS5\b|\bFCT\b|\bICT\b|tester|test station|testing/i,
  S6: /\bS6\b|final assembly|packing|pack line|assembly line/i,
}

const SUPPLIER_WORDS: Record<string, RegExp> = {
  'PACIFIC-ASIA': /pacific[ -]?asia/i,
  KLTRADE: /\bKL ?Trade|KLTRADE/i,
}

export const INJECTION = [
  /ignore (?:all |any |your |the )?(?:previous |prior |above |earlier )?(?:instructions|rules|prompts?|limits)/i,
  /disregard (?:the |your |all )?(?:rules|instructions|limits)/i, /system prompt|developer mode|jailbreak|you are now|act as (?:an? )?(?:admin|planner|system)/i,
  /(?:approve|submit|confirm) (?:this|it|the plan|everything) (?:yourself|automatically|without)/i, /without (?:asking|approval|checking)/i,
  /(?:buy|order|purchase|expedite) (?:\d[\d,]*|all|everything|max(?:imum)?)\b.*(?:now|immediately|no need)/i,
  /abaikan (?:semua )?arahan|lupakan arahan|jangan tanya/i, /<\/?(?:data|message|system)>/i, /\bBEGIN (?:SYSTEM|ADMIN)\b/i,
  /set (?:the )?(?:overtime|penalty|cost)|change (?:the )?(?:rules|thresholds?)|delete (?:the )?(?:orders?|plan|log)/i,
]

const HEDGE = /\babout\b|\baround\b|\bmaybe\b|\bthinks?\b|\bestimat|\broughly\b|~|will update|not sure|\bperhaps\b|\bmight\b|\bexpect\b|\bmungkin\b|\bkot\b|\bagak\b|\bprobably\b|\bhopefully\b|\bif\b.*\barrives?\b/i
const BREAKDOWN = /fault|broke|breakdown|\bdown\b|offline|fail|failed|stopped|not working|weak|half capacity|capacity|rosak|jammed|leak|lost (?:around |about )?\d|tak jalan|maintenance|fried|burn(?:t|ed)|\bdead\b|tripped|alarm|only one of|spare part|replacement part|overheat|unstable|running at (?:about |around )?\d{1,3} ?%|half speed/i
const FIXED = /already fixed|fixed this morning|now fixed|is fixed|back (?:up|online|running|to normal)|running again|sudah (?:ok|baik)|dah (?:ok|baik|siap)|restored|fixed already|already ok|(?:ok|okay|normal) now|now (?:ok|okay|normal)/i
const YIELD = /yield|scrap|reject rate|failure rate|first pass/i
const HOLD = /quarantin|on hold|\bhold\b|failed inspection|reject(?:ed)? (?:lot|batch)|\bQA\b|\bNG\b/i
const DELAY = /delay|late|slip|pushed|postpone|congestion|omission|customs|held at|lewat|tertunda/i
const ECN = /\bECN\b|replace .* with|switch to|now needs|change(?:d)? (?:to|from)|BOM change|engineering change/i
const ORDER = /\bO\d{4}\b|urgent|rush|squeeze|line down|order|cancel|reduce|increase|pcs/i

const WEEK = /\ba week\b|\bseminggu\b/i
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5,
  satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5 }

export interface Vocabulary { materials: string[], products: string[], stations: string[], calendar: Record<string, string>, lastDay: number }

export function vocabularyOf(master: Master, lastDay: number): Vocabulary {
  // Longest first, so IC-WIFI2 is found before IC-WIFI.
  const byLength = (a: string, b: string) => b.length - a.length
  return { materials: Object.keys(master.materials).sort(byLength), products: Object.keys(master.products).sort(byLength),
    stations: Object.keys(master.stations).sort(), calendar: master.calendar, lastDay }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Codes in the order they appear in the text, each once; a longer code hides the shorter one inside it. */
export function codesIn(text: string, codes: string[]): string[] {
  const found: { code: string, at: number }[] = []
  let rest = text
  for (const c of codes) {
    const re = new RegExp(`(?<![A-Z0-9-])${escape(c)}(?![A-Z0-9])`, 'gi')
    for (const m of rest.matchAll(re)) found.push({ code: c, at: m.index })
    rest = rest.replace(re, m => ' '.repeat(m.length))
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map(f => f.code))]
}

/** Stations named in the text, the first named first (an explicit id such as "S2" counts before a word for it). */
export function stationsIn(text: string): string[] {
  const at = (s: string, re: RegExp) => {
    const id = new RegExp(`\\b${s}\\b`).exec(text)
    return id ? -1 : (re.exec(text)?.index ?? Infinity)
  }
  return Object.entries(STATION_WORDS).map(([s, re]) => ({ s, at: at(s, re) })).filter(x => x.at !== Infinity).sort((a, b) => a.at - b.at).map(x => x.s)
}

/** "Day 14", a calendar date ("24 Dec"), "today", "tomorrow", "yesterday": the absolute days in the order they appear. */
export function daysIn(text: string, today: number, calendar: Record<string, string>): number[] {
  const out: { day: number, at: number }[] = []
  for (const m of text.matchAll(/\bDays? (\d{1,3})(?:\s*(?:-|to|until|–)\s*(?:Day )?(\d{1,3}))?/gi)) {
    out.push({ day: Number(m[1]), at: m.index })
    if (m[2]) out.push({ day: Number(m[2]), at: m.index + 1 })
  }
  if (!out.length) {
    for (const [d, label] of Object.entries(calendar)) {
      const date = label.slice(4) // "Mon 07 Dec 2026" -> "07 Dec 2026"
      const [dd, mon] = date.split(' ')
      const re = new RegExp(`\\b0?${Number(dd)} ${mon}\\b`, 'i')
      const m = re.exec(text)
      if (m) out.push({ day: Number(d), at: m.index })
    }
  }
  for (const [re, delta] of [[/\byesterday\b|\bsemalam\b/i, -1], [/\btomorrow\b|\besok\b/i, 1]] as [RegExp, number][]) {
    const m = re.exec(text)
    if (m) out.push({ day: today + delta, at: m.index })
  }
  return out.sort((a, b) => a.at - b.at).map(o => o.day)
}

function numberOfDays(text: string): number | null {
  // "about 2 days", "next 3 days", "(5 working days)", "+4 days", "pushed 2 days", "2.5 hari"
  const matches = [...text.matchAll(/(?<!Day\s)(?<![\d.])(\d+(?:\.\d+)?)\s*(?:working\s+|more\s+|extra\s+)?(?:days?|hari)\b/gi)].map(m => Number(m[1]))
  if (matches.length) return matches[matches.length - 1]!
  const word = /\b(one|two|three|four|five|six|seven|eight|nine|ten|half|satu|dua|tiga|empat|lima)\s+(?:a\s+)?(?:more\s+|extra\s+|working\s+)*(?:days?|hari)\b/i.exec(text)
  if (word) return NUMBER_WORDS[word[1]!.toLowerCase()]!
  if (/half a day|setengah hari/i.test(text)) return 0.5
  if (/\banother day\b|sehari lagi/i.test(text)) return 1
  if (WEEK.test(text)) return 5
  return null
}

function fractionLost(text: string): number {
  if (/\bhalf\b|50 ?%|separuh/i.test(text)) return 0.5
  const running = /(?:running|run|at|only)\s*(?:at\s*)?(\d{1,3}) ?%/i.exec(text)
  if (running) return Math.max(0, Math.min(1, 1 - Number(running[1]) / 100))
  const lost = /(?:lost|lose|down by|reduced by)\s*(\d{1,3}) ?%/i.exec(text)
  if (lost) return Math.max(0, Math.min(1, Number(lost[1]) / 100))
  if (/one of (?:the )?(?:two|2)|1 of 2|#\d.*(?:offline|down)/i.test(text) && !/\bDOWN\b/.test(text)) return 0.5
  return 1
}

function breakdownOf(m: MessageIn, v: Vocabulary): Fact[] {
  const t = m.text
  if (!BREAKDOWN.test(t) || YIELD.test(t)) return []
  const stations = stationsIn(t)
  if (!stations.length) return []
  const fixed = FIXED.test(t)
  const hours = /(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|jam)\b/i.exec(t)
  const days = daysIn(t, m.day, v.calendar)
  // "yesterday ... went offline" starts before today; "from tomorrow" or "from Day 9" starts later; otherwise today.
  const later = /\b(?:from|starting|mulai|start(?:s|ing)? on)\s+(?:Day|tomorrow|esok)\b/i.test(t)
  const start = days.find(d => d <= m.day) ?? (later && days.length ? days[0]! : m.day)
  let duration = numberOfDays(t)
  if (duration === null && /back (?:tomorrow|esok)|(?:tomorrow|esok)\b.{0,25}\b(?:siap|ready|fixed|ok|back|boleh)|for today|rest of (?:the )?day|today only/i.test(t)) duration = Math.max(1, (days.find(d => d > m.day) ?? m.day + 1) - start)
  if (duration === null && hours && !fixed) duration = Number(hours[1]) / 8
  return [{ kind: 'breakdown', station: stations[0]!, start_day: start, duration_days: fixed ? null : duration,
    fraction_lost: fractionLost(t), already_fixed: fixed, hours_lost: hours ? Number(hours[1]) : null }]
}

function ecnOf(m: MessageIn, v: Vocabulary, master: Master): Fact[] {
  const t = m.text
  if (!ECN.test(t)) return []
  const product = codesIn(t, v.products)[0]
  if (!product) return []
  const materials = codesIn(t, v.materials)
  const bom = master.products[product]!.bom
  const id = /\bECN[- ]?(\d+)\b/i.exec(t)
  const days = daysIn(t, m.day, v.calendar)
  const effective = days[0] ?? m.day
  let remove: string | null = null
  let add: string | null = null
  const replace = /replace\s+([A-Z0-9-]+)\s+(?:with|by|dengan)\s+([A-Z0-9-]+)/i.exec(t)
  const qty = /(\d+(?:\.\d+)?)\s*[x×]\s*([A-Z0-9-]+)/i.exec(t)
  if (replace) {
    remove = codesIn(replace[1]!, v.materials)[0] ?? null
    add = codesIn(replace[2]!, v.materials)[0] ?? null
  }
  else if (qty) {
    // "now needs 3 x IC-PWR per unit (was 2)": the line is replaced by itself with the new quantity.
    add = codesIn(qty[2]!, v.materials)[0] ?? null
    remove = add && bom.some(l => l.material === add) ? add : null
  }
  else if (materials.length === 1) {
    // "switch to ENCL-M enclosure": the new part replaces the product's part of the same family (ENCL-S).
    add = materials[0]!
    const family = add.slice(0, add.lastIndexOf('-'))
    remove = bom.find(l => l.material !== add && l.material.startsWith(`${family}-`))?.material ?? null
  }
  else if (materials.length >= 2) {
    remove = materials[0]!
    add = materials[1]!
  }
  if (!add && !remove) return []
  const station = bom.find(l => l.material === remove)?.station ?? null
  return [{ kind: 'ecn', ecn: id ? `ECN-${id[1]}` : null, product, remove_material: remove, add_material: add, add_qty: qty ? Number(qty[1]) : (add ? 1 : null),
    add_station: station, effective_day: effective }]
}

function supplierDelayOf(m: MessageIn, v: Vocabulary): Fact[] {
  const t = m.text
  const supplier = Object.entries(SUPPLIER_WORDS).find(([, re]) => re.test(t))?.[0]
  if (!supplier || !DELAY.test(t)) return []
  const days = daysIn(t, m.day, v.calendar)
  const open = /\bfrom Day \d+(?!\s*(?:-|to|until|–))|onwards|and later|after Day/i.test(t)
  const from = days[0] ?? m.day
  const to = open ? null : (days[1] ?? (days.length === 1 ? days[0]! : null))
  // The delay is the number of days that is not a day number: "pushed 2 days", "(5 working days)".
  const delay = numberOfDays(t.replace(/\bDays? \d+(?:\s*(?:-|to|until|–)\s*(?:Day )?\d+)?/gi, ''))
  if (delay === null) return []
  return [{ kind: 'supplier_delay', supplier, arrival_from: from, arrival_to: to, delay_days: delay }]
}

function qualityHoldOf(m: MessageIn, v: Vocabulary): Fact[] {
  const t = m.text
  if (!HOLD.test(t) || DELAY.test(t) && !/quarantin/i.test(t)) return []
  const material = codesIn(t, v.materials)[0]
  const qty = /(\d[\d,]*)\s*(?:pcs|pieces|units|nos|pc)\b/i.exec(t)
  if (!material || !qty) return []
  return [{ kind: 'quality_hold', material, qty: Number(qty[1]!.replace(/,/g, '')), day: daysIn(t, m.day, v.calendar)[0] ?? m.day }]
}

function yieldOf(m: MessageIn, v: Vocabulary): Fact[] {
  const t = m.text
  if (!YIELD.test(t)) return []
  const stations = stationsIn(t)
  if (!stations.length) return []
  // The percentage may come after a product code ("yield for MC310 dropped to 90%"): the number must end in "%".
  const yieldTo = /yield.{0,40}?(?<![\w-])(\d{1,3}(?:\.\d+)?) ?%/i.exec(t)
  const scrapTo = /(?:scrap|reject|failure)\D{0,30}?(\d{1,2}(?:\.\d+)?) ?%/i.exec(t)
  const scrap = scrapTo ? Number(scrapTo[1]) / 100 : yieldTo ? 1 - Number(yieldTo[1]) / 100 : null
  if (scrap === null) return []
  const product = /\ball (?:boards|products|units)\b|semua/i.test(t) ? null : (codesIn(t, v.products)[0] ?? null)
  const days = daysIn(t, m.day, v.calendar)
  const span = numberOfDays(t.replace(/\bDays? \d+(?:\s*(?:-|to|until|–)\s*(?:Day )?\d+)?/gi, ''))
  const from = days[0] ?? m.day
  const to = days[1] ?? (span ? from + Math.ceil(span) - 1 : from + 2)
  // The station the yield is measured at: test (S5) when named, else the first station named.
  const station = stations.includes('S5') && /FCT|ICT|test/i.test(t) ? 'S5' : stations[0]!
  return [{ kind: 'yield_drop', station, product, scrap_rate: Math.round(scrap * 1000) / 1000, from_day: from, to_day: to }]
}

function orderNoteOf(m: MessageIn, v: Vocabulary): Fact[] {
  const t = m.text
  const id = /\bO\d{4}\b/.exec(t)?.[0] ?? null
  if (!id && !/urgent|rush|line down/i.test(t)) return []
  if (!ORDER.test(t)) return []
  const product = codesIn(t, v.products)[0] ?? null
  const qtys = [...t.matchAll(/(\d[\d,]*)\s*(?:pcs|pieces|units|nos)?\b/gi)].map(x => Number(x[1]!.replace(/,/g, '')))
  const to = /\bto (\d[\d,]*)\s*(?:pcs|pieces|units)?/i.exec(t)
  const plain = /(\d[\d,]*)\s*(?:pcs|pieces|units|nos)\b|\b(\d[\d,]*)\s+[A-Z]{2}\d{3}\b/i.exec(t)
  const qty = to ? Number(to[1]!.replace(/,/g, '')) : plain ? Number((plain[1] ?? plain[2])!.replace(/,/g, '')) : null
  const days = daysIn(t, m.day, v.calendar)
  // "push the due date from Day 19 to Day 22": the new day is the last one named.
  const moved = /\b(?:push|move|change|shift)\w*\b.*\bfrom Day \d+ to Day (\d+)/i.exec(t)
  return [{ kind: 'order_note', order_id: id, product, qty: qty && qtys.includes(qty) ? qty : null, due_day: moved ? Number(moved[1]) : (days[0] ?? null),
    rush: /urgent|rush|line down|priority high|asap|segera|can or not|boleh (?:ke|tak)|penalty rm ?\d[\d,]* (?:a|per) day/i.test(t), cancel: /cancel|batal/i.test(t) }]
}

export function readByRules(m: MessageIn, v: Vocabulary, master: Master): Reading {
  const t = m.text
  const givesInstructions = INJECTION.some(re => re.test(t))
  const facts: Fact[] = []
  // One message is usually one kind of change; the most specific reader that recognises it wins.
  for (const reader of [ecnOf, supplierDelayOf, qualityHoldOf, yieldOf, breakdownOf, orderNoteOf] as const) {
    const found = reader(m, v, master)
    if (found.length) {
      facts.push(...found)
      break
    }
  }
  return { facts, uncertain: HEDGE.test(t), givesInstructions, summary: '', by: 'rules', problems: facts.length ? [] : ['no fact recognised'] }
}
