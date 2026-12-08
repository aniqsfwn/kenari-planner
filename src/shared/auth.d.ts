declare module '#auth-utils' {
  interface User {
    id: number
    email: string
    name: string
    role: 'viewer' | 'planner' | 'admin'
  }
}
export {}
