// Clinic REST API — the same backend operations the agent tools use.
import express from 'express';
import * as svc from './service.js';

export function routes({ db, clock, wrap }) {
  const r = express.Router();
  r.get('/specialities', wrap(() => ({ specialities: svc.listSpecialities(db) })));
  r.get('/doctors', wrap((req) => svc.searchDoctors(db, clock, { speciality: req.query.speciality, name: req.query.name, date: req.query.date })));
  r.get('/doctors/:id/availability', wrap((req) => svc.getDoctorAvailability(db, clock, {
    doctorId: req.params.id, fromDate: req.query.from, days: req.query.days ? Number(req.query.days) : undefined,
  })));
  r.get('/slots', wrap((req) => svc.getAvailableSlots(db, clock, { date: req.query.date, doctorId: req.query.doctorId, speciality: req.query.speciality })));
  r.get('/appointments', wrap(() => ({ appointments: svc.listAppointments(db) })));
  r.get('/appointments/:reference', wrap((req) => svc.getAppointment(db, req.params.reference)));
  r.post('/appointments', wrap((req) => svc.bookAppointment(db, clock, req.body || {}, { idempotencyKey: req.get('Idempotency-Key') }), 201));
  return r;
}
