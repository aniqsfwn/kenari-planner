import { settings } from '../settings.ts'

export const MAX_BODY_BYTES = 16 * 1024

// Request limits before any handler runs: declared body size, a size cap, and a per-address rate limit.
export default defineEventHandler((event) => {
  const path = getRequestURL(event).pathname
  if (!path.startsWith('/api/') || path === '/api/stream') return
  const length = getRequestHeader(event, 'content-length')
  // A body must declare its size, so the limit is enforced before anything is read.
  if (['POST', 'PUT', 'PATCH'].includes(event.method) && length === undefined) {
    throw createError({ statusCode: 411, statusMessage: 'The request must state its length.' })
  }
  if (Number(length ?? 0) > MAX_BODY_BYTES) throw createError({ statusCode: 413, statusMessage: 'The request is too large.' })
  const verdict = allow(`api:${clientIp(event)}`, settings().apiRatePerMinute, 60_000)
  if (!verdict.ok) {
    setResponseHeader(event, 'Retry-After', verdict.retryAfter)
    throw createError({ statusCode: 429, statusMessage: 'Too many requests. Please wait a moment.' })
  }
})
