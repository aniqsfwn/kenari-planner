<script setup lang="ts">
const { state, updatedAt, refresh, error } = useLive()
const { user } = useUserSession()
const hydrated = useHydrated()
const planner = computed(() => user.value?.role === 'planner')
const plan = computed(() => state.value?.plan ?? null)
const view = computed(() => plan.value?.view ?? null)
const pending = computed(() => plan.value?.flags.filter(f => f.status === 'pending') ?? [])
const decided = computed(() => plan.value?.flags.filter(f => f.status !== 'pending') ?? [])
const busy = ref('')
const message = ref('')
const failure = ref('')

async function decide(item: string, decision: 'approved' | 'rejected') {
  busy.value = item
  failure.value = ''
  const { error: failed } = await api('/api/decisions', { method: 'POST', body: { item, decision } })
  busy.value = ''
  if (failed) failure.value = failed
  await refresh()
}
async function replan() {
  busy.value = 'replan'
  await api('/api/replan', { method: 'POST', body: {} })
  busy.value = ''
  await refresh()
}
async function submit() {
  if (pending.value.length && !confirm(`${pending.value.length} decision(s) are not approved and will be left out of the plan. Submit anyway?`)) return
  busy.value = 'submit'
  failure.value = ''
  message.value = ''
  const { data, error: failed } = await api<{ held: string[], fallback: boolean }>('/api/submit', { method: 'POST', body: { reason: '' } })
  busy.value = ''
  if (failed) failure.value = failed
  else if (data) message.value = `Plan submitted.${data.held.length ? ` Left out: ${data.held.join('; ')}.` : ''}${data.fallback ? ' The checked plan failed, so the safe baseline plan was sent.' : ''}`
  await refresh()
}
</script>

<template>
  <section>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-if="!plan" class="card"><h1>Waiting for the first plan</h1><p class="muted">The planner reads the factory's briefing and messages and plans the day. This page fills in by itself.</p></div>
    <template v-else-if="view">
      <div class="page-head">
        <h1>Plan for day {{ view.day }}<span class="when">{{ view.date }}, version {{ plan.version }}</span></h1>
        <div class="actions">
          <NuxtLink v-if="state && state.versions.length > 1" class="button secondary" :to="`/changes?a=${state.versions[1]!.id}&b=${state.versions[0]!.id}`">Before and after</NuxtLink>
          <button v-if="planner" class="secondary" type="button" :disabled="!hydrated || busy !== ''" @click="replan">{{ busy === 'replan' ? 'Re-planning…' : 'Re-plan now' }}</button>
          <button v-if="planner" type="button" :disabled="!hydrated || busy !== '' || plan.status === 'submitted' || state?.link.clock?.plan_submitted_today" @click="submit">
            {{ plan.status === 'submitted' ? 'Submitted' : busy === 'submit' ? 'Submitting…' : 'Submit plan' }}
          </button>
        </div>
      </div>
      <p class="lede">Made at {{ new Date(plan.createdAt).toLocaleTimeString() }} in {{ plan.replanMs }} ms, cause: {{ plan.trigger.replace('simulator: ', 'factory, ') }}.<span v-if="updatedAt"> Screen updated {{ updatedAt.toLocaleTimeString() }}.</span></p>
      <p v-if="message" class="ok" role="status">{{ message }}</p>
      <p v-if="failure" class="error" role="alert">{{ failure }}</p>

      <div class="card summary">
        <p class="lead">{{ plan.explanation.summary }}</p>
        <p class="muted small">{{ plan.explanation.summaryBy === 'ai' ? 'Summary worded by the AI model from the figures below and checked against them.' : 'Summary written by the planning code.' }}</p>
      </div>

      <div class="figures card">
        <div><span class="label">Cost so far</span><span class="figure">{{ rm(view.costSoFar) }}</span></div>
        <div><span class="label">Late penalties predicted to day {{ view.lastDay }}</span><span class="figure">{{ rm(view.kpi.penalty) }}</span></div>
        <div><span class="label">Orders predicted late</span><span class="figure" :class="{ warn: view.kpi.lateOrders }">{{ view.kpi.lateOrders }} of {{ view.kpi.openOrders }}</span></div>
        <div><span class="label">Orders with no slack</span><span class="figure">{{ view.kpi.atRisk }}</span></div>
        <div><span class="label">Overtime planned to day {{ view.lastDay }}</span><span class="figure">{{ rm(view.kpi.overtime) }}</span></div>
        <div><span class="label">Expedite premium today</span><span class="figure">{{ rm(view.kpi.expedite) }}</span></div>
      </div>

      <div class="card" :class="{ attention: pending.length }">
        <h2>Needs a planner's decision<span v-if="pending.length" class="muted small">, {{ pending.length }} waiting</span></h2>
        <p v-if="!pending.length" class="muted">Nothing waits for approval.</p>
        <ul class="plain">
          <li v-for="f in pending" :key="f.item" class="flag-item">
            <div><strong>{{ f.title }}</strong><br><span class="small">{{ f.detail }}</span></div>
            <div v-if="planner" class="actions">
              <button type="button" :disabled="!hydrated || busy !== ''" @click="decide(f.item, 'approved')">{{ f.kind === 'fact' ? 'Confirm' : 'Approve' }}</button>
              <button type="button" class="secondary" :disabled="!hydrated || busy !== ''" @click="decide(f.item, 'rejected')">Reject</button>
            </div>
          </li>
        </ul>
        <p v-if="pending.length" class="muted small">Not approved by submission time: purchases are left out and overtime is capped at {{ state?.thresholds.overtimeMin }} minutes. Facts waiting for confirmation from a message that gave instructions are not used.</p>
        <details v-if="decided.length">
          <summary class="small">Decided today ({{ decided.length }})</summary>
          <ul class="plain small"><li v-for="f in decided" :key="f.item"><span :class="['badge', f.status]">{{ f.status }}</span> {{ f.title }}</li></ul>
        </details>
      </div>

      <div class="two">
        <div class="card">
          <h2>What changed and its effect</h2>
          <p v-if="!plan.explanation.changes.length" class="muted">No new messages or order changes since the previous plan.</p>
          <ul class="plain changes">
            <li v-for="(c, i) in plan.explanation.changes" :key="i"><strong>{{ c.title }}</strong> <span v-if="c.messageId" class="ref">(message {{ c.messageId }})</span><br>{{ c.effect }}</li>
          </ul>
          <NuxtLink to="/changes" class="small">See every message and plan version</NuxtLink>
        </div>
        <div class="card">
          <h2>Risks</h2>
          <p v-if="!plan.explanation.risks.length" class="muted">No order is predicted late.</p>
          <ul class="risks"><li v-for="(r, i) in plan.explanation.risks" :key="i">{{ r }}</li></ul>
          <h2>Decisions in this plan</h2>
          <ul><li v-for="(d, i) in plan.explanation.decisions" :key="i">{{ d }}</li></ul>
        </div>
      </div>

      <div v-if="plan.validation.errors.length || plan.validation.warnings.length" class="card">
        <h2>Plan checks</h2>
        <p v-for="(e, i) in plan.validation.errors" :key="`e${i}`" class="error">{{ e }}</p>
        <p v-for="(w, i) in plan.validation.warnings" :key="`w${i}`" class="flag">{{ w }}</p>
      </div>
    </template>
  </section>
</template>
