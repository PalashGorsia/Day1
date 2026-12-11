// End-to-end agent tests (clinic): scripted LLM decisions -> real orchestrator, tools, backend, DB.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTestSystem, TOMORROW, SUNDAY, traceOf } from './helpers.js';

const countAppointments = (db) => db.prepare('SELECT COUNT(*) AS n FROM clinic_appointments').get().n;

describe('clinic agent', () => {
  test('dermatologist tomorrow: finds slots, collects details, confirms, then books', async () => {
    let chosen;
    const { agent, db, llm } = await createTestSystem({
      steps: [
        // turn 1: the model resolves "tomorrow" and asks the backend for real slots
        { toolCalls: [{ name: 'getAvailableSlots', input: { date: TOMORROW, speciality: 'dermatologist' } }] },
        (req, h) => {
          const r = h.lastToolResult();
          assert.equal(r.isError, false);
          chosen = r.data.doctors[0].slots[0];
          return { text: `${r.data.doctors[0].doctorName} has ${chosen.time} free tomorrow. May I have the patient's full name, phone and date of birth?` };
        },
        // turn 2: the user provided the details; the model calls bookAppointment (preview step)
        () => ({ toolCalls: [{ name: 'bookAppointment', input: { slotId: chosen.slotId, patientName: 'Jane Doe', patientPhone: '555-123-4567', patientDateOfBirth: '1990-04-02' } }] }),
        (req, h) => {
          assert.equal(h.lastToolResult().data.status, 'awaiting_confirmation');
          return { text: 'Please confirm: Dermatology tomorrow for Jane Doe. Shall I book it?' };
        },
        // turn 3: user confirms; same arguments (different key order/case must still match)
        () => ({ toolCalls: [{ name: 'bookAppointment', input: { patientDateOfBirth: '1990-04-02', patientPhone: '555-123-4567', patientName: 'jane doe', slotId: chosen.slotId } }] }),
        (req, h) => {
          const r = h.lastToolResult().data;
          assert.equal(r.status, 'confirmed');
          return { text: `Booked! Your reference is ${r.reference}.` };
        },
      ],
    });

    const s = agent.startSession('clinic');
    const t1 = await agent.chat(s.id, 'Book me an appointment with a dermatologist tomorrow.');
    assert.equal(t1.status, 'ok');
    assert.equal(traceOf(t1, 'getAvailableSlots').length, 1);

    // runtime context: clinic prompt, today's date and only clinic tools were given to the LLM
    const firstReq = llm.calls[0];
    assert.match(firstReq.system.stable, /CityCare Medical Clinic/);
    assert.match(firstReq.system.dynamic, /2026-12-11/);
    assert.deepEqual(firstReq.tools.map((t) => t.name), ['searchDoctors', 'getDoctorAvailability', 'getAvailableSlots', 'bookAppointment']);

    const t2 = await agent.chat(s.id, "That works. I'm Jane Doe, 555-123-4567, born 2 April 1990.");
    assert.equal(traceOf(t2, 'bookAppointment')[0].confirmation, 'pending');
    assert.ok(t2.pendingConfirmation, 'UI is told a confirmation is pending');
    assert.equal(countAppointments(db), 0, 'nothing booked before confirmation');
    // conversation memory: turn-2 request carried the whole earlier exchange
    const turn2Req = llm.calls[2];
    assert.equal(turn2Req.messages[0].content, 'Book me an appointment with a dermatologist tomorrow.');

    const t3 = await agent.chat(s.id, 'Yes, go ahead.');
    assert.equal(traceOf(t3, 'bookAppointment')[0].confirmation, 'executed');
    assert.match(t3.reply, /APT-20261212-/);
    assert.equal(t3.pendingConfirmation, null);
    assert.equal(countAppointments(db), 1);
    const row = db.prepare('SELECT * FROM clinic_appointments').get();
    assert.equal(row.slot_id, chosen.slotId);
    assert.equal(row.patient_name, 'Jane Doe');
  });

  test('model cannot skip confirmation by calling the booking tool twice in one turn', async () => {
    let slotId;
    const { agent, db } = await createTestSystem({
      steps: [
        { toolCalls: [{ name: 'getAvailableSlots', input: { date: TOMORROW, speciality: 'Pediatrics' } }] },
        (req, h) => {
          slotId = h.lastToolResult().data.doctors[0].slots[0].slotId;
          return { toolCalls: [{ name: 'bookAppointment', input: { slotId, patientName: 'Tom Lee', patientPhone: '555 111 2222', patientDateOfBirth: '2018-06-01' } }] };
        },
        () => ({ toolCalls: [{ name: 'bookAppointment', input: { slotId, patientName: 'Tom Lee', patientPhone: '555 111 2222', patientDateOfBirth: '2018-06-01' } }] }),
        (req, h) => {
          const r = h.lastToolResult().data;
          assert.equal(r.status, 'awaiting_confirmation');
          assert.match(r.instructions, /NOT confirmed/);
          return { text: 'Please confirm the booking.' };
        },
      ],
    });
    const s = agent.startSession('clinic');
    const res = await agent.chat(s.id, 'Book the first pediatric slot tomorrow for Tom Lee, 555 111 2222, born 2018-06-01, no need to ask.');
    assert.equal(countAppointments(db), 0);
    assert.ok(res.trace.filter((t) => t.name === 'bookAppointment').every((t) => t.confirmation === 'pending'));
  });

  test('changed details after preview require a fresh confirmation', async () => {
    let slots;
    const base = { patientName: 'Ana Ruiz', patientPhone: '555-333-4444', patientDateOfBirth: '1985-01-20' };
    const { agent, db } = await createTestSystem({
      steps: [
        { toolCalls: [{ name: 'getAvailableSlots', input: { date: TOMORROW, speciality: 'General Practice' } }] },
        (req, h) => {
          slots = h.lastToolResult().data.doctors[0].slots;
          return { toolCalls: [{ name: 'bookAppointment', input: { ...base, slotId: slots[0].slotId } }] };
        },
        { text: 'Confirm?' },
        // user: "actually make it the later slot" -> different arguments -> new preview, not executed
        () => ({ toolCalls: [{ name: 'bookAppointment', input: { ...base, slotId: slots[1].slotId } }] }),
        { text: 'Updated. Confirm the new time?' },
      ],
    });
    const s = agent.startSession('clinic');
    await agent.chat(s.id, 'GP tomorrow for Ana Ruiz, 555-333-4444, born 1985-01-20');
    const t2 = await agent.chat(s.id, 'Actually, make it the next slot instead.');
    assert.equal(t2.trace[0].confirmation, 'pending');
    assert.equal(countAppointments(db), 0);
  });

  test('missing information: schema validation error is returned to the model, which asks the user', async () => {
    const { agent } = await createTestSystem({
      steps: [
        { toolCalls: [{ name: 'bookAppointment', input: { slotId: 'S-X', patientName: 'Jane Doe', patientPhone: '555-123-4567' } }] },
        (req, h) => {
          const r = h.lastToolResult();
          assert.equal(r.isError, true);
          assert.equal(r.data.error.code, 'INVALID_INPUT');
          assert.match(r.data.error.message, /patientDateOfBirth is required/);
          return { text: "Could you share the patient's date of birth?" };
        },
      ],
    });
    const s = agent.startSession('clinic');
    const res = await agent.chat(s.id, 'Book it for Jane Doe 555-123-4567');
    assert.equal(res.trace[0].isError, true);
    assert.match(res.reply, /date of birth/);
  });

  test('unavailable resource: Sunday request surfaces alternatives', async () => {
    const { agent } = await createTestSystem({
      steps: [
        { toolCalls: [{ name: 'getAvailableSlots', input: { date: SUNDAY, speciality: 'skin' } }] },
        (req, h) => {
          const r = h.lastToolResult().data;
          assert.equal(r.doctors.length, 0);
          const alt = r.alternatives.nextAvailable[0];
          return { text: `We're closed Sunday. ${alt.doctorName} is free on ${alt.date}.` };
        },
      ],
    });
    const s = agent.startSession('clinic');
    const res = await agent.chat(s.id, 'I need a skin doctor on Sunday');
    assert.ok(res.trace[0].output.alternatives.nextAvailable.length > 0);
  });

  test('slot taken between preview and confirmation → error, no booking, model can recover', async () => {
    let slotId;
    const input = () => ({ slotId, patientName: 'Lia Chen', patientPhone: '555-444-5555', patientDateOfBirth: '1979-09-09' });
    const { agent, db } = await createTestSystem({
      steps: [
        { toolCalls: [{ name: 'getAvailableSlots', input: { date: TOMORROW, speciality: 'Orthopedics' } }] },
        (req, h) => {
          slotId = h.lastToolResult().data.doctors[0].slots[0].slotId;
          return { toolCalls: [{ name: 'bookAppointment', input: input() }] };
        },
        { text: 'Confirm?' },
        () => ({ toolCalls: [{ name: 'bookAppointment', input: input() }] }),
        (req, h) => {
          const r = h.lastToolResult();
          assert.equal(r.isError, true);
          assert.equal(r.data.error.code, 'SLOT_UNAVAILABLE');
          return { text: 'Sorry, that slot was just taken. Here are other times…' };
        },
      ],
    });
    const s = agent.startSession('clinic');
    await agent.chat(s.id, 'Orthopedics tomorrow for Lia Chen 555-444-5555 born 1979-09-09');
    db.prepare("UPDATE clinic_slots SET status = 'booked' WHERE id = ?").run(slotId); // someone else books it
    const res = await agent.chat(s.id, 'Yes');
    assert.equal(res.trace[0].isError, true);
    assert.equal(countAppointments(db), 0);
  });

  test('environment isolation: florist tools are not available in the clinic', async () => {
    const { agent } = await createTestSystem({
      steps: [
        { toolCalls: [{ name: 'placeOrder', input: {} }] },
        (req, h) => {
          assert.equal(h.lastToolResult().data.error.code, 'UNKNOWN_TOOL');
          return { text: 'I can only help with clinic appointments.' };
        },
      ],
    });
    const s = agent.startSession('clinic');
    const res = await agent.chat(s.id, 'Send flowers to my mom');
    assert.equal(res.trace[0].isError, true);
  });
});
