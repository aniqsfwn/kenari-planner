<script setup lang="ts">
import type { PlanDiff } from '../../server/planning/compare'

interface Message { id: number, msgId: string, day: number, sender: string, channel: string, text: string, receivedAt: string, readBy: string | null,
  uncertain: boolean, givesInstructions: boolean, summary: string | null, problems: string[],
  facts: { id: number, kind: string, data: Record<string, unknown>, source: string, status: string, problems: string[] }[] }
interface PlanItem { id: number, day: number, version: number, trigger: string, createdAt: string, status: string, replanMs: number, kpi: { penalty: number, lateOrders: number } }

const route = useRoute()
const { state } = useLive()
const messages = ref<Message[]>([])
const plans = ref<PlanItem[]>([])
const diff = ref<PlanDiff | null>(null)
const a = ref<number | null>(route.query.a ? Number(route.query.a) : null)
const b = ref<number | null>(route.query.b ? Number(route.query.b) : null)

async function load() {
  const [m, p] = await Promise.all([api<{ messages: Message[] }>('/api/messages'), api<{ plans: PlanItem[] }>('/api/plans')])
  messages.value = m.data?.messages ?? []
  plans.value = p.data?.plans ?? []
  if (!a.value && plans.value.length > 1) {
    b.value = plans.value[0]!.id
    a.value = plans.value[1]!.id
  }
  await compare()
}
async function compare() {
  if (!a.value || !b.value) return
  const { data } = await api<{ diff: PlanDiff }>(`/api/plans/compare?a=${a.value}&b=${b.value}`)
  diff.value = data?.diff ?? null
}
onMounted(load)
watch(() => state.value?.plan?.id, load)
const fmt = (d: Record<string, unknown>) => Object.entries(d).filter(([k, v]) => k !== 'kind' && v !== null).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ')
const arrow = (x: number | null, y: number | null) => `${x ?? '–'} → ${y ?? '–'}`
</script>

<template>
  <section>
    <div class="page-head"><h1>What changed and why</h1></div>
    <p class="lede">Every message with what was read from it, and any two plan versions side by side.</p>
    <div class="two">
      <div class="card">
        <h2>Messages and what was read from them</h2>
        <p class="small muted">Every inbox message is read by rules at once and by the AI model in the background. A fact is checked against the master data and the message text before the plan uses it. A message that tries to give instructions is held until a planner confirms it.</p>
        <p v-if="!messages.length" class="muted">No messages yet.</p>
        <article v-for="m in messages" :key="m.id" class="message">
          <div class="row-between small">
            <strong>{{ m.msgId }}, day {{ m.day }}, {{ m.sender }} by {{ m.channel }}</strong>
            <span class="actions">read by {{ m.readBy === 'ai' ? 'AI model + checks' : 'rules' }} <span v-if="m.uncertain" class="badge pending">uncertain</span> <span v-if="m.givesInstructions" class="badge late">gives instructions</span></span>
          </div>
          <p class="quote">{{ m.text }}</p>
          <ul class="plain small">
            <li v-for="f in m.facts" :key="f.id">
              <span :class="['badge', f.status]">{{ f.status }}</span> <strong>{{ f.kind.replace('_', ' ') }}</strong> {{ fmt(f.data) }} <span class="muted">({{ f.source }})</span>
              <span v-for="(p, i) in f.problems" :key="i" class="flag"><br>{{ p }}</span>
            </li>
            <li v-if="!m.facts.length" class="muted">No change for the plan in this message.</li>
          </ul>
        </article>
      </div>
      <div>
        <div class="card">
          <h2>Before and after a re-plan</h2>
          <div class="grid3">
            <label>Before <select v-model.number="a" @change="compare"><option v-for="p in plans" :key="p.id" :value="p.id">Day {{ p.day }} version {{ p.version }}, {{ new Date(p.createdAt).toLocaleTimeString() }}</option></select></label>
            <label>After <select v-model.number="b" @change="compare"><option v-for="p in plans" :key="p.id" :value="p.id">Day {{ p.day }} version {{ p.version }}, {{ new Date(p.createdAt).toLocaleTimeString() }}</option></select></label>
          </div>
          <template v-if="diff">
            <p class="small muted">After: {{ diff.after.trigger }}</p>
            <table class="small">
              <thead><tr><th>Measure</th><th class="num">Before</th><th class="num">After</th></tr></thead>
              <tbody><tr v-for="k in diff.kpi" :key="k.name" :class="{ flagged: k.after > k.before }"><th scope="row">{{ k.name }}</th><td class="num">{{ num(k.before) }}</td><td class="num">{{ num(k.after) }}</td></tr></tbody>
            </table>
            <h3>Orders that finish on another day</h3>
            <p v-if="!diff.orders.length" class="muted small">None.</p>
            <ul class="small"><li v-for="o in diff.orders" :key="o.order">{{ o.order }}: finish day {{ arrow(o.before, o.after) }}<span v-if="o.lateAfter !== o.lateBefore">, late {{ o.lateBefore }} → {{ o.lateAfter }} day(s)</span></li></ul>
            <h3>Runs for the day</h3>
            <p v-if="!diff.runs.length" class="muted small">Unchanged.</p>
            <ul class="small"><li v-for="r in diff.runs" :key="`${r.station}${r.order}`">{{ r.station }} {{ r.order }}: {{ r.before }} → {{ r.after }}</li></ul>
            <h3>Overtime and purchases</h3>
            <ul class="small">
              <li v-for="o in diff.overtime" :key="o.station">{{ o.station }} overtime {{ o.before }} → {{ o.after }} min</li>
              <li v-for="p in diff.purchases" :key="`${p.material}${p.expedite}`">{{ p.material }}{{ p.expedite ? ' (expedite)' : '' }}: {{ p.before }} → {{ p.after }}</li>
              <li v-if="!diff.overtime.length && !diff.purchases.length" class="muted">Unchanged.</li>
            </ul>
          </template>
          <p v-else class="muted small">Two plan versions are needed to compare.</p>
        </div>
        <div class="card">
          <h2>Plan versions</h2>
          <table class="small">
            <thead><tr><th>Day</th><th>v</th><th>When</th><th>Trigger</th><th class="num">Re-plan</th><th>Status</th></tr></thead>
            <tbody><tr v-for="p in plans.slice(0, 40)" :key="p.id"><td>{{ p.day }}</td><td>{{ p.version }}</td><td>{{ new Date(p.createdAt).toLocaleTimeString() }}</td><td>{{ p.trigger }}</td><td class="num">{{ p.replanMs }} ms</td><td><span :class="['badge', p.status]">{{ p.status }}</span></td></tr></tbody>
          </table>
        </div>
      </div>
    </div>
  </section>
</template>
