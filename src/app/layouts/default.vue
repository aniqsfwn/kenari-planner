<script setup lang="ts">
const { loggedIn, user, clear } = useUserSession()
const { state } = useLive()
const links = [
  { to: '/', label: 'Overview' }, { to: '/orders', label: 'Job queue' }, { to: '/materials', label: 'Materials' },
  { to: '/stations', label: 'Stations' }, { to: '/changes', label: 'What changed' },
]
const pending = computed(() => state.value?.plan?.flags.filter(f => f.status === 'pending').length ?? 0)
const clock = computed(() => state.value?.link.clock)
async function logout() {
  await $fetch('/api/auth/logout', { method: 'POST', body: {} })
  await clear()
  await navigateTo('/login')
}
</script>

<template>
  <div>
    <a class="skip" href="#main">Skip to content</a>
    <header class="bar">
      <strong>Kenari Electronics · Planner</strong>
      <nav v-if="loggedIn" aria-label="Main">
        <NuxtLink v-for="l in links" :key="l.to" :to="l.to">{{ l.label }}</NuxtLink>
        <NuxtLink v-if="user?.role === 'admin'" to="/admin">Administration</NuxtLink>
        <NuxtLink v-if="pending" to="/" class="pill" aria-live="polite">{{ pending }} decision(s) waiting</NuxtLink>
        <span class="who">{{ user?.name }} ({{ user?.role }})</span>
        <button class="link" type="button" @click="logout">Sign out</button>
      </nav>
    </header>
    <div v-if="loggedIn && state" class="status" role="status">
      <span :class="['dot', state.link.simulator === 'connected' ? 'ok' : 'bad']" />
      Factory {{ state.link.simulator === 'connected' ? 'connected' : 'not reachable' }}
      <template v-if="clock">
        · Day {{ clock.day }} · {{ clock.mode === 'auto' ? `auto clock, ${clock.paused ? 'paused' : `${Math.round(clock.seconds_left_in_day ?? 0)} s left`}` : 'manual clock' }}
        · plan {{ clock.plan_submitted_today ? 'submitted' : 'not yet submitted' }}
      </template>
      · live updates {{ state.link.stream === 'connected' ? 'on' : 'reconnecting' }}
      · AI {{ state.ai.configured ? `${state.ai.model}, US$ ${state.ai.spentTodayUsd.toFixed(4)} today` : 'off (rules only)' }}
      <span v-if="state.lastError" class="warn"> · last re-plan failed: {{ state.lastError }}</span>
    </div>
    <main id="main"><slot /></main>
  </div>
</template>
