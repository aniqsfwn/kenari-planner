import { z } from 'zod'

// One schema per input, used by the page before sending and by the server on arrival.
export const ROLES = ['viewer', 'planner', 'admin'] as const
export type Role = typeof ROLES[number]
export const ROLE_NAMES: Record<Role, string> = { viewer: 'Viewer (production, sales)', planner: 'Planner', admin: 'Administrator' }
export const PASSWORD_MIN = 12

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter your email address.').max(200),
  password: z.string().min(1, 'Enter your password.').max(200),
})

export const newUserSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter an email address.').max(200),
  name: z.string().trim().min(2, 'Enter a name.').max(120),
  role: z.enum(ROLES),
  password: z.string().min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`).max(200),
})

export const updateUserSchema = z.object({
  active: z.boolean().optional(),
  role: z.enum(ROLES).optional(),
  password: z.string().min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`).max(200).optional(),
})

export const decisionSchema = z.object({
  item: z.string().trim().regex(/^(?:expedite:[\w-]{1,40}|purchase:[\w-]{1,40}|overtime|fact:\d{1,9})$/, 'Unknown decision.'),
  decision: z.enum(['approved', 'rejected']),
})

export const submitSchema = z.object({ reason: z.string().trim().max(300).default('') })
export type NewUser = z.infer<typeof newUserSchema>
