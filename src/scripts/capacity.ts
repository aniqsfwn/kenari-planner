// Load test against a running server: many planners reading the live state while a burst of factory events arrives.
// Measures read latency, errors and rate limiting, how many re-plans the burst causes, and how long until the plan
// includes the last event. Needs the server (APP_URL) and the simulator with practice controls (SIM_URL).
// Usage: PLANNER_PASSWORD=... npm run capacity -- [connections] [seconds] [events]
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import autocannon from 'autocannon'

const app = process.env.APP_URL ?? 'http://127.0.0.1:3200'
const simUrl = process.env.SIM_URL ?? 'http://127.0.0.1:8090'
const [connections = 50, seconds = 20, events = 20] = process.argv.slice(2).map(Number)

const login = await fetch(`${app}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: process.env.PLANNER_EMAIL ?? 'planner@kenari.test', password: process.env.PLANNER_PASSWORD }) })
if (!login.ok) throw new Error(`sign-in failed: ${login.status}`)
const cookie = login.headers.get('set-cookie')!.split(';')[0]!
const state = async () => (await (await fetch(`${app}/api/state`, { headers: { cookie } })).json()) as { plan: { id: number, version: number, trigger: string } | null }
const plansBefore = (await state()).plan

// The burst: events spread over two seconds while the readers run.
const burst = (async () => {
  await new Promise(r => setTimeout(r, 3000))
  const started = Date.now()
  for (let i = 0; i < events; i++) {
    const station = `S${1 + (i % 6)}`
    await fetch(`${simUrl}/inject`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      type: 'breakdown', station, loss: {}, message: { text: `Load test note ${i}: ${station} checked, running normal.`, from: 'load test', channel: 'email' } }) })
    await new Promise(r => setTimeout(r, 2000 / events))
  }
  const injected = Date.now()
  // Wait until a plan includes the burst (its trigger or inputs are newer than the last event).
  let settled: number | null = null
  for (let t = 0; t < 30_000; t += 200) {
    const p = (await state()).plan
    const msgs = (await (await fetch(`${app}/api/messages`, { headers: { cookie } })).json()) as { messages: { text: string }[] }
    if (p && msgs.messages.some(m => m.text.startsWith(`Load test note ${events - 1}:`)) && p.id !== plansBefore?.id) {
      settled = Date.now() - injected
      break
    }
    await new Promise(r => setTimeout(r, 200))
  }
  return { injectSeconds: (injected - started) / 1000, msFromLastEventToPlan: settled }
})()

const read = await autocannon({ url: `${app}/api/state`, connections, duration: seconds, headers: { cookie } })
const burstResult = await burst
const plansAfter = (await state()).plan
const health = await autocannon({ url: `${app}/api/health`, connections: 20, duration: 5 })
const out = {
  at: new Date().toISOString(), connections, seconds, events,
  stateReads: { requests: read.requests.total, perSecond: read.requests.average, latencyMs: { p50: read.latency.p50, p97_5: read.latency.p97_5, p99: read.latency.p99, max: read.latency.max },
    non2xx: read.non2xx, errors: read.errors, timeouts: read.timeouts, status429: read.statusCodeStats?.['429']?.count ?? 0 },
  burst: { ...burstResult, planVersionsCreated: plansAfter && plansBefore ? plansAfter.version - plansBefore.version : null },
  health: { perSecond: health.requests.average, p99: health.latency.p99, non2xx: health.non2xx },
}
mkdirSync(resolve('../evaluation/results'), { recursive: true })
writeFileSync(resolve('../evaluation/results/load.json'), JSON.stringify(out, null, 2))
console.log(JSON.stringify(out, null, 2))
