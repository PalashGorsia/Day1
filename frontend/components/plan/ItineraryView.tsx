import { formatMoney } from '@/lib/api';
import type { Itinerary } from '@/lib/types';
import { SourceBadge } from '../SourceBadge';

const ICON: Record<string, string> = {
  transport: '✈️', sightseeing: '📍', activity: '🏄', meal: '🍽️', rest: '🛌', checkin: '🏨', checkout: '🧳', other: '•',
};

export function ItineraryView({ itinerary, currency }: { itinerary: Itinerary | null; currency: string }) {
  if (!itinerary) return <p className="muted">The day-wise itinerary appears here once the agent finishes planning.</p>;

  return (
    <div>
      <p>{itinerary.summary}</p>
      {itinerary.days.map((d) => (
        <div key={d.day} className="card day">
          <div className="day-head">
            <h3>Day {d.day}: {d.theme}</h3>
            <span className="small muted">{d.date ? new Date(`${d.date}T00:00:00`).toDateString() : ''}</span>
          </div>
          {d.weatherNote && <div className="small muted" style={{ marginBottom: 6 }}>🌤️ {d.weatherNote}</div>}
          {d.activities.map((a, i) => (
            <div key={i} className="activity">
              <span className="time">{a.time}</span>
              <div>
                <strong>{ICON[a.type] ?? '•'} {a.title}</strong>
                <div className="small">{a.description}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                {a.estimatedCost !== null && <div className="small">{formatMoney(a.estimatedCost, currency)}</div>}
                {a.estimatedCost !== null && <SourceBadge source={a.costSource} />}
              </div>
            </div>
          ))}
        </div>
      ))}
      {itinerary.tips.length > 0 && (
        <div className="card">
          <h4>Tips</h4>
          <ul style={{ margin: 0 }}>{itinerary.tips.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
      )}
      <div className="notice info small">{itinerary.dataDisclaimer}</div>
    </div>
  );
}
