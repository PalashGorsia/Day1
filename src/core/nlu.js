// Lightweight, dependency-free text understanding used by local (no-API-key) mode.
// Generic extractors only: dates, times, phone numbers, emails, person names, yes/no.
// Business vocabulary (specialities, flowers) lives in each environment's local planner.
import { addDays, isValidDate } from './clock.js';

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAY_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, hundred: 100,
};

/** Read "today" and the current time from the runtime system prompt. */
export function readClock(system) {
  const text = typeof system === 'string' ? system : `${system?.stable ?? ''}\n${system?.dynamic ?? ''}`;
  const date = text.match(/Current date:[^\n]*?(\d{4}-\d{2}-\d{2})/)?.[1];
  const time = text.match(/Current local time:\s*(\d{2}:\d{2})/)?.[1];
  return { today: date, nowTime: time };
}

/** Parse an explicit calendar date fragment: ISO, "2 April 1990", "April 2, 1990", "02/04/1990" (day first). */
export function parseDateFragment(fragment, today) {
  const s = String(fragment).trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1');
  let m = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) return valid(iso(+m[1], +m[2], +m[3]));
  m = s.match(new RegExp(`\\b(\\d{1,2})\\s*(?:of\\s+)?(${MONTH_RE})\\.?,?\\s*(\\d{4})?\\b`));
  if (m) return withYear(+m[1], MONTHS[m[2]], m[3], today);
  m = s.match(new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2}),?\\s*(\\d{4})?\\b`));
  if (m) return withYear(+m[2], MONTHS[m[1]], m[3], today);
  m = s.match(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/);
  if (m) return valid(iso(+m[3], +m[2], +m[1]));
  return null;
}

function valid(d) {
  return isValidDate(d) ? d : null;
}

function withYear(day, month, year, today) {
  if (year) return valid(iso(+year, month, day));
  if (!today) return null;
  const y = +today.slice(0, 4);
  const d = valid(iso(y, month, day));
  return d && d < today ? valid(iso(y + 1, month, day)) : d;
}

/** Date of birth with an explicit cue ("born", "DOB", "date of birth"). Returns { dob, rest }. */
export function extractDob(text, today) {
  const cue = /\b(?:born(?:\s+on)?|d\.?o\.?b\.?|date\s+of\s+birth(?:\s+is)?|birth\s*date(?:\s+is)?)\s*[:\-]?\s*(.+?)(?=[;\n]|,\s*(?:\D|$)|\.\s|\.?$)/i;
  const m = text.match(cue);
  if (m) {
    const dob = parseDateFragment(m[1], today);
    if (dob) return { dob, rest: text.replace(m[0], ' ') };
  }
  // Fallback: an explicit date more than a year in the past is a birth date, not an appointment date.
  if (today) {
    const any = text.match(new RegExp(`\\b\\d{4}-\\d{1,2}-\\d{1,2}\\b|\\b\\d{1,2}\\s+(?:${MONTH_RE})\\.?,?\\s+\\d{4}\\b|\\b(?:${MONTH_RE})\\.?\\s+\\d{1,2},?\\s+\\d{4}\\b|\\b\\d{1,2}/\\d{1,2}/\\d{4}\\b`, 'i'));
    const d = any && parseDateFragment(any[0], today);
    if (d && d < addDays(today, -365)) return { dob: d, rest: text.replace(any[0], ' ') };
  }
  return { dob: null, rest: text };
}

/** A future/near date for an appointment or delivery: today, tomorrow, weekday names, explicit dates. */
export function extractDate(text, today) {
  if (!today) return null;
  const s = text.toLowerCase();
  if (/\bday after tomorrow\b/.test(s)) return addDays(today, 2);
  if (/\b(tomorrow|tmrw|tmr)\b/.test(s)) return addDays(today, 1);
  if (/\b(today|tonight|this (?:morning|afternoon|evening))\b/.test(s)) return today;
  const inDays = s.match(/\bin\s+(\d+|a|one|two|three|four|five|six|seven)\s+days?\b/);
  if (inDays) return addDays(today, inDays[1] === 'a' ? 1 : Number(inDays[1]) || NUMBER_WORDS[inDays[1]]);
  if (/\bnext week\b/.test(s)) return addDays(today, 7 - new Date(`${today}T00:00:00Z`).getUTCDay() + 1); // next Monday
  const explicit = parseDateFragment(s, today);
  if (explicit) return explicit;
  const wd = s.match(new RegExp(`\\b(?:(next|this|coming|on)\\s+)?(${WEEKDAYS.join('|')}|${WEEKDAY_SHORT.join('|')})\\b`));
  if (wd) {
    let idx = WEEKDAYS.indexOf(wd[2]);
    if (idx < 0) idx = WEEKDAY_SHORT.indexOf(wd[2]);
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
    let ahead = (idx - dow + 7) % 7;
    if (ahead === 0) ahead = 7;
    return addDays(today, ahead);
  }
  return null;
}

/** Preferred time: exact "HH:MM", or { period }, or { earliest: true }. */
export function extractTime(text) {
  const s = text.toLowerCase();
  let m = s.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/);
  if (m) {
    let h = +m[1] % 12;
    if (m[3].startsWith('p')) h += 12;
    return { time: `${pad(h)}:${m[2] ?? '00'}` };
  }
  m = s.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (m) return { time: `${pad(+m[1])}:${m[2]}` };
  if (/\bnoon\b/.test(s)) return { time: '12:00' };
  m = s.match(/\bat\s+(\d{1,2})\b(?!\s*[-/.:\d])/);
  if (m && +m[1] >= 1 && +m[1] <= 12) {
    const h = +m[1] < 8 ? +m[1] + 12 : +m[1];
    return { time: `${pad(h)}:00` };
  }
  if (/\b(earliest|first available|first slot|soonest|asap|any ?time|any slot|whichever|doesn'?t matter)\b/.test(s)) return { earliest: true };
  if (/\bmorning\b/.test(s)) return { period: 'morning' };
  if (/\bafternoon\b/.test(s)) return { period: 'afternoon' };
  if (/\bevening\b/.test(s)) return { period: 'evening' };
  return null;
}

export function inPeriod(time, period) {
  if (period === 'morning') return time < '12:00';
  if (period === 'afternoon') return time >= '12:00' && time < '17:00';
  if (period === 'evening') return time >= '17:00';
  return true;
}

/** Phone number with 7-15 digits (dates removed first so they aren't mistaken for phones). */
export function extractPhone(text) {
  const cleaned = text.replace(/\b\d{4}-\d{1,2}-\d{1,2}\b/g, ' ').replace(/\b\d{1,2}[/.]\d{1,2}[/.]\d{4}\b/g, ' ');
  for (const m of cleaned.matchAll(/(\+?\d[\d\s\-().]{5,}\d)/g)) {
    const digits = m[1].replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15) return m[1].trim();
  }
  return null;
}

export function extractEmail(text) {
  return text.match(/[^\s@,;<>()]+@[^\s@,;<>()]+\.[a-z]{2,}/i)?.[0] ?? null;
}

const NAME_STOP = new Set(['Dr', 'Doctor', 'Mr', 'Mrs', 'Ms', 'I', 'Yes', 'No', 'Ok', 'Okay', 'The', 'A', 'An', 'Please', 'Thanks', 'Thank', 'Hi', 'Hello',
  'Today', 'Tomorrow', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Morning', 'Afternoon', 'Evening',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December', 'Card', 'Phone', 'Email']);

/** First capitalised name (1-4 words) right after any of the cue patterns. */
export function extractNameAfter(text, cues) {
  for (const cue of cues) {
    const re = new RegExp(`(?:^|[\\s,.;:(])(?:${cue})\\s*[:\\-]?\\s*`, 'gi');
    for (const m of text.matchAll(re)) {
      const after = text.slice(m.index + m[0].length);
      const n = after.match(/^([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,3})/);
      if (!n) continue;
      const words = n[1].split(/\s+/);
      while (words.length && NAME_STOP.has(words[words.length - 1])) words.pop();
      if (words.length && !NAME_STOP.has(words[0])) return words.join(' ');
    }
  }
  return null;
}

/** "Jane Doe, 555-123-4567, ..." — a capitalised full name directly followed by contact details. */
export function extractLeadingName(text) {
  for (const m of text.matchAll(/([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){1,3})\s*[,;-]\s*(?=\+?\d|[Bb]orn|DOB|[Dd]ob|[Pp]hone|[Tt]el|[Mm]obile)/g)) {
    const words = m[1].split(/\s+/);
    if (!words.some((w) => NAME_STOP.has(w))) return m[1];
  }
  return null;
}

export function parseNumberWord(word) {
  return NUMBER_WORDS[String(word).toLowerCase()] ?? null;
}

export function isAffirmative(text) {
  const s = text.trim().toLowerCase();
  return /^(yes|yeah|yep|yup|ya|sure|ok|okay|confirm|confirmed|correct|right|perfect|great|absolutely|definitely|go ahead|please do|do it|book it|place it|sounds good|that'?s (?:right|correct|fine|good)|looks good|all good)\b/.test(s)
    || /\b(i confirm|please confirm|yes,? please|go ahead|book it|place (?:the|my) order)\b/.test(s);
}

export function isNegative(text) {
  const s = text.trim().toLowerCase();
  return /^(no|nope|nah|cancel|stop|wait|don'?t|do not|not yet|hold on|change|actually)\b/.test(s);
}

export function isGreeting(text) {
  return /^\s*(hi|hello|hey|good (?:morning|afternoon|evening)|hola|namaste)\b[\s!.,]*$/i.test(text) || /^\s*(help|what can you do\??)\s*$/i.test(text);
}

/**
 * Weighted keyword intent score: patterns are [regex, weight]. Returns the total weight of
 * matching patterns and the position of the earliest match (to order mixed requests).
 */
export function scoreIntent(text, patterns) {
  let score = 0;
  let index = Infinity;
  for (const [re, weight] of patterns) {
    const m = re.exec(text);
    if (m) {
      score += weight;
      index = Math.min(index, m.index);
    }
  }
  return { score, index };
}

export function isClosing(text) {
  return /^\s*(thanks?|thank you|thx|ty|cheers|great|perfect|cool|awesome|ok(?:ay)?|bye|goodbye|that'?s all|that is all|nothing else|no,? (?:thanks|that'?s all|nothing else))\b[\s\w,'!.]*$/i.test(text)
    && !/\b(book|order|send|need|want|appointment|flowers?)\b/i.test(text);
}

export const money = (n) => `$${Number(n).toFixed(2)}`;
export const listJoin = (arr) => (arr.length <= 1 ? arr.join('') : `${arr.slice(0, -1).join(', ')} and ${arr[arr.length - 1]}`);
