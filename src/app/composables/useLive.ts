import type { FlagView, PlanView, Explanation } from '../../shared/view'

export interface LiveState {
  link: { simulator: string, stream: string, lastEventAt: string | null, lastPollAt: string | null,
    clock: { mode: string, paused: boolean, day: number, seconds_left_in_day: number | null, plan_submitted_today: boolean, day_seconds: number } | null }
  plan: null | { id: number, day: number, version: number, trigger: string, createdAt: string, status: string, plan: { runs: { order: string, station: string, qty: number }[],
    overtime: Record<string, number>, purchases: { material: string, supplier: string, qty: number, expedite: boolean }[] }, view: PlanView, explanation: Explanation,
    flags: FlagView[], validation: { ok: boolean, errors: string[], warnings: string[] }, replanMs: number, submittedAt: string | null }
  versions: { id: number, version: number, trigger: string, createdAt: string, status: string, replanMs: number }[]
  lastError: string | null
  ai: { configured: boolean, model: string | null, spentTodayUsd: number, capUsd: number }
  thresholds: { expediteRm: number, purchaseRm: number, overtimeMin: number }
}

// The shared live state of every planner screen: read once, then re-read whenever the server says something changed
// (a new plan, a message, a decision, a submission). If the event stream drops, a slow poll keeps the screen current.
const state = ref<LiveState | null>(null)
const error = ref('')
const updatedAt = ref<Date | null>(null)
let source: EventSource | null = null
let timer: ReturnType<typeof setInterval> | undefined
let users = 0
let pending: ReturnType<typeof setTimeout> | undefined

async function refresh() {
  const { data, error: failed } = await api<LiveState>('/api/state')
  if (data) {
    state.value = data
    updatedAt.value = new Date()
    error.value = ''
  }
  else if (failed) error.value = failed
}

function soon() {
  clearTimeout(pending)
  pending = setTimeout(refresh, 150)
}

function start() {
  if (source) return
  refresh()
  source = new EventSource('/api/stream')
  for (const e of ['plan', 'summary', 'messages', 'facts', 'decision', 'submitted', 'run', 'finished', 'error', 'clock']) source.addEventListener(e, soon)
  timer = setInterval(refresh, 15_000)
}

function stop() {
  source?.close()
  source = null
  clearInterval(timer)
}

export function useLive() {
  const { loggedIn } = useUserSession()
  onMounted(() => {
    users++
    if (users === 1 && loggedIn.value) start()
  })
  onBeforeUnmount(() => {
    users--
    if (users === 0) stop()
  })
  // Signing in (or out) on a page that is already open starts (or stops) the live updates.
  watch(loggedIn, (now) => {
    if (now && users > 0) start()
    if (!now) {
      stop()
      state.value = null
    }
  })
  return { state, error, updatedAt, refresh }
}
