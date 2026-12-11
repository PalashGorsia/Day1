// Timezone-aware clock. Injectable so tests can pin "today".
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function createClock({ timeZone = process.env.BUSINESS_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone, now } = {}) {
  const current = () => (now ? new Date(typeof now === 'function' ? now() : now) : new Date());

  const parts = () => {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const p = Object.fromEntries(fmt.formatToParts(current()).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  };

  return {
    timeZone,
    today: () => parts().date,
    nowTime: () => parts().time,
    addDays,
    weekday,
    isValidDate,
  };
}

export function isValidDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function weekday(date) {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
}
