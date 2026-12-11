'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Header } from '@/components/Header';
import { api, formatMoney } from '@/lib/api';
import { useRequireAuth } from '@/lib/auth';
import type { TripSummary } from '@/lib/types';

export default function TripsPage() {
  const { user, loading } = useRequireAuth();
  const [trips, setTrips] = useState<TripSummary[] | null>(null);
  const [prefs, setPrefs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    Promise.all([api.listTrips(), api.getPreferences()])
      .then(([t, p]) => {
        setTrips(t.trips);
        setPrefs(p.preferences);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    if (user) load();
  }, [user]);

  if (loading || !user) return null;

  return (
    <>
      <Header />
      <div className="page">
        <h1>My trips</h1>
        <p className="muted">Saved itineraries form your travel history. The agent uses them as long-term memory for follow-up questions.</p>
        {error && <div className="notice error">{error}</div>}
        {trips && trips.length === 0 && <p>No saved trips yet. Plan one and click <strong>Save itinerary</strong>.</p>}

        <div className="grid">
          {trips?.map((t) => (
            <div key={t.id} className="card">
              <div className="row">
                <Link href={`/trips/${t.id}`}><strong>{t.title}</strong></Link>
                <span className="badge user_provided">{t.status}</span>
              </div>
              <div className="small muted">
                {t.origin ? `${t.origin} → ` : ''}{t.destination}
                {t.start_date ? ` · ${t.start_date} to ${t.end_date ?? '?'}` : ''}
                {t.travellers ? ` · ${t.travellers} traveller(s)` : ''}
              </div>
              <div style={{ marginTop: 8 }}>
                Est. <strong>{formatMoney(t.estimated_total ? Number(t.estimated_total) : null, t.currency)}</strong>
                {t.budget_limit && <span className="muted"> / budget {formatMoney(Number(t.budget_limit), t.currency)}</span>}
              </div>
              <div className="row" style={{ marginTop: 10, justifyContent: 'flex-start' }}>
                <select
                  value={t.status}
                  style={{ width: 'auto' }}
                  onChange={async (e) => {
                    await api.updateTripStatus(t.id, e.target.value as 'saved' | 'completed' | 'cancelled');
                    load();
                  }}
                >
                  <option value="saved">saved</option>
                  <option value="completed">completed</option>
                  <option value="cancelled">cancelled</option>
                </select>
                <button
                  className="small"
                  onClick={async () => {
                    if (window.confirm(`Delete "${t.title}"?`)) {
                      await api.deleteTrip(t.id);
                      load();
                    }
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>

        <h2 style={{ marginTop: 28 }}>Remembered preferences</h2>
        <p className="muted small">Learned automatically from your conversations (e.g. food or hotel preferences).</p>
        {Object.keys(prefs).length === 0 ? (
          <p className="muted">Nothing remembered yet.</p>
        ) : (
          <table style={{ maxWidth: 640 }}>
            <tbody>
              {Object.entries(prefs).map(([k, v]) => (
                <tr key={k}>
                  <td><strong>{k}</strong></td>
                  <td>{v}</td>
                  <td className="num">
                    <button className="small" onClick={async () => { await api.deletePreference(k); load(); }}>Forget</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
