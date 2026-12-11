import type { ToolResult, WeatherReport } from '@/lib/types';
import { SourceBadge } from '../SourceBadge';
import { ProviderStatus } from './ProviderStatus';

export function WeatherView({ result }: { result: ToolResult<WeatherReport> | null }) {
  const report = result?.data;
  return (
    <div>
      {(!report || result?.status !== 'ok') && <ProviderStatus result={result} what="weather" />}
      {report && (
        <>
          <div className="row" style={{ marginBottom: 8 }}>
            <h3>{report.city}{report.country ? `, ${report.country}` : ''}</h3>
            <SourceBadge source={report.days.length ? 'live_api' : 'unavailable'} />
          </div>
          <div className={`notice ${report.datesWithoutForecast.length ? 'warn' : 'ok'}`}>{report.coverageNote}</div>
          <div className="grid">
            {report.days.map((d) => (
              <div key={d.date} className="card" style={{ marginBottom: 0 }}>
                <strong>{new Date(`${d.date}T00:00:00`).toDateString()}</strong>
                <div style={{ textTransform: 'capitalize' }}>{d.description}</div>
                <div className="small muted">
                  {d.tempMinC}°C – {d.tempMaxC}°C
                  {d.precipitationChance !== null ? ` · ${Math.round(d.precipitationChance * 100)}% rain chance` : ''}
                </div>
              </div>
            ))}
          </div>
          {report.datesWithoutForecast.length > 0 && (
            <p className="small muted">No forecast yet for: {report.datesWithoutForecast.join(', ')}</p>
          )}
        </>
      )}
    </div>
  );
}
