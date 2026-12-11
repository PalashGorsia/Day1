// Backend tests for the clinic environment: data access, validation, alternatives, double-booking.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import * as clinic from '../src/environments/clinic/service.js';
import { BusinessError } from '../src/core/errors.js';
import { createTestSystem, TODAY, TOMORROW, SUNDAY } from './helpers.js';

const patient = { patientName: 'Jane Doe', patientPhone: '+1 555-123-4567', patientDateOfBirth: '1990-04-02' };

describe('clinic backend', () => {
  let db, clock;
  before(async () => ({ db, clock } = await createTestSystem()));

  test('searchDoctors maps plain-language speciality to doctors', () => {
    const res = clinic.searchDoctors(db, clock, { speciality: 'dermatologist' });
    assert.deepEqual(res.doctors.map((d) => d.doctorId).sort(), ['D-BROOKS', 'D-SHARMA']);
    const skin = clinic.searchDoctors(db, clock, { speciality: 'skin doctor' });
    assert.equal(skin.doctors.length, 2);
  });

  test('searchDoctors with unknown speciality returns the specialities offered', () => {
    const res = clinic.searchDoctors(db, clock, { speciality: 'neurosurgery' });
    assert.equal(res.doctors.length, 0);
    assert.ok(res.availableSpecialities.includes('Dermatology'));
    // regression: substring matching made "dentist" match the ENT alias "ent"
    assert.equal(clinic.searchDoctors(db, clock, { speciality: 'dentist' }).doctors.length, 0);
    assert.equal(clinic.searchDoctors(db, clock, { speciality: 'ENT doctor' }).doctors[0].speciality, 'ENT');
  });

  test('getAvailableSlots returns real slot IDs for a speciality and date', () => {
    const res = clinic.getAvailableSlots(db, clock, { date: TOMORROW, speciality: 'Dermatology' });
    assert.equal(res.weekday, 'Saturday');
    assert.ok(res.doctors.length >= 1);
    for (const d of res.doctors) for (const s of d.slots) assert.match(s.slotId, /^S-/);
  });

  test('no slots on Sunday → alternatives with next available dates', () => {
    const res = clinic.getAvailableSlots(db, clock, { date: SUNDAY, speciality: 'Dermatology' });
    assert.equal(res.doctors.length, 0);
    assert.ok(res.alternatives.nextAvailable.length > 0);
    assert.ok(res.alternatives.nextAvailable.every((a) => a.date > SUNDAY));
  });

  test('past and out-of-horizon dates are rejected', () => {
    assert.throws(() => clinic.getAvailableSlots(db, clock, { date: '2026-12-01', speciality: 'ENT' }), { code: 'DATE_IN_PAST' });
    assert.throws(() => clinic.getAvailableSlots(db, clock, { date: '2027-03-01', speciality: 'ENT' }), { code: 'DATE_TOO_FAR' });
    assert.throws(() => clinic.getAvailableSlots(db, clock, { date: '2026-02-30', speciality: 'ENT' }), { code: 'INVALID_DATE' });
  });

  test("today's past slots are not offered", () => {
    const res = clinic.getAvailableSlots(db, clock, { date: TODAY, speciality: 'General Practice' });
    for (const d of res.doctors) for (const s of d.slots) assert.ok(s.time > '10:00');
  });

  test('getDoctorAvailability summarises free days and validates doctor', () => {
    const res = clinic.getDoctorAvailability(db, clock, { doctorId: 'D-GOMEZ', days: 7 });
    assert.ok(res.availableDays.length > 0);
    assert.ok(res.availableDays.every((d) => ['Monday', 'Wednesday', 'Friday'].includes(d.weekday)));
    assert.throws(() => clinic.getDoctorAvailability(db, clock, { doctorId: 'D-NOPE' }), { code: 'DOCTOR_NOT_FOUND' });
  });

  test('booking validates patient details', () => {
    const slotId = clinic.getAvailableSlots(db, clock, { date: TOMORROW, speciality: 'Pediatrics' }).doctors[0].slots[0].slotId;
    assert.throws(() => clinic.previewAppointment(db, clock, { ...patient, slotId, patientPhone: 'abc' }), { code: 'INVALID_PATIENT_DETAILS' });
    assert.throws(() => clinic.previewAppointment(db, clock, { ...patient, slotId, patientDateOfBirth: '2030-01-01' }), { code: 'INVALID_PATIENT_DETAILS' });
    assert.throws(() => clinic.previewAppointment(db, clock, { ...patient, slotId: 'S-FAKE' }), { code: 'SLOT_NOT_FOUND' });
  });

  test('booking persists, is idempotent and prevents double booking', () => {
    const slotId = clinic.getAvailableSlots(db, clock, { date: TOMORROW, speciality: 'Pediatrics' }).doctors[0].slots[0].slotId;
    const first = clinic.bookAppointment(db, clock, { ...patient, slotId }, { idempotencyKey: 'idem-1' });
    assert.equal(first.status, 'confirmed');
    assert.match(first.reference, /^APT-20261212-/);

    const replay = clinic.bookAppointment(db, clock, { ...patient, slotId }, { idempotencyKey: 'idem-1' });
    assert.equal(replay.reference, first.reference);
    assert.equal(replay.alreadyProcessed, true);

    assert.throws(() => clinic.bookAppointment(db, clock, { ...patient, patientName: 'Someone Else', patientPhone: '555 000 1111', slotId }, { idempotencyKey: 'idem-2' }),
      (err) => err instanceof BusinessError && err.code === 'SLOT_UNAVAILABLE' && Array.isArray(err.details.alternatives));

    const count = db.prepare('SELECT COUNT(*) AS n FROM clinic_appointments WHERE slot_id = ?').get(slotId).n;
    assert.equal(count, 1);
    assert.equal(db.prepare('SELECT status FROM clinic_slots WHERE id = ?').get(slotId).status, 'booked');
  });

  test('same patient cannot be booked twice at the same time with different doctors', () => {
    const dateSlots = clinic.getAvailableSlots(db, clock, { date: '2026-12-16', speciality: 'General Practice' }).doctors[0].slots;
    const gp = dateSlots[0];
    clinic.bookAppointment(db, clock, { ...patient, patientPhone: '555-222-3333', slotId: gp.slotId }, { idempotencyKey: 'p1' });
    const peds = clinic.getAvailableSlots(db, clock, { date: '2026-12-16', speciality: 'Pediatrics' }).doctors[0].slots.find((s) => s.time === gp.time);
    if (peds) {
      assert.throws(() => clinic.bookAppointment(db, clock, { ...patient, patientPhone: '555-222-3333', slotId: peds.slotId }, { idempotencyKey: 'p2' }), { code: 'PATIENT_DOUBLE_BOOKED' });
    }
  });
});
