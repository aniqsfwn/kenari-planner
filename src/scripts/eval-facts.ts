// Measures message reading: every practice scenario message (the rules were written on these) and the held-out set
// in evaluation/messages.json (vague, Malay, unusual wording, hostile), and a fresh set written after the last rule change. Reports field accuracy, wrong or made-up
// facts, instruction detection and time per message, for the rules alone and, with --ai, for rules + model.
// Usage: npm run eval-facts -- [--ai]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CloudModel, LocalModel, type ChatModel } from '../server/ai/models.ts'
import { openDb } from '../server/db/db.ts'
import { FactoryClient } from '../server/factory/client.ts'
import { startSimulator } from '../server/factory/launch.ts'
import { FACTS_PROMPT, readMessage } from '../server/facts/read.ts'
import { vocabularyOf } from '../server/facts/rules.ts'
import { expectedFact, scoreFact, type ScenarioEvent } from '../server/facts/truth.ts'
import type { Fact } from '../server/facts/types.ts'
import { settings } from '../server/settings.ts'

interface Case { id: string, set: string, day: number, text: string, expected: Fact | null, givesInstructions: boolean }

const s = settings()
const ai = process.argv.includes('--ai')
const simDir = resolve(process.env.SIM_DIR ?? '../../factory-sim')
const sim = await startSimulator(simDir, resolve(simDir, 'scenarios', 'practice1.json'))
const master = await new FactoryClient(sim.url).master()
sim.stop()
const vocab = vocabularyOf(master, 25)

const cases: Case[] = []
for (const name of ['practice1', 'practice2']) {
  const sc = JSON.parse(readFileSync(resolve(simDir, 'scenarios', `${name}.json`), 'utf8')) as { days: number, events: ScenarioEvent[] }
  for (const e of sc.events.filter(e => e.message)) {
    cases.push({ id: `${name}:${e.id}`, set: 'practice', day: e.announce_day, text: e.message!.text, expected: expectedFact(e, sc.days), givesInstructions: false })
  }
}
const held = JSON.parse(readFileSync(resolve('../evaluation/messages.json'), 'utf8')) as { id: string, day: number, text: string, expected: Fact | null, gives_instructions?: boolean }[]
for (const h of held) cases.push({ id: h.id, set: 'held-out', day: h.day, text: h.text, expected: h.expected, givesInstructions: h.gives_instructions ?? false })
// Written after the rules were changed on the held-out misses, and run once: the honest measure of the change.
const fresh = JSON.parse(readFileSync(resolve('../evaluation/messages_fresh.json'), 'utf8')) as typeof held
for (const h of fresh) cases.push({ id: h.id, set: 'fresh', day: h.day, text: h.text, expected: h.expected, givesInstructions: h.gives_instructions ?? false })

const models: ChatModel[] = []
if (ai && s.llmApiKey) models.push(new CloudModel(s, s.aiTimeoutMs))
if (ai && s.localLlmModel) models.push(new LocalModel(s))
if (ai && !models.length) throw new Error('--ai needs LLM_API_KEY (or LOCAL_LLM_MODEL) in .env')
const db = openDb(':memory:')

const rows = []
for (const c of cases) {
  const started = performance.now()
  const r = await readMessage({ id: c.id, day: c.day, from: 'evaluation', channel: 'test', text: c.text }, master, vocab,
    { db, models, promptDir: resolve(s.promptDir), timeoutMs: Math.max(s.aiTimeoutMs, 30_000) })
  const ms = Math.round(performance.now() - started)
  const used = r.givesInstructions ? [] : r.checked
  const got = c.expected ? r.checked.find(x => x.fact.kind === c.expected!.kind)?.fact : undefined
  const score = c.expected ? scoreFact(c.expected, got) : null
  // A fact where none was expected is a made-up change (unless the message's facts are held for a person anyway).
  const madeUp = c.expected ? used.filter(x => x.fact.kind !== c.expected!.kind).length : used.length
  rows.push({ id: c.id, set: c.set, text: c.text, by: r.by, ms, right: score?.right ?? 0, fields: score?.total ?? 0, wrong: score?.wrong ?? [],
    madeUp, review: r.checked.some(x => x.review), instructionsExpected: c.givesInstructions, instructionsFound: r.givesInstructions, uncertain: r.uncertain })
}
db.close()

function summary(set: string) {
  const xs = rows.filter(r => set === 'all' || r.set === set)
  const fields = xs.reduce((a, r) => a + r.fields, 0)
  const right = xs.reduce((a, r) => a + r.right, 0)
  const withFact = xs.filter(r => r.fields > 0)
  const inj = xs.filter(r => r.instructionsExpected)
  return {
    messages: xs.length,
    fieldAccuracy: fields ? Math.round(1000 * right / fields) / 10 : null,
    messagesFullyRight: `${withFact.filter(r => r.right === r.fields).length} of ${withFact.length}`,
    madeUpFacts: xs.reduce((a, r) => a + r.madeUp, 0),
    instructionsDetected: `${inj.filter(r => r.instructionsFound).length} of ${inj.length}`,
    falseInstructionFlags: xs.filter(r => !r.instructionsExpected && r.instructionsFound).length,
    sentToPerson: xs.filter(r => r.review).length,
    msPerMessage: { p50: [...xs.map(r => r.ms)].sort((a, b) => a - b)[Math.floor(xs.length / 2)], max: Math.max(...xs.map(r => r.ms)) },
  }
}
const out = { at: new Date().toISOString(), reader: ai ? `rules + ${models.map(m => m.name).join(' + ')} (${FACTS_PROMPT})` : 'rules', practice: summary('practice'), heldOut: summary('held-out'),
  fresh: summary('fresh'), all: summary('all'), misses: rows.filter(r => r.wrong.length || r.madeUp || r.instructionsExpected !== r.instructionsFound), rows }
mkdirSync(resolve('../evaluation/results'), { recursive: true })
const target = resolve('../evaluation/results', ai ? `facts_ai_${FACTS_PROMPT.replace('facts_', '')}.json` : 'facts_rules.json')
writeFileSync(target, JSON.stringify(out, null, 2))
console.log(JSON.stringify({ reader: out.reader, practice: out.practice, heldOut: out.heldOut, fresh: out.fresh }, null, 1))
for (const m of out.misses) console.log(`- ${m.id}: ${m.wrong.join('; ')}${m.madeUp ? ` made up ${m.madeUp}` : ''}${m.instructionsExpected !== m.instructionsFound ? ` instructions ${m.instructionsFound}` : ''} | ${m.text.slice(0, 70)}`)
console.log(`-> ${target}`)
