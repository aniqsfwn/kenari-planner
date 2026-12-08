<script setup lang="ts">
const { state } = useLive()
const view = computed(() => state.value?.plan?.view ?? null)
const filter = ref<'all' | 'risk'>('all')
const orders = computed(() => (view.value?.orders ?? []).filter(o => filter.value === 'all' || o.risk !== 'ok'))
const stations = computed(() => view.value?.stations.map(s => s.id) ?? [])
const dateOf = (d: number) => `${d}${view.value?.calendar[String(d)] ? ` · ${view.value.calendar[String(d)]!.slice(0, 10)}` : ''}`
const share = (done: number, qty: number) => Math.min(100, Math.round(100 * done / Math.max(1, qty)))
</script>

<template>
  <section>
    <div class="row-between">
      <h1>Job queue <span v-if="view" class="muted">· day {{ view.day }}</span></h1>
      <div class="actions" role="group" aria-label="Show">
        <button type="button" :class="filter === 'all' ? '' : 'secondary'" @click="filter = 'all'">All open orders</button>
        <button type="button" :class="filter === 'risk' ? '' : 'secondary'" @click="filter = 'risk'">Late or at risk</button>
      </div>
    </div>
    <p class="muted small">Sorted by risk, then due day, then penalty. Progress shows good units done at each station the product uses. "Planned today" is what this plan runs.</p>
    <div v-if="view" class="card table-wrap">
      <table class="queue">
        <thead>
          <tr>
            <th>Order</th><th>Product</th><th class="num">Qty</th><th>Due day</th><th class="num">Penalty / day</th>
            <th v-for="s in stations" :key="s" class="num">{{ s }}</th><th>Finish (predicted)</th><th>Risk and why</th><th>Planned today</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="o in orders" :key="o.id" :class="{ flagged: o.risk === 'late' }">
            <th scope="row">{{ o.id }} <span v-if="o.rush" class="badge rush">rush</span></th>
            <td>{{ o.product }}</td>
            <td class="num">{{ num(o.qty) }}</td>
            <td class="date">{{ dateOf(o.due) }}</td>
            <td class="num">{{ rm(o.penalty) }}</td>
            <td v-for="s in stations" :key="s" class="num prog">
              <template v-if="o.progress.find(p => p.station === s)">
                <span class="meter" :title="`${o.progress.find(p => p.station === s)!.done} of ${o.qty}`"><span :style="{ width: `${share(o.progress.find(p => p.station === s)!.done, o.qty)}%` }" /></span>
                <span class="small">{{ share(o.progress.find(p => p.station === s)!.done, o.qty) }}%</span>
              </template>
              <span v-else class="muted">·</span>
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
    <div v-if="view" class="card">
      <h2>Tomorrow at each station (this plan, in running order)</h2>
      <div class="grid3">
        <div v-for="s in view.stations" :key="s.id">
          <h3>{{ s.id }} · {{ s.name }}</h3>
          <ol class="small"><li v-for="(r, i) in s.runs" :key="i">{{ r.order }} {{ r.product }} × {{ r.qty }} <span class="muted">({{ r.minutes }} min{{ r.setup ? `, ${r.setup} setup` : '' }})</span></li></ol>
          <p v-if="!s.runs.length" class="muted small">Nothing planned.</p>
        </div>
      </div>
    </div>
  </section>
</template>
