import { useState } from 'react'
import { api } from '../api.js'
import { formatDateTime } from '../format.js'

export default function MyAppointments() {
  const [phone, setPhone] = useState('')
  const [appointments, setAppointments] = useState(null)
  const [error, setError] = useState('')

  async function lookup(event) {
    event.preventDefault()
    setError('')
    try {
      setAppointments(await api.appointments(phone.trim()))
    } catch (e) {
      setError(e.message)
      setAppointments(null)
    }
  }

  return (
    <section className="card">
      <h2>Find my appointments</h2>
      <form className="row" onSubmit={lookup}>
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="Phone number used when booking"
          aria-label="Phone number"
          pattern="\+?[0-9]{7,15}"
          required
        />
        <button type="submit">Search</button>
      </form>
      {error && <p className="error">{error}</p>}
      {appointments?.length === 0 && <p className="muted">No appointments found.</p>}
      {appointments?.length > 0 && (
        <ul className="list">
          {appointments.map((a) => (
            <li key={a.id}>
              <strong>{formatDateTime(a.start_time)}</strong>: {a.doctor_name} ({a.specialty})
              <span className="muted"> · #{a.id}{a.reason ? ` · ${a.reason}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
