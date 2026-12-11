import { formatMoney } from '@/lib/api';
import type { HotelOption, ToolResult } from '@/lib/types';
import { SourceBadge } from '../SourceBadge';
import { openBookingLink, ProviderStatus } from './ProviderStatus';

export function HotelsView({ result, selectedId }: { result: ToolResult<HotelOption[]> | null; selectedId: string | null }) {
  return (
    <div>
      <ProviderStatus result={result} what="hotels" />
      {(result?.data ?? []).map((h) => (
        <div key={h.id} className={`card ${h.id === selectedId ? 'selected' : ''}`}>
          <div className="row">
            <div>
              <strong>{h.name}</strong> {h.id === selectedId && <span className="badge user_provided">Recommended</span>}
              <div className="small muted">
                {h.starRating ? `${'★'.repeat(Math.round(h.starRating))} · ` : ''}
                {h.guestRating ? `${h.guestRating}/5` : 'No rating'}
                {h.reviewCount ? ` (${h.reviewCount.toLocaleString()} reviews)` : ''}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="price">{formatMoney(h.totalPrice, h.currency)}</div>
              <div className="small muted">
                {formatMoney(h.pricePerNight, h.currency)}/night · {h.nights} night(s)
              </div>
              <SourceBadge source="live_api" />
            </div>
          </div>
          {h.amenities.length > 0 && (
            <div className="chips" style={{ marginTop: 8 }}>
              {h.amenities.map((a) => <span key={a} className="chip">{a}</span>)}
            </div>
          )}
          <div className="row small muted" style={{ marginTop: 8 }}>
            <span>via {h.provider}</span>
            {h.bookingUrl && (
              <button className="small" onClick={() => openBookingLink(h.bookingUrl!, h.name)}>View on provider ↗</button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
