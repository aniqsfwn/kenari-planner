/** Calls the API and turns any failure into one plain sentence for the page. */
export async function api<T>(path: string, opts: Parameters<typeof $fetch>[1] = {}): Promise<{ data: T | null, error: string | null, fields: Record<string, string> }> {
  try {
    return { data: await $fetch<T>(path, opts as never), error: null, fields: {} }
  }
  catch (e) {
    const err = e as { statusCode?: number, data?: { statusMessage?: string, message?: string, data?: { errors?: { field: string, message: string }[] } } }
    if (err.statusCode === 401 && import.meta.client && path !== '/api/auth/login') await navigateTo('/login')
    const fields = Object.fromEntries((err.data?.data?.errors ?? []).map(x => [x.field, x.message]))
    return { data: null, error: err.data?.statusMessage ?? err.data?.message ?? 'Something went wrong. Please try again.', fields }
  }
}

export const rm = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `RM ${Math.round(v).toLocaleString('en-MY')}`)
export const num = (v: number | null | undefined, places = 0) => (v === null || v === undefined ? '–' : v.toLocaleString('en-MY', { maximumFractionDigits: places }))
