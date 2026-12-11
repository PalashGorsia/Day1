import { useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { formatDateTime, formatDay, formatTime } from '../format.js'

const EMPTY_PATIENT = { name: '', phone: '', reason: '' }

export default function BookingWizard() {
  const [specialties, setSpecialties] = useState([])
  const [symptoms, setSymptoms] = useState('')
  const [suggestion, setSuggestion] = useState(null) // null = not searched yet
  const [specialty, setSpecialty] = useState('')
  const [doctors, setDoctors] = useState([])
  const [doctor, setDoctor] = useState(null)
  const [slots, setSlots] = useState([])
  const [day, setDay] = useState('')
  const [slot, setSlot] = useState(null)
  const [patient, setPatient] = useState(EMPTY_PATIENT)
  const [booked, setBooked] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.specialties().then(setSpecialties).catch((e) => setError(e.message))
  }, [])

  function chooseSpecialty(name) {
    setSpecialty(name)
    setDoctor(null)
    setDoctors([])
    setSlot(null)
    if (name) api.doctors(name).then(setDoctors).catch((e) => setError(e.message))
  }

  function chooseDoctor(d) {
    setDoctor(d)
    setSlot(null)
    setSlots([])
    setDay('')
    api.slots(d.id).then(setSlots).catch((e) => setError(e.message))
  }

  // Group slots by calendar day: { 'YYYY-MM-DD': [slot, ...] }
  const slotsByDay = useMemo(
    () =>
      slots.reduce((acc, s) => {
        const key = s.start_time.slice(0, 10)
        ;(acc[key] ??= []).push(s)
        return acc
      }, {}),
    [slots],
  )
  const days = Object.keys(slotsByDay)
  const selectedDay = day || days[0]

  async function findSpecialty(event) {
    event.preventDefault()
    setError('')
    try {
      const results = await api.suggestSpecialties(symptoms)
      setSuggestion(results[0]?.specialty ?? false)
      if (results[0]) chooseSpecialty(results[0].specialty.name)
    } catch (e) {
      setError(e.message)
    }
  }

  async function book(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const appointment = await api.book({
        slot_id: slot.id,
        patient_name: patient.name,
        patient_phone: patient.phone,
        reason: patient.reason || symptoms || null,
      })
      setBooked(appointment)
    } catch (e) {
      setError(e.message)
      // Slot may have been taken meanwhile: refresh the list.
      if (doctor) api.slots(doctor.id).then(setSlots)
      setSlot(null)
    } finally {
      setBusy(false)
    }
  }

  function startOver() {
    setBooked(null)
    setSymptoms('')
    setSuggestion(null)
    chooseSpecialty('')
    setPatient(EMPTY_PATIENT)
    setError('')
  }

  if (booked) {
    return (
      <section className="card success">
        <h2>Appointment confirmed</h2>
        <p>
          <strong>{booked.doctor_name}</strong> ({booked.specialty})<br />
          {formatDateTime(booked.start_time)}
        </p>
        <p className="muted">
          Booking #{booked.id} for {booked.patient_name}, {booked.patient_phone}
        </p>
        <button onClick={startOver}>Book another</button>
      </section>
    )
  }

  return (
    <div className="wizard">
      {error && <p className="error">{error}</p>}

      <section className="card">
        <h2>1. What do you need help with?</h2>
        <form className="row" onSubmit={findSpecialty}>
          <input
            value={symptoms}
            onChange={(e) => setSymptoms(e.target.value)}
            placeholder="e.g. acne, hair fall, itchy rash"
            aria-label="Symptoms"
          />
          <button type="submit" disabled={symptoms.trim().length < 2}>
            Find specialty
          </button>
        </form>
        {suggestion === false && (
          <p className="muted">No direct match. Pick a specialty below.</p>
        )}
        <label className="field">
          Specialty
          <select value={specialty} onChange={(e) => chooseSpecialty(e.target.value)}>
            <option value="">Select…</option>
            {specialties.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}: {s.description}
              </option>
            ))}
          </select>
        </label>
      </section>

      {specialty && (
        <section className="card">
          <h2>2. Choose a doctor</h2>
          <div className="options">
            {doctors.map((d) => (
              <button
                key={d.id}
                className={doctor?.id === d.id ? 'option selected' : 'option'}
                onClick={() => chooseDoctor(d)}
              >
                <strong>{d.name}</strong>
                <span className="muted">{d.experience_years} yrs experience</span>
              </button>
            ))}
            {doctors.length === 0 && <p className="muted">No doctors for this specialty yet.</p>}
          </div>
        </section>
      )}

      {doctor && (
        <section className="card">
          <h2>3. Pick a time with {doctor.name}</h2>
          {days.length === 0 ? (
            <p className="muted">No open slots in the coming week.</p>
          ) : (
            <>
              <div className="chips">
                {days.map((d) => (
                  <button
                    key={d}
                    className={d === selectedDay ? 'chip selected' : 'chip'}
                    onClick={() => setDay(d)}
                  >
                    {formatDay(d + ' 00:00')}
                  </button>
                ))}
              </div>
              <div className="chips">
                {slotsByDay[selectedDay]?.map((s) => (
                  <button
                    key={s.id}
                    className={slot?.id === s.id ? 'chip selected' : 'chip'}
                    onClick={() => setSlot(s)}
                  >
                    {formatTime(s.start_time)}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {slot && (
        <section className="card">
          <h2>4. Your details</h2>
          <p className="muted">
            {doctor.name}, {formatDateTime(slot.start_time)}
          </p>
          <form className="stack" onSubmit={book}>
            <label className="field">
              Full name
              <input
                required
                minLength={2}
                value={patient.name}
                onChange={(e) => setPatient({ ...patient, name: e.target.value })}
              />
            </label>
            <label className="field">
              Phone number
              <input
                required
                pattern="\+?[0-9]{7,15}"
                title="7–15 digits, optional leading +"
                value={patient.phone}
                onChange={(e) => setPatient({ ...patient, phone: e.target.value })}
              />
            </label>
            <label className="field">
              Reason (optional)
              <input
                value={patient.reason}
                placeholder={symptoms}
                onChange={(e) => setPatient({ ...patient, reason: e.target.value })}
              />
            </label>
            <button type="submit" disabled={busy}>
              {busy ? 'Booking…' : 'Confirm booking'}
            </button>
          </form>
        </section>
      )}
    </div>
  )
}
