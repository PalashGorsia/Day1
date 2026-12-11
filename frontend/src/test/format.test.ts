import { formatDate, titleCase } from '../utils/format'
import { toApiError } from '../services/api'
import { AxiosError, AxiosHeaders } from 'axios'

describe('utils', () => {
  it('formats ISO dates without timezone shift', () => {
    expect(formatDate('2026-12-14', { weekday: undefined, month: 'numeric', year: 'numeric', day: 'numeric' })).toContain('14')
  })
  it('title-cases enum values', () => {
    expect(titleCase('OUT_FOR_DELIVERY')).toBe('Out For Delivery')
  })
  it('extracts backend error messages', () => {
    const err = new AxiosError('fail', 'ERR', undefined, undefined, {
      status: 409, statusText: 'Conflict', headers: {}, config: { headers: new AxiosHeaders() },
      data: { code: 'SLOT_UNAVAILABLE', message: 'That slot was just booked' },
    })
    expect(toApiError(err)).toMatchObject({ status: 409, code: 'SLOT_UNAVAILABLE', message: 'That slot was just booked' })
  })
})
