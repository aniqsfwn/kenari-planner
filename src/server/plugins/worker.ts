import { settings } from '../settings.ts'
import { FactoryClient } from '../factory/client.ts'
import { createUser } from '../services/accounts.ts'
import { db, link, planning } from '../services/runtime.ts'

// The server's background work: follow the simulator's event stream (re-plan on every change), poll the briefing as a
// safety net when the stream drops, and submit the plan on time. Failures are logged and retried; pages keep working.

const POLL_MS = 3000
const RECONNECT_MS = 2000

function log(fields: Record<string, unknown>) {
  console.log(JSON.stringify({ time: new Date().toISOString(), ...fields }))
}

export default defineNitroPlugin(async (nitro) => {
  const s = settings()
  const database = db()
  if (s.adminEmail && s.adminPassword && !(database.prepare("SELECT 1 FROM users WHERE role = 'admin'").get())) {
    await createUser(database, null, { email: s.adminEmail, name: 'Administrator', role: 'admin', password: s.adminPassword })
    log({ level: 'info', message: 'first administrator created from ADMIN_EMAIL' })
  }
  if (!s.workerEnabled) return
  const service = planning()
  const client = new FactoryClient(s.simUrl, s.simTimeoutMs)
  const abort = new AbortController()

  // 1. The event stream: the fastest way to hear about a new day, an injected event or a reset.
  const follow = async () => {
    while (!abort.signal.aborted) {
      try {
        link.stream = 'connected'
        await client.follow((e) => {
          link.lastEventAt = new Date().toISOString()
          if (['day_started', 'event_injected', 'reset'].includes(e.event)) void service.requestReplan(`simulator: ${e.event.replace('_', ' ')}`)
          if (e.event === 'plan_missed') log({ level: 'warn', message: 'the simulator ran a day without a plan', day: e.data.day })
          if (e.event === 'clock') service.bus.emit('event', { type: 'clock' })
        }, abort.signal)
      }
      catch (error) {
        if (abort.signal.aborted) return
        log({ level: 'warn', loop: 'stream', error: (error as Error).message.slice(0, 120) })
      }
      link.stream = 'reconnecting'
      await new Promise(r => setTimeout(r, RECONNECT_MS))
    }
  }
  void follow()

  // 2. The poll: catches anything the stream missed, and decides when to submit.
  let seen = ''
  let busy = false
  const poll = async () => {
    if (busy) return
    busy = true
    try {
      const b = await client.briefing()
      link.simulator = 'connected'
      link.lastPollAt = new Date().toISOString()
      link.clock = b.clock ?? null
      const key = `${b.day}:${b.inbox.map(m => m.id).join(',')}:${b.finished}`
      if (key !== seen) {
        seen = key
        await service.requestReplan('briefing changed')
      }
      if (b.finished || !b.clock || b.clock.plan_submitted_today) return
      const runId = service.currentRunId()
      const plan = runId ? service.latest(runId, b.day) : null
      if (b.clock.mode === 'auto' && !b.clock.paused && b.clock.seconds_left_in_day !== null) {
        // Auto clock: one plan per day, stored until the day ends, so submit late enough to include late messages.
        const at = Math.max(s.submitAtSecondsLeft, b.clock.day_seconds * s.submitAtFraction, 2)
        if (b.clock.seconds_left_in_day <= at) {
          const sent = await service.submit(null, `automatic: ${Math.round(b.clock.seconds_left_in_day)} s left in the day`)
          log({ level: 'info', message: 'plan submitted at the deadline', day: b.day, held: sent.held, fallback: sent.fallback })
        }
      }
      else if (b.clock.mode === 'manual' && s.autopilot && plan && plan.flags.every(f => f.status !== 'pending')) {
        const sent = await service.submit(null, 'autopilot: nothing waits for approval')
        log({ level: 'info', message: 'plan submitted by autopilot', day: b.day, fallback: sent.fallback })
      }
    }
    catch (error) {
      link.simulator = 'down'
      log({ level: 'warn', loop: 'poll', error: (error as Error).message.slice(0, 160) })
    }
    finally {
      busy = false
    }
  }
  const timer = setInterval(poll, POLL_MS)
  setTimeout(poll, 500)
  nitro.hooks.hook('close', () => {
    clearInterval(timer)
    abort.abort()
  })
})
