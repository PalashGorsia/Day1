import { api } from './api'
import type { Appointment, AppointmentStatus, Availability, AvailableSlots, ClinicStats, Doctor, Page } from '../types'

export interface DoctorInput {
  fullName: string
  specialization: string
  experienceYears: number
  consultationFee: number
  bio?: string
  email?: string
  phone?: string
  active?: boolean
  availability?: Omit<Availability, 'id' | 'dayName'>[]
}

export interface AppointmentFilters {
  doctorId?: number
  status?: AppointmentStatus | ''
  from?: string
  to?: string
  page?: number
  size?: number
}

export const clinicService = {
  doctors: (params: { specialization?: string; q?: string; activeOnly?: boolean } = {}) =>
    api.get<Doctor[]>('/api/clinic/doctors', { params }).then((r) => r.data),
  specializations: () => api.get<string[]>('/api/clinic/doctors/specializations').then((r) => r.data),
  doctor: (id: number) => api.get<Doctor>(`/api/clinic/doctors/${id}`).then((r) => r.data),
  slots: (id: number, date: string) =>
    api.get<AvailableSlots>(`/api/clinic/doctors/${id}/slots`, { params: { date } }).then((r) => r.data),
  createDoctor: (d: DoctorInput) => api.post<Doctor>('/api/clinic/doctors', d).then((r) => r.data),
  updateDoctor: (id: number, d: DoctorInput) => api.put<Doctor>(`/api/clinic/doctors/${id}`, d).then((r) => r.data),
  deleteDoctor: (id: number) =>
    api.delete<{ deleted: boolean; deactivated: boolean; message: string }>(`/api/clinic/doctors/${id}`).then((r) => r.data),

  appointments: (f: AppointmentFilters) =>
    api
      .get<Page<Appointment>>('/api/clinic/appointments', { params: { ...f, status: f.status || undefined } })
      .then((r) => r.data),
  appointment: (code: string) => api.get<Appointment>(`/api/clinic/appointments/${code}`).then((r) => r.data),
  cancel: (code: string) => api.post<Appointment>(`/api/clinic/appointments/${code}/cancel`).then((r) => r.data),
  reschedule: (code: string, newDate: string, newTime: string) =>
    api.put<Appointment>(`/api/clinic/appointments/${code}/reschedule`, { newDate, newTime }).then((r) => r.data),
  setStatus: (code: string, status: AppointmentStatus) =>
    api.patch<Appointment>(`/api/clinic/appointments/${code}/status`, { status }).then((r) => r.data),
  stats: () => api.get<ClinicStats>('/api/clinic/appointments/stats').then((r) => r.data),
}
