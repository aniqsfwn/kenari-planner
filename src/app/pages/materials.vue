<script setup lang="ts">
const { state } = useLive()
const view = computed(() => state.value?.plan?.view ?? null)
const filter = ref<'attention' | 'all'>('attention')
const materials = computed(() => (view.value?.materials ?? []).filter(m => filter.value === 'all' || m.status === 'short' || m.status === 'covered' || m.buys.length || m.onOrder.some(o => o.delayed || o.overdue) || m.holds.length))
const peak = computed(() => Math.max(1, ...materials.value.flatMap(m => m.need.map((n, i) => n + (m.forecast[i] ?? 0)))))
const open = ref<string | null>(null)
const height = (v: number, m: number) => `${Math.max(v > 0 ? 2 : 0, Math.round(36 * v / m))}px`
</script>

<template>
  <section>
    <div class="page-head">
      <h1>Materials<span v-if="view" class="when">day {{ view.day }}</span></h1>
      <div class="toggle" role="group" aria-label="Show">
        <button type="button" :aria-pressed="filter === 'attention'" @click="filter = 'attention'">Needs attention</button>
        <button type="button" :aria-pressed="filter === 'all'" @click="filter = 'all'">All materials</button>
      </div>
    </div>
    <p class="lede">
      Need per day for the next {{ view?.materials[0]?.need.length ?? 10 }} days: dark = planned production of known orders, light = expected new orders (from 60 days of history).
      Arrivals show the day the supplier promised and the day it will really arrive after the delays announced in messages.
    </p>
    <div v-if="view" class="card table-wrap">
      <table>
        <thead><tr><th>Material</th><th>Status</th><th class="num">Stock</th><th>Need, next days</th><th>On order (promised → expected)</th><th>Runs short</th><th>Bought today</th><th /></tr></thead>
        <tbody>
          <template v-for="m in materials" :key="m.material">
            <tr :class="{ flagged: m.status === 'short' || m.status === 'covered', soft: m.status === 'covered' }">
              <th scope="row">{{ m.material }}<br><span class="small muted">{{ m.name }}</span></th>
              <td><span :class="['badge', m.status]">{{ m.status === 'short' ? 'short' : m.status === 'covered' ? 'covered by today\'s buy' : m.status === 'watch' ? `covered to day ${(m.shortDayAfter ?? 1) - 1}` : 'ok' }}</span></td>
              <td class="num">{{ num(m.stock, 2) }}<span v-for="h in m.holds" :key="h.day" class="flag"><br>−{{ h.qty }} on hold day {{ h.day }}</span></td>
              <td>
                <span class="spark" :aria-label="`need ${m.need.map(n => Math.round(n)).join(', ')}`">
                  <span v-for="(n, i) in m.need" :key="i" class="col" :title="`day ${view.day + i}: ${Math.round(n)} known + ${Math.round(m.forecast[i] ?? 0)} expected`">
                    <span class="f" :style="{ height: height(m.forecast[i] ?? 0, peak) }" /><span class="k" :style="{ height: height(n, peak) }" />
                  </span>
                </span>
              </td>
              <td class="small">
                <div v-for="o in m.onOrder" :key="o.po">{{ o.po }}: {{ num(o.qty) }} {{ o.supplier }}, day {{ o.promised }}<template v-if="o.expected !== o.promised"> → <strong class="warn">day {{ o.expected }}</strong></template><span v-if="o.overdue" class="warn"> overdue, no news</span></div>
                <span v-if="!m.onOrder.length" class="muted">–</span>
              </td>
              <td>{{ m.shortDay === null ? '–' : `day ${m.shortDay}` }}<span v-if="m.shortDay !== null && m.shortDayAfter !== m.shortDay" class="small muted"><br>after buying: {{ m.shortDayAfter === null ? 'covered' : `day ${m.shortDayAfter}` }}</span></td>
              <td class="small">
                <div v-for="(b, i) in m.buys" :key="i"><strong>{{ num(b.qty) }}</strong> from {{ b.supplier }}<span v-if="b.expedite" class="badge late">expedite +{{ rm(b.premium) }}</span>, arrives day {{ b.arrival }}</div>
                <span v-if="!m.buys.length && m.orderBy !== null" class="muted">{{ m.orderBy > view.day ? `order by day ${m.orderBy}` : 'too late for a normal delivery' }}</span>
              </td>
              <td><button class="link small" type="button" :aria-expanded="open === m.material" @click="open = open === m.material ? null : m.material">{{ open === m.material ? 'Hide' : 'Why' }}</button></td>
            </tr>
            <tr v-if="open === m.material">
              <td colspan="8" class="small">
                <p v-for="(b, i) in m.buys" :key="i">{{ b.reason }}</p>
                <p><strong>Used by:</strong> {{ m.usedBy.length ? m.usedBy.map(u => `${u.order} (${num(u.qty, 1)})`).join(', ') : 'no open order in the plan' }}</p>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
      <p v-if="!materials.length" class="muted">No material needs attention.</p>
    </div>
  </section>
</template>
