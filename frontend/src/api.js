// Thin client for the FastAPI backend (proxied through Vite at /api).
const BASE = '/api'

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const detail = body?.detail
    const message = Array.isArray(detail)
      ? detail.map((d) => d.msg).join(', ')
      : detail || `Request failed (${res.status})`
    throw new Error(message)
  }
  return body
}

const qs = (params) => new URLSearchParams(params).toString()

export const api = {
  specialties: () => request('/specialties'),
  suggestSpecialties: (symptoms) => request(`/specialties/suggest?${qs({ symptoms })}`),
  doctors: (specialty) => request(`/doctors?${qs({ specialty })}`),
  slots: (doctorId) => request(`/doctors/${doctorId}/slots`),
  book: (payload) => request('/appointments', { method: 'POST', body: JSON.stringify(payload) }),
  appointments: (phone) => request(`/appointments?${qs({ phone })}`),
  chat: (sessionId, message) =>
    request('/chat', { method: 'POST', body: JSON.stringify({ session_id: sessionId, message }) }),
}
