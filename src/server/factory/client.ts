import type { Briefing, Clock, FactoryPlan, Master, PlanOutcome, Report } from './types.ts'

// The simulator over HTTP. Every call has a deadline; reads are retried once, a plan is never sent twice by accident.

export class FactoryError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export interface StreamEvent { event: string, data: Record<string, unknown> }

export class FactoryClient {
  readonly baseUrl: string
  private timeoutMs: number
  private masterCache: Master | null = null

  constructor(baseUrl: string, timeoutMs = 8000) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.timeoutMs = timeoutMs
  }

  private async call<T>(path: string, body?: unknown, retry = body === undefined): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(this.baseUrl + path, {
          method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(this.timeoutMs),
          headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
        })
        const data = await res.json().catch(() => ({})) as T & { error?: string }
        if (!res.ok) throw new FactoryError(data.error ?? `the simulator answered ${res.status}`, res.status)
        return data
      }
      catch (error) {
        // An HTTP refusal (wrong day, plan already stored) is an answer, not a network fault: never repeat it.
        if (error instanceof FactoryError || !retry || attempt >= 2) throw error
        await new Promise(r => setTimeout(r, 300))
      }
    }
  }

  /** Master data does not change during a run, so it is read once. */
  async master(): Promise<Master> {
    this.masterCache ??= await this.call<Master>('/master')
    return this.masterCache
  }

  forgetMaster(): void {
    this.masterCache = null
  }

  briefing = () => this.call<Briefing>('/briefing')
  report = () => this.call<Report>('/report')
  clock = () => this.call<Clock>('/clock')
  dryRun = (plan: FactoryPlan) => this.call<PlanOutcome>('/plan?dry_run=1', plan, true)
  /** Commits the plan. In manual mode the day runs at once; in auto mode it is stored until the day ends. */
  submit = (plan: FactoryPlan) => this.call<PlanOutcome & { accepted?: boolean }>('/plan?dry_run=0', plan, false)
  reset = (scenario?: string) => this.call<{ ok: boolean, scenario: string }>('/reset', scenario ? { scenario } : {}, false)
  inject = (event: Record<string, unknown>) => this.call<{ ok: boolean, id: string }>('/inject', event, false)
  setClock = (change: Partial<{ mode: 'manual' | 'auto', day_seconds: number, paused: boolean }>) => this.call<Clock>('/clock', change, false)

  /**
   * Follows the simulator's server-sent events until the signal aborts or the connection drops.
   * The caller reconnects; events missed while disconnected are caught by the briefing poll.
   */
  async follow(onEvent: (e: StreamEvent) => void, signal: AbortSignal): Promise<void> {
    const res = await fetch(`${this.baseUrl}/events/stream`, { signal, headers: { Accept: 'text/event-stream' } })
    if (!res.ok || !res.body) throw new FactoryError(`the event stream answered ${res.status}`, res.status)
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buffer += value
      let cut: number
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, cut)
        buffer = buffer.slice(cut + 2)
        const event = /^event: (.+)$/m.exec(block)?.[1]
        const data = /^data: (.*)$/m.exec(block)?.[1]
        if (!event) continue
        try {
          onEvent({ event, data: data ? JSON.parse(data) as Record<string, unknown> : {} })
        }
        catch {
          onEvent({ event, data: {} })
        }
      }
    }
  }
}
