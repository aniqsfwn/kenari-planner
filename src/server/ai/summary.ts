import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Explanation, FlagView } from '../../shared/view.ts'
import { cachedReply, fill, loadPrompt, recordCall, withRetry, type ChatModel } from './models.ts'

// The model rewords the code's explanation into a short summary. It adds no facts: every number and code it writes
// must already be in the data it was given, or the code's own summary is kept.

export const SUMMARY_PROMPT = 'summary_v1'

/** Numbers and codes in a text that do not appear in the data: anything here was made up. */
export function unsupported(summary: string, data: string): string[] {
  const out: string[] = []
  const nums = new Set([...data.matchAll(/\d+(?:\.\d+)?/g)].map(m => Number(m[0])))
  // A number inside a code (O0099, S2, IC-WIFI2) is checked as part of its code, not on its own.
  for (const m of summary.matchAll(/(?<![\w-])\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, ''))
    if (!nums.has(n)) out.push(m[0])
  }
  for (const m of summary.matchAll(/\b(?:O\d{4}|S\d|[A-Z]{2,}\d*-[A-Z0-9-]+|PO\d{4}|[A-Z]{2}\d{3})\b/g)) {
    if (!data.includes(m[0])) out.push(m[0])
  }
  return out
}

export async function summarise(db: DatabaseSync | null, models: ChatModel[], promptDir: string, e: Explanation, flags: FlagView[], ref: string,
  timeoutMs: number): Promise<Explanation> {
  if (!models.length) return e
  const prompt = loadPrompt(promptDir, SUMMARY_PROMPT)
  const data = JSON.stringify({ headline: e.headline, changes: e.changes.slice(0, 6), risks: e.risks.slice(0, 6), decisions: e.decisions.slice(0, 8),
    waiting_for_approval: flags.filter(f => f.status === 'pending').map(f => f.title) })
  const input = fill(prompt.user, { data })
  const cacheKey = createHash('sha256').update(`${prompt.version}\n${input}`).digest('hex')
  const cached = db ? cachedReply(db, cacheKey) : null
  const accept = (text: string): string | null => {
    try {
      const summary = String((JSON.parse(text) as { summary?: unknown }).summary ?? '').trim()
      return summary.length >= 20 && summary.length <= 900 && unsupported(summary, data).length === 0 ? summary : null
    }
    catch {
      return null
    }
  }
  if (cached && accept(cached)) return { ...e, summary: accept(cached)!, summaryBy: 'ai' }
  for (const model of models.filter(m => !m.local)) {
    const t0 = performance.now()
    try {
      const reply = await withRetry(() => model.complete(prompt.system, input, true), timeoutMs, Math.max(5_000, timeoutMs / 2))
      const summary = accept(reply.text)
      let problems: string[] = []
      if (!summary) {
        try {
          problems = [`unsupported: ${unsupported(String((JSON.parse(reply.text) as { summary?: unknown }).summary ?? ''), data).join(', ') || 'format'}`]
        }
        catch {
          problems = ['not JSON']
        }
      }
      if (db) {
        recordCall(db, { purpose: 'summary', ref, promptVersion: prompt.version, model: model.name, local: model.local, input, reply, valid: Boolean(summary),
          writtenBy: summary ? 'ai' : 'code', problems, seconds: Math.round(performance.now() - t0) / 1000, cacheKey })
      }
      if (summary) return { ...e, summary, summaryBy: 'ai' }
    }
    catch (error) {
      if (db) {
        recordCall(db, { purpose: 'summary', ref, promptVersion: prompt.version, model: model.name, local: model.local, input, valid: false, writtenBy: 'code',
          problems: [(error as Error).message.slice(0, 200)], seconds: Math.round(performance.now() - t0) / 1000 })
      }
    }
  }
  return e
}
