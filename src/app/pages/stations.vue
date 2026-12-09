<script setup lang="ts">
const { state } = useLive()
const view = computed(() => state.value?.plan?.view ?? null)
const pct = (a: number, b: number) => `${Math.min(100, Math.round(100 * a / Math.max(1, b)))}%`
</script>

<template>
  <section>
    <div class="page-head"><h1>Stations<span v-if="view" class="when">day {{ view.day }}</span></h1></div>
    <p class="lede">Capacity is minutes per day after known breakdowns. A hedged repair estimate ("about 2 days") is planned with half a day extra. The bar shows the load this plan puts on the station today, with overtime beyond the line.</p>
    <div v-if="view" class="stations">
      <article v-for="s in view.stations" :id="s.id" :key="s.id" :class="['card', 'station', s.status.toLowerCase()]">
        <div class="row-between">
          <h2>{{ s.id }} {{ s.name }}</h2>
          <span :class="['badge', s.status.toLowerCase()]">{{ s.status === 'UP' ? 'Running' : s.status === 'DOWN' ? 'Down' : 'Reduced' }}</span>
        </div>
        <p v-if="s.returnDay" class="warn">Expected back on day {{ s.returnDay }}</p>
        <p class="small">Capacity today {{ s.capacity }} min<span v-if="s.lossToday"> ({{ s.lossToday }} lost)</span>, planned {{ s.plannedMinutes }} min<span v-if="s.overtime">, overtime <strong>{{ s.overtime }} min</strong></span></p>
        <div class="load" :title="`${s.plannedMinutes} of ${s.capacity} minutes`">
          <span class="used" :style="{ width: pct(Math.min(s.plannedMinutes, s.capacity), s.capacity + 120) }" />
          <span class="ot" :style="{ left: pct(Math.min(s.plannedMinutes, s.capacity), s.capacity + 120), width: pct(Math.max(0, s.plannedMinutes - s.capacity), s.capacity + 120) }" />
          <span class="line" :style="{ left: pct(s.capacity, s.capacity + 120) }" />
        </div>
        <table class="small">
          <thead><tr><th>Day</th><th v-for="n in s.next" :key="n.day" class="num">{{ n.day }}</th></tr></thead>
          <tbody><tr><th scope="row">Capacity</th><td v-for="n in s.next" :key="n.day" :class="['num', { warn: n.loss > 0 }]">{{ n.capacity }}</td></tr></tbody>
        </table>
        <p v-if="s.source" class="small source">From message {{ s.source.messageId }}: “{{ s.source.text }}”</p>
        <details>
          <summary class="small">Running order today ({{ s.runs.length }})</summary>
          <ol class="small"><li v-for="(r, i) in s.runs" :key="i">{{ r.order }} {{ r.product }} × {{ r.qty }} ({{ r.minutes }} min{{ r.setup ? `, setup ${r.setup}` : '' }})</li></ol>
        </details>
      </article>
    </div>
  </section>
</template>
