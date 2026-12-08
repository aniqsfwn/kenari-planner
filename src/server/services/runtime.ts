import type { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { CloudModel, LocalModel, type ChatModel } from '../ai/models.ts'
import { sharedDb } from '../db/db.ts'
import { FactoryClient } from '../factory/client.ts'
import { loadHistory } from '../planning/forecast.ts'
import { settings } from '../settings.ts'
import { PlanningService } from './planning.ts'

// The objects the server shares: one database connection, one simulator client, the models and the planning service.

let service: PlanningService | null = null

export const db = (): DatabaseSync => sharedDb(settings().dbPath)

export function models(): ChatModel[] {
  const s = settings()
  const list: ChatModel[] = []
  if (s.llmApiKey) list.push(new CloudModel(s, s.aiTimeoutMs))
  if (s.localLlmModel) list.push(new LocalModel(s))
  return list
}

export function planning(): PlanningService {
  if (!service) {
    const s = settings()
    service = new PlanningService({
      db: db(), client: new FactoryClient(s.simUrl, s.simTimeoutMs), history: loadHistory(resolve(s.historyDir)), models: models(),
      config: { promptDir: resolve(s.promptDir), aiTimeoutMs: s.aiTimeoutMs, dailyCostCapUsd: s.dailyCostCapUsd, expediteApprovalRm: s.expediteApprovalRm,
        purchaseApprovalRm: s.purchaseApprovalRm, overtimeApprovalMin: s.overtimeApprovalMin },
    })
  }
  return service
}

/** What the worker knows about the simulator connection, shown on every screen and on /api/health. */
export const link = {
  simulator: 'unknown' as 'unknown' | 'connected' | 'down',
  stream: 'off' as 'off' | 'connected' | 'reconnecting',
  lastEventAt: null as string | null,
  lastPollAt: null as string | null,
  clock: null as null | { mode: string, paused: boolean, day: number, seconds_left_in_day: number | null, plan_submitted_today: boolean, day_seconds: number },
}
