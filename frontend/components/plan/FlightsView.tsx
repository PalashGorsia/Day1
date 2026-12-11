import { formatMoney } from '@/lib/api';
import type { FlightLeg, FlightOption, ToolResult } from '@/lib/types';
import { SourceBadge } from '../SourceBadge';
import { openBookingLink, ProviderStatus } from './ProviderStatus';

const time = (iso: string) => (iso.includes('T') ? iso.split('T')[1]!.slice(0, 5) : iso);
const date = (iso: string) => (iso.includes('T') ? iso.split('T')[0] : '');
const dur = (m: number | null) => (m === null ? '' : `${Math.floor(m / 60)}h ${m % 60}m`);

function Leg({ leg, label }: { leg: FlightLeg; label: string }) {
  return (
    <div className="small" style={{ marginTop: 6 }}>
      <span className="muted">{label}: </span>
      <strong>{leg.departureAirport} {time(leg.departureTime)}</strong> → <strong>{leg.arrivalAirport} {time(leg.arrivalTime)}</strong>
      <span className="muted"> · {date(leg.departureTime)} · {dur(leg.durationMinutes)} · {leg.stops === 0 ? 'non-stop' : `${leg.stops} stop(s)`} · {leg.flightNumbers.join(', ')}</span>
    </div>
  );
}

export function FlightsView({ result, selectedId }: { result: ToolResult<FlightOption[]> | null; selectedId: string | null }) {
  return (
    <div>
      <ProviderStatus result={result} what="flights" />
      {(result?.data ?? []).map((f) => (
        <div key={f.id} className={`card ${f.id === selectedId ? 'selected' : ''}`}>
          <div className="row">
            <div>
              <strong>{f.outbound.airline}</strong> {f.id === selectedId && <span className="badge user_provided">Recommended</span>}
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="price">{formatMoney(f.totalPrice, f.currency)}</div>
              <SourceBadge source="live_api" />
            </div>
          </div>
          <Leg leg={f.outbound} label="Outbound" />
          {f.inbound && <Leg leg={f.inbound} label="Return" />}
          <div className="row small muted" style={{ marginTop: 8 }}>
            <span>{f.priceNote} · via {f.provider}</span>
            {f.bookingUrl && (
              <button className="small" onClick={() => openBookingLink(f.bookingUrl!, `${f.outbound.airline} flight`)}>
                View on provider ↗
              </button>
            )}
          </div>
        </div>
      ))}
      {result?.fetchedAt && <p className="small muted">Fetched {new Date(result.fetchedAt).toLocaleString()}. Prices may change until booked.</p>}
    </div>
  );
}
