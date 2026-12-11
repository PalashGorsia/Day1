import axios, { AxiosError } from 'axios'
import type { ApiError } from '../types'

const TOKEN_KEY = 'agenthub.token'

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '',
  timeout: 90_000, // agent turns may involve several LLM round-trips
})

api.interceptors.request.use((config) => {
  const token = tokenStore.get()
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn
}

api.interceptors.response.use(
  (r) => r,
  (error: AxiosError) => {
    const url = error.config?.url ?? ''
    if (error.response?.status === 401 && !url.includes('/api/auth/login')) {
      tokenStore.clear()
      onUnauthorized?.()
    }
    return Promise.reject(error)
  },
)

/** Extracts a user-friendly error from an Axios error. */
export function toApiError(err: unknown): ApiError {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as Partial<ApiError> | undefined
    if (data && typeof data === 'object' && data.message) {
      return {
        status: err.response?.status ?? 0,
        code: data.code ?? 'ERROR',
        message: data.message,
        fieldErrors: data.fieldErrors,
      }
    }
    if (err.code === 'ECONNABORTED') {
      return { status: 0, code: 'TIMEOUT', message: 'The request timed out. Please try again.' }
    }
    if (!err.response) {
      return { status: 0, code: 'NETWORK', message: 'Cannot reach the server. Check your connection.' }
    }
    return { status: err.response.status, code: 'HTTP_' + err.response.status, message: 'Request failed' }
  }
  return { status: 0, code: 'UNKNOWN', message: err instanceof Error ? err.message : 'Unexpected error' }
}

export function errorMessage(err: unknown): string {
  const e = toApiError(err)
  if (e.fieldErrors && Object.keys(e.fieldErrors).length) {
    return Object.entries(e.fieldErrors)
      .map(([k, v]) => `${k}: ${v}`)
      .join('; ')
  }
  return e.message
}
