import type { User } from '../types'

export const isStaff = (u: User | null | undefined) => !!u && (u.roles.includes('STAFF') || u.roles.includes('ADMIN'))
export const isAdmin = (u: User | null | undefined) => !!u && u.roles.includes('ADMIN')
