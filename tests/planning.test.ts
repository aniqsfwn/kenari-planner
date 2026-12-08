import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FactoryClient } from '../src/server/factory/client.ts'
import { startSimulator, type RunningSimulator } from '../src/server/factory/launch.ts'
import { loadHistory } from '../src/server/planning/forecast.ts'
import { makePlan } from '../src/server/planning/planner.ts'
import { breakdownLoss, buildState } from '../src/server/planning/state.ts'
import { pyFloorDiv, pyRound, runTwin } from '../src/server/planning/twin.ts'
import { RULES } from '../src/server/planning/schedule.ts'
import { checkPlan, fallbackPlan, readDryRun } from '../src/server/planning/validate.ts'
import { HISTORY_DIR, MASTER, SIM_DIR } from './kit.ts'

const history = loadHistory(HISTORY_DIR)
let sim: RunningSimulator
let client: FactoryClient

beforeAll(async () => {
  sim = await startSimulator(SIM_DIR, resolve(SIM_DIR, 'scenarios', 'practice1.json'))
  client = new FactoryClient(sim.url)
})
afterAll(() => sim?.stop())

describe('the twin follows the simulator\'s arithmetic', () => {
  it('floors and rounds like Python', () => {
    expect(pyFloorDiv(16, 0.01)).toBe(1599)
    expect(pyFloorDiv(480, 0.45)).toBe(1066)
    expect(pyRound(2.5)).toBe(2)
    expect(pyRound(3.5)).toBe(4)
    expect(pyRound(99.49999)).toBe(99)
  })

  it('predicts the same good units as the simulator\'s dry run for the planned day', async () => {
    const briefing = await client.briefing()
    const planned = makePlan(MASTER, briefing, [], history)
    const outcome = await client.dryRun(planned.plan)
    const twin = planned.schedule.result.runs[briefing.day]!
    for (const run of outcome.runs) {
      const predicted = twin.find(t => t.order === run.order && t.station === run.station)!
      expect(run.done, `${run.order}/${run.station}`).toBe(predicted.good)
    }
  })

  it('replays a given plan the same way (fixed first day)', async () => {
    const briefing = await client.briefing()
    const plan = fallbackPlan(briefing, MASTER)
    const outcome = await client.dryRun(plan)
    const state = buildState(MASTER, briefing, [])
    const twin = runTwin(state, { rule: RULES[0]!, fixedFirstDay: plan.runs, horizon: briefing.day })
    const good = (twin.runs[briefing.day] ?? []).reduce((s, r) => s + r.good, 0)
    expect(good).toBe(outcome.runs.reduce((s, r) => s + r.done, 0))
  })
})

describe('breakdown estimates', () => {
  it('pads a hedged "about 2 days" by half a day', () => {
    const loss = breakdownLoss({ kind: 'breakdown', station: 'S2', start_day: 6, duration_days: 2, fraction_lost: 1, already_fixed: false, hours_lost: null }, 480, true)
    expect(loss).toEqual({ 6: 480, 7: 480, 8: 240 })
  })

  it('takes a firm estimate as stated and a fixed station as history', () => {
    expect(breakdownLoss({ kind: 'breakdown', station: 'S1', start_day: 19, duration_days: 1, fraction_lost: 1, already_fixed: false, hours_lost: null }, 480, false))
      .toEqual({ 19: 480 })
    expect(breakdownLoss({ kind: 'breakdown', station: 'S5', start_day: 11, duration_days: null, fraction_lost: 1, already_fixed: true, hours_lost: 6 }, 720, true))
      .toEqual({ 11: 360 })
  })
})

describe('plan checks before sending', () => {
  it('refuses an unknown order, a station the product does not use, too many starts, bad overtime and an unknown supplier', async () => {
    const briefing = await client.briefing()
    const o = briefing.orders.find(x => x.product === 'GW300')!
    const bad = { day: briefing.day, overtime: { S2: 60 }, runs: [{ order: 'O9999', station: 'S1', qty: 10 }, { order: o.id, station: 'S1', qty: o.qty * 2 },
      { order: briefing.orders.find(x => x.product === 'PM400')!.id, station: 'S1', qty: 5 }],
      purchases: [{ material: 'LABEL', supplier: 'PACIFIC-ASIA', qty: 100, expedite: false }] }
    const v = checkPlan(bad, briefing, MASTER, { maxPurchaseValue: 100_000 })
    expect(v.ok).toBe(false)
    expect(v.errors.join(' | ')).toMatch(/not an open order/)
    expect(v.errors.join(' | ')).toMatch(/115%/)
    expect(v.errors.join(' | ')).toMatch(/PM400 does not use S1/)
    expect(v.errors.join(' | ')).toMatch(/does not supply LABEL/)
    expect(checkPlan({ ...bad, runs: [], purchases: [], overtime: { S2: 500 } }, briefing, MASTER, { maxPurchaseValue: 1 }).ok).toBe(false)
  })

  it('passes the planner\'s own plan, including the simulator\'s dry run', async () => {
    const briefing = await client.briefing()
    const planned = makePlan(MASTER, briefing, [], history)
    const v = readDryRun(checkPlan(planned.plan, briefing, MASTER, { maxPurchaseValue: 500_000 }), await client.dryRun(planned.plan))
    expect(v.errors).toEqual([])
  })
})

describe('the planner against the baseline', () => {
  it('runs practice2 well below the baseline\'s cost of RM 63,310', async () => {
    const own = await startSimulator(SIM_DIR, resolve(SIM_DIR, 'scenarios', 'practice2.json'))
    try {
      const c = new FactoryClient(own.url)
      for (;;) {
        const b = await c.briefing()
        if (b.finished) break
        await c.submit(makePlan(MASTER, b, [], history).plan)
      }
      const report = await c.report()
      // Without reading the messages the planner still beats the baseline; reading them is tested in workflow.test.ts.
      expect(report.total_cost).toBeLessThan(63_310 * 0.8)
    }
    finally {
      own.stop()
    }
  }, 300_000)
})
