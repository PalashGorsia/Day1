// Clinic agent tools: thin adapters exposing backend operations to the LLM with clear
// descriptions and JSON input schemas. No business logic lives here.
import * as svc from './service.js';

const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Date in YYYY-MM-DD format' };

export const tools = [
  {
    name: 'searchDoctors',
    description:
      'Search the clinic\'s doctors by speciality (e.g. "dermatology", "dermatologist", "skin", "heart", "kids") and/or doctor name. ' +
      'Returns each doctor\'s id, speciality, fee, working days and hours. If a date is given, also returns how many free slots each doctor has that day. ' +
      'If nothing matches, returns the list of specialities the clinic offers. Call with no arguments to list all doctors.',
    inputSchema: {
      type: 'object',
      properties: {
        speciality: { type: 'string', description: 'Medical speciality or a plain-language description such as "skin doctor"' },
        name: { type: 'string', description: 'Full or partial doctor name' },
        date: { ...DATE, description: 'Optional date (YYYY-MM-DD) to include the number of free slots per doctor' },
      },
      additionalProperties: false,
    },
    execute: (args, ctx) => svc.searchDoctors(ctx.db, ctx.clock, args),
  },
  {
    name: 'getDoctorAvailability',
    description:
      'Get which days a specific doctor has free appointment slots over a date range (default: next 7 days from today). ' +
      'Use it to find a doctor\'s next available day or to suggest alternative dates. Returns per-day counts and first/last free times, not slot IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        doctorId: { type: 'string', description: 'Doctor id from searchDoctors, e.g. "D-SHARMA"' },
        fromDate: { ...DATE, description: 'Start date (YYYY-MM-DD); defaults to today' },
        days: { type: 'integer', minimum: 1, maximum: 21, description: 'Number of days to check (1-21, default 7)' },
      },
      required: ['doctorId'],
      additionalProperties: false,
    },
    execute: (args, ctx) => svc.getDoctorAvailability(ctx.db, ctx.clock, args),
  },
  {
    name: 'getAvailableSlots',
    description:
      'List free appointment slots (with slotId and time) on a given date, either for one doctor (doctorId) or for every doctor of a speciality. ' +
      'A slotId from this tool is required to book. If nothing is free, the result includes alternatives: the next available dates and other doctors of the same speciality.',
    inputSchema: {
      type: 'object',
      properties: {
        date: DATE,
        doctorId: { type: 'string', description: 'Doctor id from searchDoctors' },
        speciality: { type: 'string', description: 'Speciality, used when no specific doctor was chosen' },
      },
      required: ['date'],
      additionalProperties: false,
    },
    execute: (args, ctx) => svc.getAvailableSlots(ctx.db, ctx.clock, args),
  },
  {
    name: 'bookAppointment',
    description:
      'Book an appointment in a free slot. Requires confirmation: the first call validates the slot and patient details and returns status ' +
      '"awaiting_confirmation" with a summary (nothing is saved). Ask the user to confirm, then call again with identical arguments to book. ' +
      'Returns status "confirmed" with a reference number on success. Patient full name, phone number and date of birth are required.',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      properties: {
        slotId: { type: 'string', description: 'slotId from getAvailableSlots' },
        patientName: { type: 'string', minLength: 2, maxLength: 100, description: 'Patient\'s full name' },
        patientPhone: { type: 'string', minLength: 7, maxLength: 25, description: 'Patient\'s contact phone number' },
        patientDateOfBirth: { ...DATE, description: 'Patient\'s date of birth, YYYY-MM-DD' },
        patientEmail: { type: 'string', maxLength: 120, description: 'Optional email for the confirmation' },
        reason: { type: 'string', maxLength: 300, description: 'Optional short reason for the visit' },
      },
      required: ['slotId', 'patientName', 'patientPhone', 'patientDateOfBirth'],
      additionalProperties: false,
    },
    preview: (args, ctx) => svc.previewAppointmentPublic(ctx.db, ctx.clock, args),
    execute: (args, ctx) => svc.bookAppointment(ctx.db, ctx.clock, args, { idempotencyKey: ctx.idempotencyKey }),
  },
];
