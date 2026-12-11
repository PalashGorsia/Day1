// Local-mode planner for the clinic (used when no LLM API key is configured).
// Reads the conversation, extracts what the user has said so far, and decides the next tool
// call or reply. All facts in replies come from tool results.
import { ensure } from '../../core/llm/local.js';
import {
  extractDate, extractDob, extractTime, extractPhone, extractEmail, extractNameAfter, extractLeadingName,
  inPeriod, isAffirmative, isNegative, isGreeting, money, listJoin, scoreIntent,
} from '../../core/nlu.js';
import { weekday } from '../../core/clock.js';

const SPECIALITIES = [
  ['Dermatology', /\b(derm\w*|skin|rash\w*|acne|eczema|mole\w*)\b/i],
  ['Cardiology', /\b(cardio\w*|heart|chest pain|blood pressure|bp)\b/i],
  ['Pediatrics', /\b(p(a)?ediatric\w*|child|children|kid|kids|baby|infant|toddler|son|daughter)\b/i],
  ['Orthopedics', /\b(ortho\w*|bone\w*|joint\w*|knee\w*|back pain|fracture\w*|spine)\b/i],
  ['ENT', /\b(ent|ears?|earache|nose|throat|sinus\w*|otolaryng\w*)\b/i],
  ['General Practice', /\b(general (?:practice|physician|practitioner|medicine)|gp|family doctor|physician|fever|cold|flu|cough|check-?up)\b/i],
];
const UNKNOWN_SPECIALITY = /\b(neuro\w*|dentist\w*|dental|psychiatr\w*|psycholog\w*|gyn(a)?ecolog\w*|oncolog\w*|urolog\w*|ophthalmolog\w*|eye doctor|optometrist|endocrinolog\w*|gastro\w*|nephrolog\w*|radiolog\w*|surgeon|surgery|physiotherap\w*)\b/i;

const INTENT_PATTERNS = [
  [/\b(doctors?|dr\.?\s+[a-z]+|appointments?|clinic|specialists?|speciality|specialty|check-?up|consult\w*|medical|hospital|physician|symptoms?|sick|unwell|fever|pain)\b/i, 1],
  ...SPECIALITIES.map(([, re]) => [re, 1]),
  [UNKNOWN_SPECIALITY, 1],
];
// Family words ("my daughter") hint at paediatrics but are common in flower requests too.
const WEAK = /\b(child|children|kids?|son|daughter|baby)\b/i;

/** Local-mode intent score for routing in multi-business conversations. */
export function localIntent(text) {
  const strong = scoreIntent(text.replace(WEAK, ' '), INTENT_PATTERNS);
  if (strong.score) return strong;
  const weak = WEAK.exec(text);
  return weak ? { score: 0.5, index: weak.index } : strong;
}

const PATIENT_NAME_CUES = ["patient(?:'s)?\\s+name\\s+is", "patient(?:'s)?\\s+name", 'patient\\s+is', 'patient', 'name\\s+is', 'name', 'my name is', "i'm", 'i am', 'this is', 'it\'s for', 'for'];

/** Merge details from user messages; later messages override earlier ones. */
function understand(ctx) {
  const s = { speciality: null, unknownSpeciality: null, doctorName: null, date: null, time: null, wantsList: false, patientName: null, patientPhone: null, patientDob: null, patientEmail: null, reason: null };
  ctx.userTexts.forEach((raw, i) => {
    const isBookingText = i > ctx.lastConfirmedTurn; // a new booking starts after a confirmed one
    const { dob, rest } = extractDob(raw, ctx.today);
    if (dob) s.patientDob = dob;
    const phone = extractPhone(rest);
    if (phone) s.patientPhone = phone;
    const email = extractEmail(rest);
    if (email) s.patientEmail = email;
    const name = extractNameAfter(rest, PATIENT_NAME_CUES) || (phone || dob ? extractLeadingName(rest) : null);
    if (name) s.patientName = name;
    const reason = rest.match(/\breason(?:\s+for\s+(?:the\s+)?visit)?(?:\s+is)?\s*[:\-]?\s*([^.;\n]+)/i)?.[1];
    if (reason && !/^\s*(none|no|n\/a)\b/i.test(reason)) s.reason = reason.trim();
    if (!isBookingText) return;

    const withoutPhone = phone ? rest.replace(phone, ' ') : rest;
    const date = extractDate(withoutPhone, ctx.today);
    if (date) s.date = date;
    const time = extractTime(withoutPhone);
    if (time) s.time = time;
    const doc = withoutPhone.match(/\bdr\.?\s+([a-z]+)/i)?.[1] || withoutPhone.match(/\bdoctor\s+([A-Z][a-z]+)/)?.[1];
    if (doc && !/^(for|on|in|at|who|the|a|an|tomorrow|today|appointment|available|next)$/i.test(doc)) {
      s.doctorName = doc;
      s.speciality = null;
    }
    const spec = SPECIALITIES.find(([, re]) => re.test(withoutPhone));
    if (spec) {
      s.speciality = spec[0];
      s.unknownSpeciality = null;
      if (!doc) s.doctorName = null;
    } else {
      const unknown = withoutPhone.match(UNKNOWN_SPECIALITY)?.[0];
      if (unknown) {
        s.unknownSpeciality = unknown;
        s.speciality = null;
        s.doctorName = null;
      }
    }
    if (/\b(which|what|list|show|any)\b.*\b(doctors?|specialit(?:y|ies)|specialists?)\b/i.test(withoutPhone)) s.wantsList = true;
  });
  return s;
}

const slotLine = (s) => `${s.time} with ${s.doctorName}`;
const dayLabel = (date) => `${weekday(date)} ${date}`;

export function localPlanner(ctx) {
  const last = ctx.lastUserText;
  const s = understand(ctx);

  // 1) Result of a booking attempt made in this turn.
  const booking = ctx.inTurn('bookAppointment');
  if (booking) return { text: describeBooking(booking) };

  // 2) A preview is waiting for the user's answer.
  if (ctx.pending?.name === 'bookAppointment') {
    if (isAffirmative(last)) return { toolCalls: [{ name: 'bookAppointment', input: ctx.pending.input }] };
    if (isNegative(last) && !extractTime(last) && !extractDate(last, ctx.today) && !extractPhone(last)) {
      return { text: 'No problem — nothing has been booked. What would you like to change: the doctor, date, time or patient details?' };
    }
  }

  // 3) Work out who the user wants to see.
  let target = null;
  let doctor = null;
  if (s.doctorName) {
    const need = ensure(ctx, { name: 'searchDoctors', input: { name: s.doctorName } });
    if (need) return need;
    const found = ctx.find('searchDoctors', { name: s.doctorName }).data;
    if (!found.doctors?.length) {
      return { text: `I couldn't find a doctor called "${s.doctorName}". We have doctors in ${listJoin(found.availableSpecialities || [])}. Who would you like to see?` };
    }
    doctor = found.doctors[0];
    target = { doctorId: doctor.doctorId };
  } else if (s.speciality) {
    target = { speciality: s.speciality };
  } else if (s.unknownSpeciality) {
    const need = ensure(ctx, { name: 'searchDoctors', input: { speciality: s.unknownSpeciality } });
    if (need) return need;
    const found = ctx.find('searchDoctors', { speciality: s.unknownSpeciality }).data;
    if (!found.doctors?.length) {
      return { text: `Sorry, CityCare doesn't have a ${s.unknownSpeciality} specialist. We offer ${listJoin(found.availableSpecialities)}. Would one of these help?` };
    }
    target = { speciality: s.unknownSpeciality };
  } else {
    const help = 'Tell me which kind of doctor (or your symptom) and which day, and I\'ll find you a slot — e.g. "a dermatologist tomorrow".';
    if (isGreeting(last) && !s.date) return { text: `Hello! I'm Ava from CityCare Medical Clinic. ${help}` };
    const clinicIntent = s.date || s.wantsList || /\b(doctors?|appointments?|book\w*|see|visit|specialists?|clinic|consult\w*|availab\w*|slots?|check-?up|sick|unwell|pain)\b/i.test(last);
    if (!clinicIntent || /\b(flowers?|roses?|bouquets?|lil(?:y|ies)|tulips?)\b/i.test(last)) {
      return { text: `Sorry, I can only help with doctor appointments at CityCare Medical Clinic — I can't help with that. ${help}` };
    }
    const need = ensure(ctx, { name: 'searchDoctors', input: {} });
    if (need) return need;
    const all = ctx.find('searchDoctors', {}).data.doctors;
    const lines = all.map((d) => `- **${d.speciality}** — ${d.name} (${d.worksOn}, ${d.hours}, fee ${money(d.consultationFee)})`);
    return { text: `Here are our doctors:\n${lines.join('\n')}\n\nWhich speciality would you like${s.date ? ` on ${dayLabel(s.date)}` : ', and on which day'}?` };
  }

  // 4) No date yet: show availability and ask for a day.
  if (!s.date) {
    if (doctor) {
      const input = { doctorId: doctor.doctorId, days: 14 };
      const need = ensure(ctx, { name: 'getDoctorAvailability', input });
      if (need) return need;
      const res = ctx.find('getDoctorAvailability', input);
      if (!res.ok) return { text: res.data.error.message };
      const days = res.data.availableDays.slice(0, 5).map((d) => `- ${d.weekday} ${d.date}: ${d.availableSlots} free (${d.firstSlot}–${d.lastSlot})`);
      if (!days.length) return { text: `${doctor.name} has no free slots in the next two weeks. Would you like another ${doctor.speciality} doctor?` };
      return { text: `${doctor.name} (${doctor.speciality}, fee ${money(doctor.consultationFee)}) is next available:\n${days.join('\n')}\n\nWhich day suits you?` };
    }
    const input = { speciality: target.speciality };
    const need = ensure(ctx, { name: 'searchDoctors', input });
    if (need) return need;
    const docs = ctx.find('searchDoctors', input).data.doctors;
    const lines = docs.map((d) => `- ${d.name} — ${d.worksOn}, ${d.hours}, fee ${money(d.consultationFee)}`);
    return { text: `Our ${docs[0].speciality} doctors:\n${lines.join('\n')}\n\nWhich day would you like to come in?` };
  }

  // 5) Fetch real slots for the date.
  const slotInput = { date: s.date, ...target };
  const need = ensure(ctx, { name: 'getAvailableSlots', input: slotInput });
  if (need) return need;
  const slotsRes = ctx.find('getAvailableSlots', slotInput);
  if (!slotsRes.ok) return { text: `${slotsRes.data.error.message} Which other day would you like?` };
  const data = slotsRes.data;
  if (!data.doctors.length) {
    const alt = data.alternatives?.nextAvailable ?? [];
    const others = data.alternatives?.otherDoctorsSameDay ?? [];
    const lines = [
      ...others.map((o) => `- ${o.doctorName} on ${dayLabel(s.date)} (${o.availableSlots} free)`),
      ...[...alt].sort((a, b) => a.date.localeCompare(b.date)).map((a) => `- ${a.doctorName} on ${a.weekday} ${a.date} (from ${a.firstSlot})`),
    ];
    return { text: `Sorry, there are no free slots on ${dayLabel(s.date)}${weekday(s.date) === 'Sunday' ? ' (the clinic is closed on Sundays)' : ''}.${lines.length ? ` The nearest options are:\n${lines.join('\n')}\n\nWould one of these work?` : ' Please try another day.'}` };
  }

  const slots = data.doctors
    .flatMap((d) => d.slots.map((x) => ({ ...x, doctorId: d.doctorId, doctorName: d.doctorName, fee: d.consultationFee })))
    .sort((a, b) => a.time.localeCompare(b.time));
  let chosen = null;
  if (s.time?.time) chosen = slots.find((x) => x.time === s.time.time);
  else if (s.time?.period) chosen = slots.find((x) => inPeriod(x.time, s.time.period));
  else if (s.time?.earliest) chosen = slots[0];

  const missing = [
    !s.patientName && "the patient's full name",
    !s.patientPhone && 'a phone number',
    !s.patientDob && "the patient's date of birth",
  ].filter(Boolean);

  if (!chosen) {
    const byDoctor = data.doctors.map((d) => `- **${d.doctorName}** (${d.speciality}, ${money(d.consultationFee)}): ${d.slots.map((x) => x.time).join(', ')}`);
    const intro = s.time?.time
      ? `${s.time.time} isn't available on ${dayLabel(s.date)}. Free times are:`
      : s.time?.period ? `There are no ${s.time.period} slots on ${dayLabel(s.date)}. Free times are:` : `Free slots on ${dayLabel(s.date)}:`;
    const ask = missing.length ? ` Which time would you like? I'll also need ${listJoin(missing)}.` : ' Which time would you like?';
    return { text: `${intro}\n${byDoctor.join('\n')}\n\n${ask.trim()}` };
  }

  if (missing.length) {
    return { text: `${slotLine(chosen)} on ${dayLabel(s.date)} is free. To book it I need ${listJoin(missing)}.` };
  }

  // 6) Everything collected: preview the booking (the orchestrator asks the user to confirm).
  return {
    toolCalls: [{
      name: 'bookAppointment',
      input: {
        slotId: chosen.slotId,
        patientName: s.patientName,
        patientPhone: s.patientPhone,
        patientDateOfBirth: s.patientDob,
        ...(s.patientEmail ? { patientEmail: s.patientEmail } : {}),
        ...(s.reason ? { reason: s.reason } : {}),
      },
    }],
  };
}

function describeBooking(call) {
  const d = call.data;
  if (!call.ok) {
    const alts = d.error.details?.alternatives;
    return `${d.error.message}${alts?.length ? ` Other free times that day: ${alts.map((a) => a.time).join(', ')}. Which would you like?` : ''}`;
  }
  if (d.status === 'awaiting_confirmation') {
    const x = d.summary;
    return `Please confirm this appointment:\n- **${x.doctor}** (${x.speciality})\n- ${x.weekday} ${x.date}, ${x.time}\n- Patient: ${x.patientName}, born ${x.patientDateOfBirth}, phone ${x.patientPhone}${x.patientEmail ? `, ${x.patientEmail}` : ''}\n${x.reason ? `- Reason: ${x.reason}\n` : ''}- Consultation fee: ${money(x.consultationFee)} (payable at the clinic)\n\nShall I book it? (yes / no)`;
  }
  if (d.status === 'confirmed') {
    return `✅ Your appointment is booked! Reference **${d.reference}** — ${d.doctor} (${d.speciality}) on ${d.weekday} ${d.date} at ${d.time}. Please arrive 10 minutes early. Anything else?`;
  }
  return 'Something unexpected happened with the booking. Please try again.';
}
