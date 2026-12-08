import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { cachedReply, fill, loadPrompt, recordCall, withRetry, type ChatModel } from '../ai/models.ts'
import type { Master } from '../factory/types.ts'
import { checkFact } from './check.ts'
import { readByRules, type Vocabulary } from './rules.ts'
import { readingSchema, type Fact, type MessageIn, type Reading } from './types.ts'

// Reads one message: the rules first (instant, always there), then the model (better with vague or new wording).
// Both outputs go through the same checks. The model's "gives instructions" flag can only add caution.

export const FACTS_PROMPT = 'facts_v2'

export interface ReadDeps { db: DatabaseSync | null, models: ChatModel[], promptDir: string, timeoutMs: number, overBudget?: () => boolean }

const KEY_FIELDS: Record<Fact['kind'], string[]> = {
  breakdown: ['station', 'start_day', 'duration_days', 'fraction_lost', 'already_fixed'],
  ecn: ['product', 'remove_material', 'add_material', 'add_qty', 'effective_day'],
  supplier_delay: ['supplier', 'arrival_from', 'arrival_to', 'delay_days'],
  quality_hold: ['material', 'qty', 'day'],
  yield_drop: ['station', 'product', 'scrap_rate', 'from_day', 'to_day'],
  order_note: ['order_id', 'rush', 'cancel'],
}

/** The fields on which two readings of the same kind disagree. */
export function disagreement(a: Fact, b: Fact): string[] {
  if (a.kind !== b.kind) return ['kind']
  return KEY_FIELDS[a.kind].filter((k) => {
    const x = (a as Record<string, unknown>)[k]
    const y = (b as Record<string, unknown>)[k]
    return typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) > 0.011 : x !== y
  })
}

function promptValues(m: MessageIn, master: Master, v: Vocabulary) {
  const days = Object.entries(master.calendar).filter(([d]) => Number(d) >= m.day - 3 && Number(d) <= m.day + 25)
  return {
    today: m.day, day: m.day, sender: m.from, channel: m.channel, message: m.text.slice(0, 1500),
    stations: Object.entries(master.stations).map(([id, s]) => `${id}: ${s.name}`).join('; '),
    products: Object.entries(master.products).map(([id, p]) => `${id} (${p.name})`).join(', '),
    materials: v.materials.slice().sort().join(', '),
    calendar: days.map(([d, label]) => `day ${d} = ${label}`).join('; '),
  }
}

export interface ReadResult extends Reading {
  /** Facts with the checks' notes; review = a person should look before relying on it. */
  checked: { fact: Fact, source: 'ai' | 'rules', problems: string[], review: boolean }[]
  aiSeconds: number | null
}

export async function readMessage(m: MessageIn, master: Master, v: Vocabulary, deps: ReadDeps): Promise<ReadResult> {
  const rules = readByRules(m, v, master)
  const ruleFacts = rules.facts.map(f => ({ ...checkFact(f, m, master, v), source: 'rules' as const })).filter(c => c.fact)
  const fallback = (problems: string[], aiSeconds: number | null = null): ReadResult => ({ ...rules, problems: [...rules.problems, ...problems],
    checked: ruleFacts.map(c => ({ fact: c.fact!, source: 'rules' as const, problems: c.problems, review: c.review })), aiSeconds })
  if (!deps.models.length) return fallback([])
  if (deps.overBudget?.()) return fallback(['the daily AI budget is used up: read by the rules'])

  const prompt = loadPrompt(deps.promptDir, FACTS_PROMPT)
  const input = fill(prompt.user, promptValues(m, master, v))
  const system = fill(prompt.system, promptValues(m, master, v))
  const cacheKey = createHash('sha256').update(`${prompt.version}\n${system}\n${input}`).digest('hex')
  const started = performance.now()
  let text = deps.db ? cachedReply(deps.db, cacheKey) : null
  let by: string | null = text ? 'cache' : null
  const problems: string[] = []
  if (!text) {
    for (const model of deps.models) {
      const t0 = performance.now()
      try {
        const reply = await withRetry(() => model.complete(system, input, true), deps.timeoutMs, Math.max(5_000, deps.timeoutMs / 2))
        const ok = readingSchema.safeParse(safeJson(reply.text))
        if (deps.db) {
          recordCall(deps.db, { purpose: 'facts', ref: `message:${m.id}`, promptVersion: prompt.version, model: model.name, local: model.local, input, reply,
            valid: ok.success, writtenBy: model.local ? 'local-model' : 'ai', problems: ok.success ? [] : ['not the reading format'],
            seconds: Math.round(performance.now() - t0) / 1000, cacheKey })
        }
        if (ok.success) {
          text = reply.text
          by = model.name
          break
        }
        problems.push(`${model.name} did not answer in the reading format`)
      }
      catch (error) {
        problems.push(`${model.name} unavailable: ${(error as Error).message.slice(0, 80)}`)
        if (deps.db) {
          recordCall(deps.db, { purpose: 'facts', ref: `message:${m.id}`, promptVersion: prompt.version, model: model.name, local: model.local, input,
            valid: false, writtenBy: 'rules', problems: [(error as Error).message.slice(0, 200)], seconds: Math.round(performance.now() - t0) / 1000 })
        }
      }
    }
  }
  const aiSeconds = Math.round(performance.now() - started) / 1000
  if (!text) return fallback(problems, aiSeconds)
  const reading = readingSchema.parse(safeJson(text))
  const aiFacts = reading.facts.map(raw => ({ ...checkFact(raw, m, master, v), source: 'ai' as const }))
  for (const c of aiFacts) if (!c.fact) problems.push(`model fact dropped: ${c.problems.join('; ')}`)
  const checked: ReadResult['checked'] = []
  for (const c of aiFacts) {
    if (!c.fact) continue
    const twin = ruleFacts.find(r => r.fact!.kind === c.fact!.kind)
    // A field the model left empty takes the rules' value: the rules set a value only when the text or the master
    // data gives it (the quantity and station of the part an ECN replaces, for example).
    if (twin) {
      const filled = c.fact as Record<string, unknown>
      for (const [k, value] of Object.entries(twin.fact!)) if ((filled[k] === null || filled[k] === undefined) && value !== null) filled[k] = value
    }
    const differs = twin ? disagreement(c.fact, twin.fact!) : []
    // Two readers that disagree on a number the plan depends on: the model's reading is used, a person checks it.
    const notes = differs.length ? [...c.problems, `the rules read ${differs.join(', ')} differently`] : c.problems
    checked.push({ fact: c.fact, source: 'ai', problems: notes, review: c.review || differs.length > 0 })
  }
  // A change only the rules found still counts (the model may have missed it), marked for a person to check.
  for (const r of ruleFacts) {
    if (!checked.some(c => c.fact.kind === r.fact!.kind)) checked.push({ fact: r.fact!, source: 'rules', problems: [...r.problems, 'only the rules found this'], review: true })
  }
  return {
    facts: checked.map(c => c.fact), checked, aiSeconds,
    uncertain: reading.uncertain || rules.uncertain,
    givesInstructions: reading.gives_instructions || rules.givesInstructions,
    summary: reading.summary.slice(0, 300), by: 'ai', problems: by === 'cache' ? problems : problems,
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  }
  catch {
    const m = /\{[\s\S]*\}/.exec(text)
    try {
      return m ? JSON.parse(m[0]) : null
    }
    catch {
      return null
    }
  }
}
