import { api } from './api'
import type { AuthResponse, Page, RoleName, User } from '../types'

export const authService = {
  login: (email: string, password: string) =>
    api.post<AuthResponse>('/api/auth/login', { email, password }).then((r) => r.data),
  register: (data: { email: string; password: string; fullName: string; phone?: string }) =>
    api.post<AuthResponse>('/api/auth/register', data).then((r) => r.data),
  me: () => api.get<User>('/api/auth/me').then((r) => r.data),
  updateProfile: (data: { fullName: string; phone?: string }) =>
    api.put<User>('/api/profile', data).then((r) => r.data),
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post('/api/profile/password', { currentPassword, newPassword }),
  listUsers: (params: { q?: string; page?: number; size?: number }) =>
    api.get<Page<User>>('/api/admin/users', { params }).then((r) => r.data),
  updateUser: (id: number, data: { roles: RoleName[]; enabled: boolean }) =>
    api.put<User>(`/api/admin/users/${id}`, data).then((r) => r.data),
}
