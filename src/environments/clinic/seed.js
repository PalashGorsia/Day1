// Demo data: doctors plus a rolling window of appointment slots relative to "today".
// Idempotent: re-running only tops up missing slots; reset=true wipes clinic data first.
import crypto from 'node:crypto';
import { BOOKING_HORIZON_DAYS } from './service.js';

export const DOCTORS = [
  { id: 'D-SHARMA', name: 'Dr. Priya Sharma', speciality: 'Dermatology', aliases: 'dermatologist,skin,skin doctor,acne,rash,eczema', qualifications: 'MD Dermatology', experience_years: 12, languages: 'English, Hindi', consultation_fee: 120, working_days: '1,2,3,4,5', start_time: '09:00', end_time: '12:00', slot_minutes: 30 },
  { id: 'D-BROOKS', name: 'Dr. Alan Brooks', speciality: 'Dermatology', aliases: 'dermatologist,skin,skin doctor,acne,rash,eczema', qualifications: 'MBBS, DVD', experience_years: 8, languages: 'English', consultation_fee: 100, working_days: '2,4,6', start_time: '14:00', end_time: '17:00', slot_minutes: 30 },
  { id: 'D-GOMEZ', name: 'Dr. Maria Gomez', speciality: 'Cardiology', aliases: 'cardiologist,heart,heart doctor,chest pain,blood pressure', qualifications: 'MD, DM Cardiology', experience_years: 18, languages: 'English, Spanish', consultation_fee: 150, working_days: '1,3,5', start_time: '10:00', end_time: '13:00', slot_minutes: 30 },
  { id: 'D-TANAKA', name: 'Dr. Kenji Tanaka', speciality: 'Pediatrics', aliases: 'pediatrician,paediatrician,paediatrics,child,children,kids,baby,infant', qualifications: 'MD Pediatrics', experience_years: 10, languages: 'English, Japanese', consultation_fee: 90, working_days: '1,2,3,4,5,6', start_time: '09:00', end_time: '12:00', slot_minutes: 20 },
  { id: 'D-LEE', name: 'Dr. Sarah Lee', speciality: 'General Practice', aliases: 'general physician,gp,family doctor,general medicine,physician,fever,cold,flu,checkup', qualifications: 'MBBS', experience_years: 7, languages: 'English, Korean', consultation_fee: 60, working_days: '1,2,3,4,5,6', start_time: '09:00', end_time: '13:00', slot_minutes: 30 },
  { id: 'D-HADDAD', name: 'Dr. Omar Haddad', speciality: 'Orthopedics', aliases: 'orthopedic,orthopaedic,orthopaedics,orthopedist,bone,joint,knee,back pain,fracture', qualifications: 'MS Orthopedics', experience_years: 15, languages: 'English, Arabic', consultation_fee: 140, working_days: '3,4,5,6', start_time: '13:00', end_time: '16:00', slot_minutes: 30 },
  { id: 'D-FISCHER', name: 'Dr. Lena Fischer', speciality: 'ENT', aliases: 'ent,ear nose throat,ear,nose,throat,otolaryngologist,otolaryngology,sinus', qualifications: 'MS ENT', experience_years: 9, languages: 'English, German', consultation_fee: 110, working_days: '1,4', start_time: '09:00', end_time: '12:00', slot_minutes: 30 },
];

function toMinutes(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
function toTime(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** Deterministic "already booked by other patients" pattern so demos look realistic. */
function prebooked(slotId) {
  return crypto.createHash('md5').update(slotId).digest()[0] % 3 === 0;
}

export function seed(db, clock, { reset = false } = {}) {
  if (reset) db.exec('DELETE FROM clinic_appointments; DELETE FROM clinic_slots; DELETE FROM clinic_doctors;');

  const upsertDoctor = db.prepare(`INSERT INTO clinic_doctors (id, name, speciality, aliases, qualifications, experience_years, languages, consultation_fee, working_days, start_time, end_time, slot_minutes)
    VALUES (@id, @name, @speciality, @aliases, @qualifications, @experience_years, @languages, @consultation_fee, @working_days, @start_time, @end_time, @slot_minutes)
    ON CONFLICT(id) DO NOTHING`);
  const insertSlot = db.prepare(`INSERT INTO clinic_slots (id, doctor_id, date, start_time, end_time, status) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(doctor_id, date, start_time) DO NOTHING`);

  db.exec('BEGIN');
  try {
    for (const d of DOCTORS) upsertDoctor.run(d);
    const today = clock.today();
    for (let i = 0; i <= BOOKING_HORIZON_DAYS; i++) {
      const date = clock.addDays(today, i);
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      for (const d of DOCTORS) {
        if (!d.working_days.split(',').map(Number).includes(dow)) continue;
        for (let m = toMinutes(d.start_time); m + d.slot_minutes <= toMinutes(d.end_time); m += d.slot_minutes) {
          const start = toTime(m);
          const id = `S-${d.id.slice(2)}-${date.replaceAll('-', '')}-${start.replace(':', '')}`;
          insertSlot.run(id, d.id, date, start, toTime(m + d.slot_minutes), prebooked(id) ? 'blocked' : 'available');
        }
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
