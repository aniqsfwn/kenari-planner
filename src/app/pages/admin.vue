<script setup lang="ts">
import { newUserSchema, PASSWORD_MIN, ROLE_NAMES, ROLES } from '../../shared/schemas'

interface User { id: number, email: string, name: string, role: keyof typeof ROLE_NAMES, active: boolean, locked: boolean, createdAt: string }
interface Usage { byPrompt: { purpose: string, prompt: string, model: string, calls: number, valid: number, inputTokens: number, outputTokens: number, usd: number, avgSeconds: number }[],
  recent: { at: string, purpose: string, ref: string, model: string, prompt: string, inputTokens: number, outputTokens: number, seconds: number, usd: string | null, valid: number, writtenBy: string, problems: string }[] }
const hydrated = useHydrated()
const users = ref<User[]>([])
const usage = ref<Usage | null>(null)
const audit = ref<{ id: number, at: string, action: string, entity: string, entity_id: string | null, reason: string | null, actor: string | null }[]>([])
const message = ref('')
const error = ref('')
const form = reactive({ email: '', name: '', role: 'planner' as typeof ROLES[number], password: '' })
async function load() {
  const [u, g, a] = await Promise.all([api<{ users: User[] }>('/api/admin/users'), api<Usage>('/api/ai-usage'), api<{ audit: typeof audit.value }>('/api/admin/audit')])
  users.value = u.data?.users ?? []
  usage.value = g.data
  audit.value = a.data?.audit ?? []
  error.value = u.error ?? ''
}
onMounted(load)
async function done(res: { error: string | null, fields: Record<string, string> }, ok: string) {
  message.value = res.error ? (Object.values(res.fields)[0] ?? res.error) : ok
  if (!res.error) await load()
}
async function addUser() {
  const check = newUserSchema.safeParse(form)
  if (!check.success) {
    message.value = check.error.issues[0]!.message
    return
  }
  await done(await api('/api/admin/users', { method: 'POST', body: check.data }), `Account for ${form.email} created.`)
  Object.assign(form, { email: '', name: '', password: '' })
}
const patch = async (u: User, change: Record<string, unknown>, ok: string) => done(await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: change }), ok)
async function resetPassword(u: User) {
  const password = prompt(`New password for ${u.email} (at least ${PASSWORD_MIN} characters)`)
  if (password) await patch(u, { password }, 'Password reset; the user must sign in again.')
}
</script>

<template>
  <div class="page-head"><h1>Administration</h1></div>
  <section class="card">
    <p class="small muted">Administrators manage accounts and see the AI trace and the audit trail. They cannot approve decisions or submit plans.</p>
    <p v-if="message" role="status" class="ok">{{ message }}</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </section>
  <section class="card">
    <h2>Accounts</h2>
    <table class="small">
      <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>State</th><th>Actions</th></tr></thead>
      <tbody>
        <tr v-for="u in users" :key="u.id">
          <td>{{ u.name }}</td><td>{{ u.email }}</td>
          <td><select :value="u.role" :aria-label="`Role of ${u.name}`" @change="patch(u, { role: ($event.target as HTMLSelectElement).value }, 'Role changed; the user must sign in again.')"><option v-for="r in ROLES" :key="r" :value="r">{{ ROLE_NAMES[r] }}</option></select></td>
          <td>{{ u.active ? (u.locked ? 'locked' : 'active') : 'disabled' }}</td>
          <td class="actions">
            <button type="button" class="secondary" @click="patch(u, { active: !u.active }, u.active ? 'Account disabled.' : 'Account enabled.')">{{ u.active ? 'Disable' : 'Enable' }}</button>
            <button type="button" class="secondary" @click="resetPassword(u)">Reset password</button>
          </td>
        </tr>
      </tbody>
    </table>
    <form class="grid3" novalidate @submit.prevent="addUser">
      <label>Email <input v-model="form.email" type="email" autocomplete="off" required></label>
      <label>Name <input v-model="form.name" required></label>
      <label>Role <select v-model="form.role"><option v-for="r in ROLES" :key="r" :value="r">{{ ROLE_NAMES[r] }}</option></select></label>
      <label>Password <input v-model="form.password" type="password" autocomplete="new-password" required></label>
      <div class="end"><button type="submit" :disabled="!hydrated">Add account</button></div>
    </form>
  </section>
  <section class="card">
    <h2>AI calls by prompt version</h2>
    <table v-if="usage" class="small">
      <thead><tr><th>Purpose</th><th>Prompt</th><th>Model</th><th class="num">Calls</th><th class="num">Passed checks</th><th class="num">Tokens in / out</th><th class="num">US$</th><th class="num">Avg s</th></tr></thead>
      <tbody>
        <tr v-for="r in usage.byPrompt" :key="`${r.purpose}${r.prompt}${r.model}`">
          <td>{{ r.purpose }}</td><td>{{ r.prompt }}</td><td>{{ r.model }}</td><td class="num">{{ r.calls }}</td>
          <td class="num">{{ r.valid }}</td><td class="num">{{ num(r.inputTokens) }} / {{ num(r.outputTokens) }}</td><td class="num">{{ r.usd?.toFixed(4) ?? '–' }}</td><td class="num">{{ r.avgSeconds }}</td>
        </tr>
      </tbody>
    </table>
    <details v-if="usage?.recent.length">
      <summary class="small">Last 30 calls</summary>
      <table class="small">
        <tbody>
          <tr v-for="(c, i) in usage.recent" :key="i">
            <td>{{ new Date(c.at).toLocaleTimeString() }}</td><td>{{ c.purpose }} {{ c.ref }}</td><td>{{ c.prompt }}</td>
            <td>{{ c.inputTokens }}/{{ c.outputTokens }}</td><td>{{ c.seconds }} s</td><td>{{ c.valid ? 'passed' : 'failed' }} ({{ c.writtenBy }})</td><td>{{ JSON.parse(c.problems).join('; ') }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </section>
  <section class="card">
    <h2>Audit trail</h2>
    <table class="small">
      <thead><tr><th>When</th><th>Who</th><th>Action</th><th>On</th><th>Note</th></tr></thead>
      <tbody><tr v-for="e in audit.slice(0, 100)" :key="e.id"><td>{{ new Date(e.at).toLocaleString() }}</td><td>{{ e.actor ?? 'system' }}</td><td>{{ e.action.replace(/_/g, ' ') }}</td><td>{{ e.entity }} {{ e.entity_id }}</td><td>{{ e.reason }}</td></tr></tbody>
    </table>
  </section>
</template>
