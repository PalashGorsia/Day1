import type { PlaceResult, ToolResult } from '@/lib/types';
import { ProviderStatus } from './ProviderStatus';

export function PlacesView({ places }: { places: Record<string, ToolResult<PlaceResult[]>> }) {
  const entries = Object.entries(places);
  if (entries.length === 0) return <p className="muted">The agent has not searched for places yet.</p>;

  return (
    <div>
      {entries.map(([category, result]) => (
        <section key={category} style={{ marginBottom: 18 }}>
          <h3 style={{ textTransform: 'capitalize' }}>{category}</h3>
          <ProviderStatus result={result} what={category} />
          <div className="grid">
            {(result.data ?? []).map((p) => (
              <div key={p.id} className="card" style={{ marginBottom: 0 }}>
                <div className="row">
                  <strong>{p.name}</strong>
                  {p.rating !== null && <span className="small">⭐ {p.rating}</span>}
                </div>
                <div className="small muted">{p.category}{p.priceLevel ? ` · ${p.priceLevel}` : ''}</div>
                {p.summary && <p className="small" style={{ margin: '6px 0' }}>{p.summary}</p>}
                {p.address && <div className="small muted">{p.address}</div>}
                {p.mapsUrl && (
                  <a className="small" href={p.mapsUrl} target="_blank" rel="noopener noreferrer">Open in Google Maps ↗</a>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
