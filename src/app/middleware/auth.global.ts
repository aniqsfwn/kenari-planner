// Pages by role. This only decides which screen to show: every API route checks the role again on the server.
const ALLOWED: Record<string, string[]> = { '/admin': ['admin'] }
export const HOME: Record<string, string> = { viewer: '/', planner: '/', admin: '/' }

export default defineNuxtRouteMiddleware((to) => {
  const { loggedIn, user } = useUserSession()
  if (!loggedIn.value) return to.path === '/login' ? undefined : navigateTo('/login')
  const role = user.value?.role ?? ''
  if (to.path === '/login') return navigateTo(HOME[role] ?? '/')
  const section = Object.keys(ALLOWED).find(p => to.path === p || to.path.startsWith(`${p}/`))
  if (section && !ALLOWED[section]!.includes(role)) return navigateTo('/')
})
