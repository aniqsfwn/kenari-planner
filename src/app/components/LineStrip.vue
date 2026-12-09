<script setup lang="ts">
import type { StationView } from '../../shared/view'

// The production line as one strip: each station in routing order, its state today and the load this plan puts on it.
const props = defineProps<{ stations: StationView[] }>()
const state = (s: StationView) => s.status === 'DOWN'
  ? (s.returnDay ? `Down, back day ${s.returnDay}` : 'Down')
  : s.status === 'DEGRADED' ? (s.returnDay ? `Reduced, full day ${s.returnDay}` : 'Reduced') : 'Running'
const load = (s: StationView) => Math.min(100, Math.round(100 * s.plannedMinutes / Math.max(1, s.capacity + s.overtime)))
const overloaded = (s: StationView) => s.overtime > 0
const label = (s: StationView) => `${s.id} ${s.name}: ${state(s)}, ${s.plannedMinutes} of ${s.capacity} minutes planned${s.overtime ? ` with ${s.overtime} minutes overtime` : ''}`
const list = computed(() => props.stations)
</script>

<template>
  <nav class="prodline" aria-label="Production line today">
    <NuxtLink v-for="s in list" :key="s.id" :to="`/stations#${s.id}`" :class="['seg', s.status.toLowerCase()]" :aria-label="label(s)" :title="label(s)">
      <span class="seg-head"><span class="seg-code">{{ s.id }}</span><span class="seg-state">{{ state(s) }}</span></span>
      <span class="seg-name">{{ s.name }}</span>
      <span class="seg-load"><span :class="{ over: overloaded(s) }" :style="{ width: `${load(s)}%` }" /></span>
    </NuxtLink>
  </nav>
</template>
