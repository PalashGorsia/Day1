/**
 * OpenWeather — geocoding + 5-day / 3-hour forecast.
 *
 * The free forecast only covers ~5 days ahead. Dates outside that window are
 * reported in `datesWithoutForecast` — we NEVER fill them with guesses.
 */
import { env } from '../config/env';
import type { ToolResult, WeatherDay, WeatherReport } from '../types/travel';
import { fetchJson } from '../utils/http';
import { logger } from '../utils/logger';

export interface WeatherParams {
  city: string;
  startDate: string;
  endDate: string;
}

interface ForecastItem {
  dt: number;
  main: { temp_min: number; temp_max: number };
  weather: { description: string }[];
  pop?: number;
}

export function datesInRange(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (d <= last && out.length < 60) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export async function getWeather(p: WeatherParams): Promise<ToolResult<WeatherReport>> {
  const base = { source: 'live_api' as const, provider: 'openweather', fetchedAt: new Date().toISOString() };
  if (!env.OPENWEATHER_API_KEY) {
    return { ...base, source: 'unavailable', status: 'unavailable', message: 'OPENWEATHER_API_KEY is not configured. No weather data available.' };
  }

  try {
    const geo = await fetchJson<{ lat: number; lon: number; name: string; country: string }[]>(
      'OpenWeather',
      `https://api.openweathermap.org/geo/1.0/direct?q=${encodeURIComponent(p.city)}&limit=1&appid=${env.OPENWEATHER_API_KEY}`,
    );
    const loc = geo[0];
    if (!loc) return { ...base, status: 'no_results', message: `Could not geocode "${p.city}"` };

    const fc = await fetchJson<{ list: ForecastItem[]; city: { timezone: number } }>(
      'OpenWeather',
      `https://api.openweathermap.org/data/2.5/forecast?lat=${loc.lat}&lon=${loc.lon}&units=metric&appid=${env.OPENWEATHER_API_KEY}`,
    );

    // Aggregate 3-hour slots into local calendar days.
    const byDate = new Map<string, ForecastItem[]>();
    for (const item of fc.list) {
      const local = new Date((item.dt + fc.city.timezone) * 1000).toISOString().slice(0, 10);
      byDate.set(local, [...(byDate.get(local) ?? []), item]);
    }

    const wanted = datesInRange(p.startDate, p.endDate);
    const days: WeatherDay[] = [];
    const missing: string[] = [];
    for (const date of wanted) {
      const slots = byDate.get(date);
      if (!slots?.length) {
        missing.push(date);
        continue;
      }
      const descriptions = slots.map((s) => s.weather[0]?.description ?? '');
      const mostCommon = descriptions.sort(
        (a, b) => descriptions.filter((x) => x === b).length - descriptions.filter((x) => x === a).length,
      )[0]!;
      days.push({
        date,
        tempMinC: Math.round(Math.min(...slots.map((s) => s.main.temp_min))),
        tempMaxC: Math.round(Math.max(...slots.map((s) => s.main.temp_max))),
        description: mostCommon,
        precipitationChance: Math.max(...slots.map((s) => s.pop ?? 0)),
      });
    }

    const report: WeatherReport = {
      city: loc.name,
      country: loc.country ?? null,
      days,
      datesWithoutForecast: missing,
      coverageNote:
        missing.length === 0
          ? 'Live forecast available for all travel dates.'
          : days.length === 0
            ? 'Travel dates are beyond the ~5-day forecast window. No live forecast is available yet.'
            : `Live forecast covers ${days.length} of ${wanted.length} travel days; later dates are beyond the forecast window.`,
    };
    return { ...base, status: days.length ? 'ok' : 'unavailable', data: report, message: report.coverageNote };
  } catch (err) {
    logger.warn({ err }, 'Weather lookup failed');
    return { ...base, source: 'unavailable', status: 'error', message: (err as Error).message };
  }
}
