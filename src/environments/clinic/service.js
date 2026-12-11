// Clinic backend layer: business rules, validation and persistence. Used by both the agent
// tools and the REST API, so the agent can only do what the backend allows.
import { BusinessError } from '../../core/errors.js';
import { transaction } from '../../db/database.js';
import { findOperation, recordOperation, makeReference } from '../../db/operations.js';
import { weekday } from '../../core/clock.js';

export const BOOKING_HORIZON_DAYS = 21;

export function setupSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS clinic_doctors (
      id               TEXT PRIMARY KEY,
      name             TEXT NOT NULL,
      speciality       TEXT NOT NULL,
      aliases          TEXT NOT NULL DEFAULT '',
      qualifications   TEXT,
      experience_years INTEGER,
      languages        TEXT,
      consultation_fee REAL NOT NULL,
      working_days     TEXT NOT NULL,          -- comma list of weekday numbers, 0 = Sunday
      start_time       TEXT NOT NULL,
      end_time         TEXT NOT NULL,
      slot_minutes     INTEGER NOT NULL,
      active           INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS clinic_slots (
      id         TEXT PRIMARY KEY,
      doctor_id  TEXT NOT NULL REFERENCES clinic_doctors(id),
      date       TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time   TEXT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','booked','blocked')),
      UNIQUE (doctor_id, date, start_time)
    );
    CREATE INDEX IF NOT EXISTS idx_slots_lookup ON clinic_slots(date, doctor_id, status);
    CREATE TABLE IF NOT EXISTS clinic_appointments (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      reference        TEXT NOT NULL UNIQUE,
      slot_id          TEXT NOT NULL UNIQUE REFERENCES clinic_slots(id),  -- one appointment per slot
      doctor_id        TEXT NOT NULL REFERENCES clinic_doctors(id),
      date             TEXT NOT NULL,
      start_time       TEXT NOT NULL,
      patient_name     TEXT NOT NULL,
      patient_phone    TEXT NOT NULL,
      patient_dob      TEXT NOT NULL,
      patient_email    TEXT,
      reason           TEXT,
      status           TEXT NOT NULL DEFAULT 'confirmed',
      created_at       TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_appt_patient ON clinic_appointments(patient_phone, date, start_time);
  `);
}

// ---------- helpers ----------
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function doctorView(d) {
  return {
    doctorId: d.id,
    name: d.name,
    speciality: d.speciality,
    qualifications: d.qualifications,
    experienceYears: d.experience_years,
    languages: d.languages,
    consultationFee: d.consultation_fee,
    currency: 'USD',
    worksOn: d.working_days.split(',').map((n) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][Number(n)]).join(', '),
    hours: `${d.start_time}-${d.end_time}`,
  };
}

function getDoctor(db, doctorId) {
  const d = db.prepare('SELECT * FROM clinic_doctors WHERE id = ? AND active = 1').get(doctorId);
  if (!d) {
    const known = db.prepare('SELECT id, name, speciality FROM clinic_doctors WHERE active = 1').all();
    throw new BusinessError('DOCTOR_NOT_FOUND', `No doctor with id "${doctorId}". Use searchDoctors to find valid doctor IDs.`, {
      doctors: known.map((k) => ({ doctorId: k.id, name: k.name, speciality: k.speciality })),
    });
  }
  return d;
}

export function listSpecialities(db) {
  return db.prepare('SELECT DISTINCT speciality FROM clinic_doctors WHERE active = 1 ORDER BY speciality').all().map((r) => r.speciality);
}

function matchSpeciality(db, query) {
  const q = norm(query).replace(/\b(doctor|doctors|dr|specialist|specialists|clinic)\b/g, '').trim();
  if (!q) return [];
  const rows = db.prepare('SELECT DISTINCT speciality, aliases FROM clinic_doctors WHERE active = 1').all();
  // Whole-word matching only: "dentist" must not match the ENT alias "ent".
  const hasWords = (text, words) => ` ${text} `.includes(` ${words} `);
  return rows
    .filter((r) => {
      const names = [r.speciality, ...r.aliases.split(',')].map(norm).filter(Boolean);
      return names.some((n) => n === q || hasWords(n, q) || hasWords(q, n));
    })
    .map((r) => r.speciality);
}

function assertBookableDate(clock, date) {
  if (!clock.isValidDate(date)) throw new BusinessError('INVALID_DATE', `"${date}" is not a valid date. Use YYYY-MM-DD.`);
  const today = clock.today();
  if (date < today) throw new BusinessError('DATE_IN_PAST', `${date} is in the past (today is ${today}).`);
  const last = clock.addDays(today, BOOKING_HORIZON_DAYS);
  if (date > last) throw new BusinessError('DATE_TOO_FAR', `Appointments can only be booked up to ${BOOKING_HORIZON_DAYS} days ahead (until ${last}).`);
}

function isSlotInFuture(clock, slot) {
  const today = clock.today();
  return slot.date > today || (slot.date === today && slot.start_time > clock.nowTime());
}

function freeSlots(db, clock, doctorId, date) {
  return db.prepare("SELECT * FROM clinic_slots WHERE doctor_id = ? AND date = ? AND status = 'available' ORDER BY start_time")
    .all(doctorId, date)
    .filter((s) => isSlotInFuture(clock, s));
}

// ---------- operations ----------
export function searchDoctors(db, clock, { speciality, name, date } = {}) {
  let doctors = db.prepare('SELECT * FROM clinic_doctors WHERE active = 1 ORDER BY speciality, name').all();
  let matchedSpecialities = null;
  if (speciality) {
    matchedSpecialities = matchSpeciality(db, speciality);
    doctors = doctors.filter((d) => matchedSpecialities.includes(d.speciality));
  }
  if (name) {
    const n = norm(name).replace(/\bdr\b/g, '').trim();
    doctors = doctors.filter((d) => norm(d.name).includes(n));
  }
  if (date) assertBookableDate(clock, date);

  const results = doctors.map((d) => ({
    ...doctorView(d),
    ...(date ? { availableSlotsOnDate: freeSlots(db, clock, d.id, date).length } : {}),
  }));

  if (!results.length) {
    return {
      doctors: [],
      message: speciality
        ? `We have no doctors for "${speciality}".`
        : 'No doctors matched the search.',
      availableSpecialities: listSpecialities(db),
    };
  }
  return { doctors: results, ...(date ? { date, weekday: weekday(date) } : {}) };
}

export function getDoctorAvailability(db, clock, { doctorId, fromDate, days = 7 }) {
  const doctor = getDoctor(db, doctorId);
  const start = fromDate || clock.today();
  assertBookableDate(clock, start);
  const span = Math.min(Math.max(days, 1), BOOKING_HORIZON_DAYS);
  const lastAllowed = clock.addDays(clock.today(), BOOKING_HORIZON_DAYS);

  const availability = [];
  for (let i = 0; i < span; i++) {
    const date = clock.addDays(start, i);
    if (date > lastAllowed) break;
    const slots = freeSlots(db, clock, doctorId, date);
    if (slots.length) {
      availability.push({ date, weekday: weekday(date), availableSlots: slots.length, firstSlot: slots[0].start_time, lastSlot: slots[slots.length - 1].start_time });
    }
  }
  return {
    doctor: doctorView(doctor),
    from: start,
    to: clock.addDays(start, span - 1),
    availableDays: availability,
    message: availability.length ? undefined : 'No free slots in this period. Try a later date range or another doctor.',
  };
}

export function getAvailableSlots(db, clock, { date, doctorId, speciality }) {
  assertBookableDate(clock, date);
  if (!doctorId && !speciality) {
    throw new BusinessError('MISSING_CRITERIA', 'Provide a doctorId or a speciality to look up slots.', { availableSpecialities: listSpecialities(db) });
  }

  let doctors;
  if (doctorId) {
    doctors = [getDoctor(db, doctorId)];
  } else {
    const specs = matchSpeciality(db, speciality);
    if (!specs.length) {
      throw new BusinessError('UNKNOWN_SPECIALITY', `We have no doctors for "${speciality}".`, { availableSpecialities: listSpecialities(db) });
    }
    doctors = db.prepare(`SELECT * FROM clinic_doctors WHERE active = 1 AND speciality IN (${specs.map(() => '?').join(',')}) ORDER BY name`).all(...specs);
  }

  const results = doctors
    .map((d) => ({
      doctorId: d.id,
      doctorName: d.name,
      speciality: d.speciality,
      consultationFee: d.consultation_fee,
      slots: freeSlots(db, clock, d.id, date).map((s) => ({ slotId: s.id, time: s.start_time, endTime: s.end_time })),
    }))
    .filter((r) => r.slots.length);

  if (results.length) return { date, weekday: weekday(date), doctors: results };

  // Nothing free: suggest alternatives (next dates for these doctors, other doctors same speciality that day).
  const alternatives = { nextAvailable: [] };
  for (const d of doctors) {
    for (let i = 1; i <= BOOKING_HORIZON_DAYS; i++) {
      const alt = clock.addDays(date, i);
      if (alt > clock.addDays(clock.today(), BOOKING_HORIZON_DAYS)) break;
      const slots = freeSlots(db, clock, d.id, alt);
      if (slots.length) {
        alternatives.nextAvailable.push({ doctorId: d.id, doctorName: d.name, date: alt, weekday: weekday(alt), availableSlots: slots.length, firstSlot: slots[0].start_time });
        break;
      }
    }
  }
  if (doctorId) {
    const sameSpec = db.prepare('SELECT * FROM clinic_doctors WHERE active = 1 AND speciality = ? AND id != ?').all(doctors[0].speciality, doctorId);
    alternatives.otherDoctorsSameDay = sameSpec
      .map((d) => ({ doctorId: d.id, doctorName: d.name, availableSlots: freeSlots(db, clock, d.id, date).length }))
      .filter((d) => d.availableSlots > 0);
  }
  return { date, weekday: weekday(date), doctors: [], message: `No free slots on ${weekday(date)} ${date}.`, alternatives };
}

function normalisePatient(clock, input) {
  const errors = [];
  const name = String(input.patientName ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || !/[a-zA-Z]/.test(name)) errors.push('patientName must be the patient\'s full name');
  const digits = String(input.patientPhone ?? '').replace(/[^\d]/g, '');
  if (!/^\+?[\d\s\-().]+$/.test(String(input.patientPhone ?? '').trim()) || digits.length < 7 || digits.length > 15) {
    errors.push('patientPhone must be a valid phone number (7-15 digits)');
  }
  const dob = String(input.patientDateOfBirth ?? '').trim();
  if (!clock.isValidDate(dob)) errors.push('patientDateOfBirth must be a valid date in YYYY-MM-DD format');
  else if (dob >= clock.today()) errors.push('patientDateOfBirth must be in the past');
  else if (dob < clock.addDays(clock.today(), -365 * 120)) errors.push('patientDateOfBirth is not plausible');
  const email = input.patientEmail ? String(input.patientEmail).trim() : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('patientEmail is not a valid email address');
  if (errors.length) throw new BusinessError('INVALID_PATIENT_DETAILS', `Please correct: ${errors.join('; ')}.`, { errors });
  return { name, phone: String(input.patientPhone).trim(), phoneDigits: digits, dob, email, reason: input.reason ? String(input.reason).trim() : null };
}

/** Validate everything a booking needs, without writing. Returns the booking summary. */
export function previewAppointment(db, clock, input) {
  const patient = normalisePatient(clock, input);
  const slot = db.prepare('SELECT * FROM clinic_slots WHERE id = ?').get(input.slotId);
  if (!slot) throw new BusinessError('SLOT_NOT_FOUND', `Slot "${input.slotId}" does not exist. Use getAvailableSlots to get valid slot IDs.`);
  const doctor = getDoctor(db, slot.doctor_id);
  if (slot.status !== 'available' || !isSlotInFuture(clock, slot)) {
    throw new BusinessError('SLOT_UNAVAILABLE', `The ${slot.start_time} slot with ${doctor.name} on ${slot.date} is no longer available.`, {
      alternatives: freeSlots(db, clock, doctor.id, slot.date).slice(0, 6).map((s) => ({ slotId: s.id, time: s.start_time })),
    });
  }
  const clash = db.prepare(`SELECT a.reference, a.start_time, d.name AS doctor FROM clinic_appointments a JOIN clinic_doctors d ON d.id = a.doctor_id
     WHERE a.date = ? AND a.start_time = ? AND a.status = 'confirmed' AND replace(replace(replace(replace(replace(a.patient_phone,' ',''),'-',''),'(',''),')',''),'+','') LIKE ?`)
    .get(slot.date, slot.start_time, `%${patient.phoneDigits.slice(-10)}`);
  if (clash) {
    throw new BusinessError('PATIENT_DOUBLE_BOOKED', `This patient already has an appointment at ${clash.start_time} on ${slot.date} with ${clash.doctor} (ref ${clash.reference}).`);
  }
  return {
    doctor: doctor.name,
    speciality: doctor.speciality,
    date: slot.date,
    weekday: weekday(slot.date),
    time: `${slot.start_time}-${slot.end_time}`,
    patientName: patient.name,
    patientPhone: patient.phone,
    patientDateOfBirth: patient.dob,
    ...(patient.email ? { patientEmail: patient.email } : {}),
    ...(patient.reason ? { reason: patient.reason } : {}),
    consultationFee: doctor.consultation_fee,
    currency: 'USD',
    _slot: slot,
    _patient: patient,
  };
}

const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));

export function previewAppointmentPublic(db, clock, input) {
  return strip(previewAppointment(db, clock, input));
}

export function bookAppointment(db, clock, input, { idempotencyKey } = {}) {
  return transaction(db, () => {
    const previous = findOperation(db, idempotencyKey);
    if (previous) return { ...previous, alreadyProcessed: true };

    const p = previewAppointment(db, clock, input);
    const claimed = db.prepare("UPDATE clinic_slots SET status = 'booked' WHERE id = ? AND status = 'available'").run(p._slot.id);
    if (claimed.changes !== 1) throw new BusinessError('SLOT_UNAVAILABLE', 'That slot was just taken. Please pick another time.');

    const reference = makeReference('APT', p._slot.date);
    db.prepare(`INSERT INTO clinic_appointments (reference, slot_id, doctor_id, date, start_time, patient_name, patient_phone, patient_dob, patient_email, reason)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(reference, p._slot.id, p._slot.doctor_id, p._slot.date, p._slot.start_time, p._patient.name, p._patient.phone, p._patient.dob, p._patient.email, p._patient.reason);

    const result = { status: 'confirmed', reference, ...strip(p) };
    recordOperation(db, idempotencyKey, 'clinic', 'bookAppointment', result);
    return result;
  });
}

export function getAppointment(db, reference) {
  const a = db.prepare(`SELECT a.*, d.name AS doctor_name, d.speciality FROM clinic_appointments a JOIN clinic_doctors d ON d.id = a.doctor_id WHERE a.reference = ?`).get(reference);
  if (!a) throw new BusinessError('NOT_FOUND', `No appointment with reference ${reference}.`);
  return {
    reference: a.reference, status: a.status, doctor: a.doctor_name, speciality: a.speciality,
    date: a.date, time: a.start_time, patientName: a.patient_name, createdAt: a.created_at,
  };
}

export function listAppointments(db) {
  return db.prepare(`SELECT a.reference, a.date, a.start_time AS time, a.patient_name AS patientName, d.name AS doctor, d.speciality, a.status, a.created_at AS createdAt
     FROM clinic_appointments a JOIN clinic_doctors d ON d.id = a.doctor_id ORDER BY a.id DESC`).all();
}
