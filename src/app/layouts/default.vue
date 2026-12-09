<script setup lang="ts">
const { loggedIn, user, clear } = useUserSession()
const { state } = useLive()
const links = [
  { to: '/', label: 'Today\'s plan' }, { to: '/orders', label: 'Job queue' }, { to: '/materials', label: 'Materials' },
  { to: '/stations', label: 'Stations' }, { to: '/changes', label: 'What changed' },
]
const ROLE = { viewer: 'Viewer', planner: 'Planner', admin: 'Administrator' } as Record<string, string>
const pending = computed(() => state.value?.plan?.flags.filter(f => f.status === 'pending').length ?? 0)
const clock = computed(() => state.value?.link.clock)
const stations = computed(() => state.value?.plan?.view.stations ?? [])
async function logout() {
  await $fetch('/api/auth/logout', { method: 'POST', body: {} })
  await clear()
  await navigateTo('/login')
}
</script>

<template>
  <div :class="['shell', { bare: !loggedIn }]">
    <a class="skip" href="#main">Skip to content</a>
    <aside v-if="loggedIn" class="rail">
      <div class="mark"><span class="mark-name">Kenari</span><span class="mark-sub">Production planning</span></div>
      <nav aria-label="Main">
        <NuxtLink v-for="l in links" :key="l.to" :to="l.to">
          {{ l.label }}<span v-if="l.to === '/' && pending" class="count" aria-live="polite" :aria-label="`${pending} decisions waiting`">{{ pending }}</span>
        </NuxtLink>
        <NuxtLink v-if="user?.role === 'admin'" to="/admin">Administration</NuxtLink>
      </nav>
      <div v-if="state" class="feed" role="status">
        <div><span :class="['lamp', state.link.simulator === 'connected' ? 'on' : 'off']" />Factory {{ state.link.simulator === 'connected' ? 'connected' : 'not reachable' }}</div>
        <div v-if="clock"><span class="lamp on" />Day {{ clock.day }}, {{ clock.mode === 'auto' ? (clock.paused ? 'clock paused' : `${Math.round(clock.seconds_left_in_day ?? 0)} s left`) : 'manual clock' }}</div>
        <div v-if="clock"><span :class="['lamp', clock.plan_submitted_today ? 'on' : 'wait']" />Plan {{ clock.plan_submitted_today ? 'sent for today' : 'not sent yet' }}</div>
        <div><span :class="['lamp', state.link.stream === 'connected' ? 'on' : 'wait']" />Live updates {{ state.link.stream === 'connected' ? 'on' : 'reconnecting' }}</div>
        <div><span :class="['lamp', state.ai.configured ? 'on' : 'wait']" />{{ state.ai.configured ? `AI ${state.ai.model}, US$ ${state.ai.spentTodayUsd.toFixed(4)} today` : 'AI off, rules only' }}</div>
        <div v-if="state.lastError" class="alert"><span class="lamp off" />Last re-plan failed: {{ state.lastError }}</div>
      </div>
      <div class="who">
        <span>{{ user?.name }}</span><small>{{ ROLE[user?.role ?? ''] ?? user?.role }}</small>
        <button class="link" type="button" @click="logout">Sign out</button>
      </div>
    </aside>
    <div class="work">
      <LineStrip v-if="loggedIn && stations.length" :stations="stations" />
      <main id="main"><slot /></main>
    </div>
  </div>
</template>
