<script setup lang="ts">
const { state } = useLive()
const view = computed(() => state.value?.plan?.view ?? null)
const filter = ref<'all' | 'risk'>('all')
const orders = computed(() => (view.value?.orders ?? []).filter(o => filter.value === 'all' || o.risk !== 'ok'))
const stations = computed(() => view.value?.stations.map(s => s.id) ?? [])
const dateOf = (d: number) => `${d}${view.value?.calendar[String(d)] ? `, ${view.value.calendar[String(d)]!.slice(0, 10)}` : ''}`
const share = (done: number, qty: number) => Math.min(100, Math.round(100 * done / Math.max(1, qty)))
</script>

<template>
  <section>
    <div class="page-head">
      <h1>Job queue<span v-if="view" class="when">day {{ view.day }}</span></h1>
      <div class="toggle" role="group" aria-label="Show">
        <button type="button" :aria-pressed="filter === 'all'" @click="filter = 'all'">All open orders</button>
        <button type="button" :aria-pressed="filter === 'risk'" @click="filter = 'risk'">Late or at risk</button>
      </div>
    </div>
    <p class="lede">Late orders first, then due day, then penalty. Progress is good units done at each station the product uses; "Planned today" is what this plan runs.</p>
    <div v-if="view" class="card table-wrap">
      <table class="queue">
        <thead>
          <tr>
            <th>Order</th><th class="num">Qty</th><th>Due</th><th class="num">Penalty a day</th>
            <th v-for="s in stations" :key="s" class="num">{{ s }}</th><th>Finish, predicted</th><th>Risk and why</th><th>Planned today</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="o in orders" :key="o.id" :class="{ flagged: o.risk !== 'ok', soft: o.risk === 'at_risk' }">
            <th scope="row">{{ o.id }} <span v-if="o.rush" class="badge rush">rush</span><br><span class="small muted">{{ o.product }}</span></th>
            <td class="num">{{ num(o.qty) }}</td>
            <td class="date">{{ dateOf(o.due) }}</td>
            <td class="num">{{ rm(o.penalty) }}</td>
            <td v-for="s in stations" :key="s" class="num prog">
              <template v-if="o.progress.find(p => p.station === s)">
                <span class="meter" :title="`${o.progress.find(p => p.station === s)!.done} of ${o.qty} done`"><span :style="{ width: `${share(o.progress.find(p => p.station === s)!.done, o.qty)}%` }" /></span>
                <span class="sr-only">{{ share(o.progress.find(p => p.station === s)!.done, o.qty) }}%</span>
              </template>
              <span v-else class="muted" aria-label="not used">–</span>
            </td>
            <td class="date">{{ o.predicted === null ? 'after the horizon' : dateOf(o.predicted) }}</td>
            <td class="why">
              <span :class="['badge', o.risk]">{{ o.risk === 'late' ? `${o.lateDays} day(s) late` : o.risk === 'at_risk' ? 'at risk' : 'on time' }}</span>
              <span v-if="o.reason" class="small"> {{ o.reason }}</span>
            </td>
            <td class="small">{{ o.today.map(t => `${t.station} ${t.qty}`).join(', ') || '–' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="view" class="card runs">
      <h2>Tomorrow at each station, in running order</h2>
      <div class="grid3">
        <div v-for="s in view.stations" :key="s.id">
          <h3>{{ s.id }} {{ s.name }}</h3>
          <ol class="small"><li v-for="(r, i) in s.runs" :key="i">{{ r.order }} {{ r.product }} × {{ r.qty }} <span class="muted">({{ r.minutes }} min{{ r.setup ? `, ${r.setup} setup` : '' }})</span></li></ol>
          <p v-if="!s.runs.length" class="muted small">Nothing planned.</p>
        </div>
      </div>
    </div>
  </section>
</template>
