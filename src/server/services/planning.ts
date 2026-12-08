import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { DatabaseSync } from 'node:sqlite'
import type { ChatModel } from '../ai/models.ts'
import { spentToday } from '../ai/models.ts'
import { summarise } from '../ai/summary.ts'
import { audit } from '../db/audit.ts'
import { transaction } from '../db/db.ts'
import type { FactoryClient } from '../factory/client.ts'
import type { Briefing, FactoryPlan, InboxMessage, Master } from '../factory/types.ts'
import { readMessage, type ReadResult } from '../facts/read.ts'
import { vocabularyOf } from '../facts/rules.ts'
import type { Fact, MessageIn } from '../facts/types.ts'
import { buildView, explain, flagsFor, type FactRow } from '../planning/explain.ts'
import type { History } from '../planning/forecast.ts'
import { makePlan } from '../planning/planner.ts'
import type { KnownFact } from '../planning/state.ts'
import { checkPlan, fallbackPlan, readDryRun, type Validation } from '../planning/validate.ts'
import type { Explanation, FlagView, PlanView } from '../../shared/view.ts'
import { WorkflowError } from './errors.ts'

// The planning office's loop: read new messages (rules at once, the model in the background), re-plan, explain, flag
// what needs a person, and submit. Re-plans run one at a time; events that arrive during a re-plan are folded into
// the next one, so a burst of messages costs one extra re-plan, not one each.

export interface PlanningConfig {
  promptDir: string
  aiTimeoutMs: number
  dailyCostCapUsd: number
  expediteApprovalRm: number
  purchaseApprovalRm: number
  overtimeApprovalMin: number
  /** Evaluation runs only: every flagged decision counts as approved. */
  autoApprove?: boolean
}

export interface PlanRow {
  id: number, run_id: number, day: number, version: number, trigger: string, created_at: string, status: string, plan: string, view: string,
  explanation: string, flags: string, validation: string, replan_ms: number, submitted_plan: string | null, submitted_by: number | null,
  submitted_at: string | null, result: string | null,
}

export interface PlanRecord {
  id: number, runId: number, day: number, version: number, trigger: string, createdAt: string, status: string, plan: FactoryPlan, view: PlanView,
  explanation: Explanation, flags: FlagView[], validation: Validation, replanMs: number, submittedPlan: FactoryPlan | null, submittedAt: string | null,
  result: unknown,
}

export const toRecord = (r: PlanRow): PlanRecord => ({
  id: r.id, runId: r.run_id, day: r.day, version: r.version, trigger: r.trigger, createdAt: r.created_at, status: r.status, plan: JSON.parse(r.plan),
  view: JSON.parse(r.view), explanation: JSON.parse(r.explanation), flags: JSON.parse(r.flags), validation: JSON.parse(r.validation), replanMs: r.replan_ms,
  submittedPlan: r.submitted_plan ? JSON.parse(r.submitted_plan) : null, submittedAt: r.submitted_at, result: r.result ? JSON.parse(r.result) : null,
})

const MAX_PURCHASE_VALUE = 500_000

export class PlanningService {
  readonly bus = new EventEmitter()
  private db: DatabaseSync
  private client: FactoryClient
  private config: PlanningConfig
  private history: History
  private models: ChatModel[]
  private master: Master | null = null
  private chain: Promise<unknown> = Promise.resolve()
  private pending: string[] = []
  private draining: Promise<void> | null = null
  private reading = new Set<Promise<unknown>>()
  lastError: string | null = null

  constructor(deps: { db: DatabaseSync, client: FactoryClient, config: PlanningConfig, history: History, models: ChatModel[] }) {
    this.db = deps.db
    this.client = deps.client
    this.config = deps.config
    this.history = deps.history
    this.models = deps.models
    this.bus.setMaxListeners(500)
  }

  /** Runs work one piece at a time: a re-plan and a submission never interleave. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work, work)
    this.chain = next.catch(() => {})
    return next
  }

  async getMaster(): Promise<Master> {
    this.master ??= await this.client.master()
    return this.master
  }

  /** The run the briefing belongs to: a new one after a reset (the day goes back) or for a different scenario. */
  private async runFor(b: Briefing): Promise<number> {
    const current = this.db.prepare("SELECT r.* FROM kv JOIN runs r ON r.id = CAST(kv.value AS INTEGER) WHERE kv.key = 'run'").get() as
      { id: number, scenario: string, day_seen: number, last_day: number } | undefined
    if (current && b.day >= current.day_seen && b.last_day === current.last_day) {
      if (b.day !== current.day_seen) this.db.prepare('UPDATE runs SET day_seen = ? WHERE id = ?').run(b.day, current.id)
      return current.id
    }
    const report = await this.client.report().catch(() => ({ scenario: 'unknown' }))
    if (current && current.scenario === report.scenario && b.day >= current.day_seen) return current.id
    this.master = null
    this.client.forgetMaster()
    const id = Number(this.db.prepare('INSERT INTO runs (scenario, last_day, day_seen) VALUES (?, ?, ?)').run(report.scenario, b.last_day, b.day).lastInsertRowid)
    this.db.prepare("INSERT INTO kv (key, value) VALUES ('run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(id))
    this.bus.emit('event', { type: 'run', runId: id, scenario: report.scenario })
    return id
  }

  currentRunId(): number | null {
    const row = this.db.prepare("SELECT value FROM kv WHERE key = 'run'").get() as { value: string } | undefined
    return row ? Number(row.value) : null
  }

  private statusFor(r: Pick<ReadResult, 'givesInstructions' | 'uncertain'>, review: boolean, kind: Fact['kind']): string {
    if (r.givesInstructions) return 'held'
    // A hedged repair estimate is used (padded) but a person is asked to confirm it with maintenance.
    if (review || (r.uncertain && kind === 'breakdown')) return 'review'
    return 'active'
  }

  private storeReading(runId: number, messageRow: number, r: ReadResult): void {
    transaction(this.db, () => {
      this.db.prepare("UPDATE facts SET status = 'replaced' WHERE message_id = ? AND status IN ('active', 'review', 'held')").run(messageRow)
      for (const c of r.checked) {
        this.db.prepare('INSERT INTO facts (run_id, message_id, kind, data, source, status, problems) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(runId, messageRow, c.fact.kind, JSON.stringify(c.fact), c.source, this.statusFor(r, c.review, c.fact.kind), JSON.stringify(c.problems))
      }
      this.db.prepare('UPDATE messages SET read_by = ?, uncertain = ?, gives_instructions = ?, summary = ?, problems = ? WHERE id = ?')
        .run(r.by, r.uncertain ? 1 : 0, r.givesInstructions ? 1 : 0, r.summary || null, JSON.stringify(r.problems), messageRow)
    })
  }

  /** Stores new inbox messages and reads them: rules now, the model in the background (it triggers a re-plan when done). */
  private async ingest(runId: number, inbox: InboxMessage[], lastDay: number): Promise<string[]> {
    const master = await this.getMaster()
    const vocab = vocabularyOf(master, lastDay)
    const fresh: string[] = []
    for (const m of inbox) {
      const exists = this.db.prepare('SELECT 1 FROM messages WHERE run_id = ? AND msg_id = ?').get(runId, m.id)
      if (exists) continue
      const row = Number(this.db.prepare('INSERT INTO messages (run_id, msg_id, day, sender, channel, text) VALUES (?, ?, ?, ?, ?, ?)')
        .run(runId, m.id, m.day, m.from_, m.channel, m.text).lastInsertRowid)
      const msg: MessageIn = { id: m.id, day: m.day, from: m.from_, channel: m.channel, text: m.text }
      this.storeReading(runId, row, await readMessage(msg, master, vocab, { db: this.db, models: [], promptDir: this.config.promptDir, timeoutMs: 0 }))
      fresh.push(m.id)
      if (this.models.length) {
        const job = readMessage(msg, master, vocab, { db: this.db, models: this.models, promptDir: this.config.promptDir, timeoutMs: this.config.aiTimeoutMs,
          overBudget: () => spentToday(this.db) >= this.config.dailyCostCapUsd })
          .then((r) => {
            if (r.by !== 'ai' || this.currentRunId() !== runId) return
            this.storeReading(runId, row, r)
            this.bus.emit('event', { type: 'facts', messageId: m.id })
            void this.requestReplan(`model reading of ${m.id}`)
          })
          .catch(() => {})
          .finally(() => this.reading.delete(job))
        this.reading.add(job)
      }
    }
    if (fresh.length) this.bus.emit('event', { type: 'messages', ids: fresh })
    return fresh
  }

  /** Waits for background model readings (evaluation runs read every message with the model before planning). */
  async settled(): Promise<void> {
    while (this.reading.size) await Promise.all([...this.reading])
  }

  factRows(runId: number): FactRow[] {
    const rows = this.db.prepare(`SELECT f.id, f.status, f.data, m.msg_id, m.text, m.day, m.uncertain FROM facts f JOIN messages m ON m.id = f.message_id
      WHERE f.run_id = ? AND f.status IN ('active', 'review', 'held', 'confirmed') ORDER BY f.id`).all(runId) as
      { id: number, status: string, data: string, msg_id: string, text: string, day: number, uncertain: number }[]
    return rows.map(r => ({ id: r.id, messageId: r.msg_id, messageText: r.text, day: r.day, status: r.status, fact: JSON.parse(r.data) as Fact, uncertain: r.uncertain === 1 }))
  }

  /** Asks for a re-plan; triggers that arrive while one runs are merged into the next. */
  requestReplan(trigger: string): Promise<void> {
    this.pending.push(trigger)
    this.draining ??= this.exclusive(async () => {
      while (this.pending.length) {
        const triggers = [...new Set(this.pending.splice(0))]
        try {
          await this.replanOnce(triggers.join('; '))
          this.lastError = null
        }
        catch (error) {
          this.lastError = (error as Error).message
          this.bus.emit('event', { type: 'error', message: this.lastError })
        }
      }
    }).finally(() => {
      this.draining = null
      // A trigger that came in after the last check is not lost: it starts the next round.
      if (this.pending.length) void this.requestReplan(this.pending.shift()!)
    })
    return this.draining
  }

  latest(runId: number, day?: number): PlanRecord | null {
    const row = (day === undefined
      ? this.db.prepare('SELECT * FROM plans WHERE run_id = ? ORDER BY day DESC, version DESC LIMIT 1').get(runId)
      : this.db.prepare('SELECT * FROM plans WHERE run_id = ? AND day = ? ORDER BY version DESC LIMIT 1').get(runId, day)) as unknown as PlanRow | undefined
    return row ? toRecord(row) : null
  }

  private approvalsFor(runId: number, day: number): Map<string, { decision: string, value: number | null }> {
    const rows = this.db.prepare('SELECT item, decision, value FROM approvals WHERE run_id = ? AND day = ?').all(runId, day) as { item: string, decision: string, value: number | null }[]
    return new Map(rows.map(r => [r.item, { decision: r.decision, value: r.value }]))
  }

  private applyApprovals(runId: number, day: number, flags: FlagView[]): FlagView[] {
    const decided = this.approvalsFor(runId, day)
    return flags.map((f) => {
      if (this.config.autoApprove) return { ...f, status: 'approved' as const }
      const d = decided.get(f.item)
      if (!d) return f
      // An approval covers the value approved and up to 20% more; a bigger decision is asked again.
      if (d.decision === 'approved' && f.kind !== 'fact' && d.value !== null && f.value > d.value * 1.2) return f
      return { ...f, status: d.decision === 'approved' ? 'approved' as const : 'rejected' as const }
    })
  }

  private async replanOnce(trigger: string): Promise<PlanRecord | null> {
    const started = performance.now()
    const briefing = await this.client.briefing()
    const runId = await this.runFor(briefing)
    if (briefing.finished) {
      this.bus.emit('event', { type: 'finished', runId })
      return null
    }
    await this.ingest(runId, briefing.inbox, briefing.last_day)
    const master = await this.getMaster()
    const rows = this.factRows(runId)
    const known: KnownFact[] = rows.filter(r => r.status !== 'held').map(r => ({ fact: r.fact, day: r.day, messageId: r.messageId, uncertain: r.uncertain }))
    const planned = makePlan(master, briefing, known, this.history)
    // The same briefing and the same facts give the same plan: no new version (the stream and the poll often both fire).
    const inputKey = createHash('sha256').update(JSON.stringify({ ...briefing, clock: null, cost_so_far: null, facts: rows.map(r => [r.messageId, r.fact, r.status]) })).digest('hex')
    const last = this.latest(runId, briefing.day)
    const kv = (key: string) => (this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined)?.value
    if (last && kv(`input:${last.id}`) === inputKey && !trigger.includes('requested by')) return last
    const view = buildView(planned, briefing, rows)
    // "What changed" is counted from the last plan of the previous day, so it keeps everything that came in today.
    const previousDay = this.db.prepare("SELECT * FROM plans WHERE run_id = ? AND day < ? ORDER BY day DESC, (status = 'submitted') DESC, version DESC LIMIT 1")
      .get(runId, briefing.day) as unknown as PlanRow | undefined
    const before = previousDay ? toRecord(previousDay) : null
    const flags = this.applyApprovals(runId, briefing.day, flagsFor(planned, rows, this.config))
    const usedBefore = new Set(before ? JSON.parse(kv(`facts:${before.id}`) ?? '[]') as number[] : [])
    const newFacts = rows.filter(r => !usedBefore.has(r.id) && r.status !== 'held').map(r => ({ fact: r.fact, day: r.day, messageId: r.messageId, uncertain: r.uncertain }))
    const explanation = explain(view, before?.view ?? null, newFacts, flags, planned, last?.view ?? null)
    const validation = checkPlan(planned.plan, briefing, master, { maxPurchaseValue: MAX_PURCHASE_VALUE })
    const replanMs = Math.round(performance.now() - started)
    const version = ((this.db.prepare('SELECT max(version) AS v FROM plans WHERE run_id = ? AND day = ?').get(runId, briefing.day) as { v: number | null }).v ?? 0) + 1
    const id = transaction(this.db, () => {
      this.db.prepare("UPDATE plans SET status = 'superseded' WHERE run_id = ? AND day = ? AND status = 'draft'").run(runId, briefing.day)
      const planId = Number(this.db.prepare(`INSERT INTO plans (run_id, day, version, trigger, plan, view, explanation, flags, validation, replan_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(runId, briefing.day, version, trigger.slice(0, 300), JSON.stringify(planned.plan), JSON.stringify(view),
        JSON.stringify(explanation), JSON.stringify(flags), JSON.stringify(validation), replanMs).lastInsertRowid)
      this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?)').run(`facts:${planId}`, JSON.stringify(rows.map(r => r.id)))
      this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?)').run(`input:${planId}`, inputKey)
      return planId
    })
    this.bus.emit('event', { type: 'plan', id, day: briefing.day, version, trigger, replanMs })
    // The wording is improved after the plan is out, in the background, so a slow model never delays a plan.
    if (this.models.some(m => !m.local) && spentToday(this.db) < this.config.dailyCostCapUsd) {
      const job = summarise(this.db, this.models, this.config.promptDir, explanation, flags, `plan:${id}`, this.config.aiTimeoutMs)
        .then((worded) => {
          if (worded.summaryBy !== 'ai') return
          this.db.prepare('UPDATE plans SET explanation = ? WHERE id = ?').run(JSON.stringify(worded), id)
          this.bus.emit('event', { type: 'summary', id })
        })
        .catch(() => {})
        .finally(() => this.reading.delete(job))
      this.reading.add(job)
    }
    return this.latest(runId, briefing.day)
  }

  /** A person's decision on a flagged item. Facts change what the plan knows, so they trigger a re-plan. */
  async decide(item: string, decision: 'approved' | 'rejected', userId: number, requestId: string | null): Promise<void> {
    const runId = this.currentRunId()
    if (!runId) throw new WorkflowError('No plan yet.', 409)
    const plan = this.latest(runId)
    if (!plan) throw new WorkflowError('No plan yet.', 409)
    const flag = plan.flags.find(f => f.item === item)
    if (!flag) throw new WorkflowError('That decision is not on the current plan.', 404)
    if (plan.status === 'submitted') throw new WorkflowError('This plan was already submitted.', 409)
    this.db.prepare(`INSERT INTO approvals (run_id, day, item, decision, value, user_id) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id, day, item) DO UPDATE SET decision = excluded.decision, value = excluded.value, user_id = excluded.user_id, at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`)
      .run(runId, plan.day, item, decision, flag.value, userId)
    if (item.startsWith('fact:')) {
      const factId = Number(item.slice(5))
      this.db.prepare("UPDATE facts SET status = ?, decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND run_id = ?")
        .run(decision === 'approved' ? 'confirmed' : 'rejected', userId, factId, runId)
    }
    audit(this.db, { actorId: userId, action: `decision_${decision}`, entity: 'plan', entityId: String(plan.id), newValue: { item, value: flag.value }, requestId })
    this.bus.emit('event', { type: 'decision', item, decision })
    if (item.startsWith('fact:')) await this.requestReplan(`${decision === 'approved' ? 'confirmed' : 'rejected'} fact ${item.slice(5)}`)
    else {
      const flags = this.applyApprovals(runId, plan.day, plan.flags.map(f => ({ ...f, status: 'pending' as const })))
      this.db.prepare('UPDATE plans SET flags = ? WHERE id = ?').run(JSON.stringify(flags), plan.id)
    }
  }

  /** The plan as it may be sent: decisions not approved are taken out (purchases dropped, overtime capped). */
  approvedPlan(p: PlanRecord): { plan: FactoryPlan, held: string[] } {
    const plan: FactoryPlan = structuredClone(p.plan)
    const held: string[] = []
    for (const f of p.flags.filter(f => f.status !== 'approved')) {
      if (f.kind === 'expedite' || f.kind === 'purchase') {
        const material = f.item.split(':')[1]
        plan.purchases = plan.purchases.filter(x => !(x.material === material && x.expedite === (f.kind === 'expedite')))
        held.push(f.title)
      }
      if (f.kind === 'overtime') {
        let left = this.config.overtimeApprovalMin
        for (const s of Object.keys(plan.overtime).sort()) {
          const keep = Math.min(plan.overtime[s]!, left)
          left -= keep
          if (keep > 0) plan.overtime[s] = keep
          else delete plan.overtime[s]
        }
        held.push(`${f.title} (capped at ${this.config.overtimeApprovalMin} minutes)`)
      }
    }
    return { plan, held }
  }

  /**
   * Sends today's plan. Unapproved decisions are left out; the plan is checked and dry-run first. If it fails, the
   * baseline rule is sent instead, so the factory never runs idle because of a planning fault.
   */
  submit(userId: number | null, reason: string, requestId: string | null = null): Promise<{ ok: boolean, planId: number | null, held: string[], fallback: boolean, result: unknown }> {
    return this.exclusive(async () => {
      const briefing = await this.client.briefing()
      const runId = await this.runFor(briefing)
      if (briefing.finished) throw new WorkflowError('The scenario has finished.', 409)
      if (briefing.clock?.plan_submitted_today) throw new WorkflowError('A plan for today was already submitted.', 409)
      const master = await this.getMaster()
      const p = this.latest(runId, briefing.day)
      let plan: FactoryPlan
      let held: string[] = []
      let fallback = false
      if (p) ({ plan, held } = this.approvedPlan(p))
      else {
        plan = fallbackPlan(briefing, master)
        fallback = true
      }
      let validation = checkPlan(plan, briefing, master, { maxPurchaseValue: MAX_PURCHASE_VALUE })
      if (validation.ok) validation = readDryRun(validation, await this.client.dryRun(plan))
      if (!validation.ok) {
        plan = fallbackPlan(briefing, master)
        fallback = true
        validation = readDryRun(checkPlan(plan, briefing, master, { maxPurchaseValue: MAX_PURCHASE_VALUE }), await this.client.dryRun(plan))
      }
      const result = await this.client.submit(plan)
      if (p) {
        this.db.prepare("UPDATE plans SET status = 'submitted', submitted_plan = ?, submitted_by = ?, submitted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), result = ?, validation = ? WHERE id = ?")
          .run(JSON.stringify(plan), userId, JSON.stringify(result), JSON.stringify(validation), p.id)
      }
      audit(this.db, { actorId: userId, action: 'plan_submitted', entity: 'plan', entityId: p ? String(p.id) : null, reason,
        newValue: { day: briefing.day, runs: plan.runs.length, purchases: plan.purchases.length, overtime: plan.overtime, held, fallback }, requestId })
      this.bus.emit('event', { type: 'submitted', day: briefing.day, planId: p?.id ?? null, fallback })
      return { ok: true, planId: p?.id ?? null, held, fallback, result }
    })
  }
}
