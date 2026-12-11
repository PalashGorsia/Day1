'use client';

import { useState } from 'react';
import { formatMoney } from '@/lib/api';
import type { PlanSnapshot } from '@/lib/types';
import { ItineraryView } from './plan/ItineraryView';
import { FlightsView } from './plan/FlightsView';
import { HotelsView } from './plan/HotelsView';
import { PlacesView } from './plan/PlacesView';
import { WeatherView } from './plan/WeatherView';
import { BudgetView } from './plan/BudgetView';

const TABS = ['Itinerary', 'Budget', 'Flights', 'Hotels', 'Places', 'Weather'] as const;
type Tab = (typeof TABS)[number];

interface Props {
  snapshot: PlanSnapshot | null;
  onSave?: () => void;
  saving?: boolean;
  savedMessage?: string | null;
}

export function PlanPanel({ snapshot, onSave, saving, savedMessage }: Props) {
  const [tab, setTab] = useState<Tab>('Itinerary');

  if (!snapshot || snapshot.status === 'idle') {
    return (
      <div className="plan">
        <div className="empty-state" style={{ marginTop: 80 }}>
          <h3>Your trip plan will appear here</h3>
          <p>Flights, hotels, places, weather, a budget check and a day-wise itinerary, with live data clearly marked.</p>
        </div>
      </div>
    );
  }

  const r = snapshot.requirements;
  const currency = snapshot.budget?.currency ?? r.currency ?? 'INR';

  return (
    <div className="plan">
      <div className="plan-header">
        <div>
          <h2>{snapshot.itinerary?.title ?? (r.destination ? `Trip to ${r.destination}` : 'Trip plan')}</h2>
          <div className="small muted">
            {[r.origin && r.destination ? `${r.origin} → ${r.destination}` : r.destination,
              r.startDate && `${r.startDate}${r.endDate ? ` to ${r.endDate}` : ''}`,
              r.travellers && `${r.travellers} traveller(s)`,
              r.budget && `budget ${formatMoney(r.budget, currency)}`]
              .filter(Boolean)
              .join(' · ')}
          </div>
          {r.interests && r.interests.length > 0 && (
            <div className="chips" style={{ marginTop: 6 }}>
              {r.interests.map((i) => <span key={i} className="chip">{i}</span>)}
            </div>
          )}
        </div>
        {onSave && (
          <button className="primary" disabled={!snapshot.itinerary || saving} onClick={onSave}>
            {saving ? 'Saving…' : 'Save itinerary'}
          </button>
        )}
      </div>

      {savedMessage && <div className="notice ok">{savedMessage}</div>}
      {snapshot.status === 'needs_clarification' && (
        <div className="notice info">Waiting for: {snapshot.missingFields.join(', ')}</div>
      )}
      {snapshot.status === 'over_budget' && (
        <div className="notice error">The best plan found is still over budget. See the Budget tab and the agent&apos;s suggestions.</div>
      )}
      {snapshot.assumptions.length > 0 && (
        <div className="notice warn small">Assumptions: {snapshot.assumptions.join(' ')}</div>
      )}

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>

      {tab === 'Itinerary' && <ItineraryView itinerary={snapshot.itinerary} currency={currency} />}
      {tab === 'Budget' && <BudgetView budget={snapshot.budget} />}
      {tab === 'Flights' && <FlightsView result={snapshot.flights} selectedId={snapshot.budget?.selectedFlightId ?? null} />}
      {tab === 'Hotels' && <HotelsView result={snapshot.hotels} selectedId={snapshot.budget?.selectedHotelId ?? null} />}
      {tab === 'Places' && <PlacesView places={snapshot.places} />}
      {tab === 'Weather' && <WeatherView result={snapshot.weather} />}
    </div>
  );
}
