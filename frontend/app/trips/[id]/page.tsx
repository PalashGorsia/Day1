'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Header } from '@/components/Header';
import { PlanPanel } from '@/components/PlanPanel';
import { api } from '@/lib/api';
import { useRequireAuth } from '@/lib/auth';
import type { Trip } from '@/lib/types';

export default function TripDetailPage() {
  const { user, loading } = useRequireAuth();
  const { id } = useParams<{ id: string }>();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user && id) api.getTrip(id).then((r) => setTrip(r.trip)).catch((e) => setError(e.message));
  }, [user, id]);

  if (loading || !user) return null;

  return (
    <>
      <Header />
      <div className="page">
        <Link href="/trips">← Back to my trips</Link>
        {error && <div className="notice error" style={{ marginTop: 12 }}>{error}</div>}
        {trip && (
          <>
            <p className="small muted" style={{ marginTop: 12 }}>
              Saved {new Date(trip.created_at).toLocaleString()}. Prices were live when fetched and may have changed since.
            </p>
            <div className="card" style={{ padding: 0 }}>
              <PlanPanel snapshot={trip.plan} />
            </div>
          </>
        )}
      </div>
    </>
  );
}
