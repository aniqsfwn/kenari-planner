// Runs the planner through a whole scenario on a private simulator and reports cost, on-time share, shortages,
// message reading accuracy, re-plan times and AI cost; with --baseline it also runs the simulator's baseline client.
// Usage: npm run run-days -- <practice1|path.json> [--ai] [--baseline] [--out file.json]
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { promisify } from 'node:util'
import { CloudModel, LocalModel, type ChatModel } from '../server/ai/models.ts'
import { openDb } from '../server/db/db.ts'
import { FactoryClient } from '../server/factory/client.ts'
import { startSimulator } from '../server/factory/launch.ts'
import { expectedFact, scoreFact, type ScenarioEvent } from '../server/facts/truth.ts'
import type { Fact } from '../server/facts/types.ts'
import { loadHistory } from '../server/planning/forecast.ts'
import { PlanningService } from '../server/services/planning.ts'
import { settings } from '../server/settings.ts'

const args = process.argv.slice(2)
const name = args.find(a => !a.startsWith('--')) ?? 'practice1'
const flag = (f: string) => args.includes(f)
const opt = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined)
const s = settings()
const simDir = resolve(process.env.SIM_DIR ?? '../../factory-sim')
const scenarioPath = existsSync(name) ? resolve(name) : resolve(simDir, 'scenarios', `${name}.json`)
const scenario = JSON.parse(readFileSync(scenarioPath, 'utf8')) as { name: string, days: number, events: ScenarioEvent[] }

const percentile = (xs: number[], p: number) => {
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]! : 0
}

async function runBaseline(): Promise<unknown> {
  const sim = await startSimulator(simDir, scenarioPath)
  try {
    const python = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
    const { stdout } = await promisify(execFile)(python, [resolve(simDir, 'baseline_client.py'), sim.url], { maxBuffer: 10_000_000 })
    return JSON.parse(stdout)
  }
  finally {
    sim.stop()
  }
}

async function runPlanner() {
  const sim = await startSimulator(simDir, scenarioPath)
  const db = openDb(':memory:')
  const models: ChatModel[] = []
  if (flag('--ai') && s.llmApiKey) models.push(new CloudModel(s))
  if (flag('--ai') && s.localLlmModel) models.push(new LocalModel(s))
  if (flag('--ai') && !models.length) throw new Error('--ai needs LLM_API_KEY (or LOCAL_LLM_MODEL) in .env')
  try {
    const client = new FactoryClient(sim.url)
    const service = new PlanningService({ db, client, history: loadHistory(resolve(s.historyDir)), models,
      config: { promptDir: resolve(s.promptDir), aiTimeoutMs: s.aiTimeoutMs, dailyCostCapUsd: 50, expediteApprovalRm: s.expediteApprovalRm,
        purchaseApprovalRm: s.purchaseApprovalRm, overtimeApprovalMin: s.overtimeApprovalMin, autoApprove: true } })
    const replanMs: number[] = []
    const fallbacks: number[] = []
    for (;;) {
      const b = await client.briefing()
      if (b.finished) break
      await service.requestReplan('day started')
      // With a model, every message of the day is read by it before the plan is sent (as a planner would wait).
      if (models.length) {
        await service.settled()
        await service.requestReplan('model readings done')
      }
      const runId = service.currentRunId()!
      const plan = service.latest(runId, b.day)
      if (plan) replanMs.push(plan.replanMs)
      const sent = await service.submit(null, 'evaluation run')
      if (sent.fallback) fallbacks.push(b.day)
      process.stdout.write(`day ${b.day}: ${plan?.replanMs ?? '-'} ms, cost so far ${(sent.result as { cost_so_far?: number }).cost_so_far}\n`)
    }
    const report = await client.report()
    // Message reading: each scenario message against the fact its event carries.
    const runId = service.currentRunId()!
    const facts = db.prepare(`SELECT m.msg_id, m.text, m.day, f.data, f.source, f.status, f.problems FROM messages m LEFT JOIN facts f ON f.message_id = m.id
      AND f.status IN ('active', 'review', 'held', 'confirmed') WHERE m.run_id = ?`).all(runId) as { msg_id: string, text: string, day: number, data: string | null,
      source: string | null, status: string | null, problems: string | null }[]
    let right = 0
    let total = 0
    const misses: unknown[] = []
    for (const e of scenario.events.filter(e => e.message)) {
      const expected = expectedFact(e, scenario.days)
      if (!expected) continue
      const got = facts.filter(f => f.text === e.message!.text && f.day === e.announce_day && f.data).map(f => JSON.parse(f.data!) as Fact).find(f => f.kind === expected.kind)
      const score = scoreFact(expected, got)
      right += score.right
      total += score.total
      if (score.wrong.length) misses.push({ event: e.id, text: e.message!.text, wrong: score.wrong })
    }
    const calls = db.prepare(`SELECT purpose, count(*) AS n, sum(input_tokens) AS input, sum(output_tokens) AS output, sum(cast(cost_usd AS REAL)) AS usd,
      sum(valid) AS valid, avg(seconds) AS seconds FROM ai_calls GROUP BY purpose`).all()
    const unsupported = facts.filter(f => f.problems && /not stated|not in the message/.test(f.problems)).length
    return { report, replanMs: { p50: percentile(replanMs, 0.5), p95: percentile(replanMs, 0.95), max: Math.max(...replanMs) }, fallbacks,
      reading: { fieldsRight: right, fields: total, accuracy: total ? Math.round(1000 * right / total) / 10 : null, misses, factsWithUnstatedNumbers: unsupported },
      ai: calls }
  }
  finally {
    sim.stop()
    db.close()
  }
}

const planner = await runPlanner()
const baseline = flag('--baseline') ? await runBaseline() : null
const out = { scenario: scenario.name, file: basename(scenarioPath), at: new Date().toISOString(), ai: flag('--ai'), planner, baseline }
const target = opt('--out') ?? resolve('../evaluation/results', `${scenario.name}${flag('--ai') ? '_ai' : '_rules'}.json`)
mkdirSync(dirname(target), { recursive: true })
writeFileSync(target, JSON.stringify(out, null, 2))
const r = planner.report
console.log(`\n${scenario.name}: total RM ${r.total_cost} ${JSON.stringify(r.cost)} on time ${r.kpi.on_time_pct}% | reading ${planner.reading.accuracy}% | `
  + `re-plan p95 ${planner.replanMs.p95} ms${baseline ? ` | baseline RM ${(baseline as { total_cost: number }).total_cost}` : ''}\n-> ${target}`)
