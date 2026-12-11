import { useEffect, useState } from 'react';
import { fetchBookings, type BookingRow } from '../../lib/api';
import { FlowerIcon, StethoscopeIcon } from '../../lib/icons';

const pretty = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
const HIDE = new Set(['doctorId', 'slotId', 'productId', 'unitPrice']);

export function BookingsTable({ sessionId, refreshKey }: { sessionId?: string; refreshKey?: string }) {
  const [rows, setRows] = useState<BookingRow[]>([]);
  useEffect(() => {
    if (!sessionId) { setRows([]); return; }
    fetchBookings(sessionId).then(setRows).catch(() => setRows([]));
  }, [sessionId, refreshKey]);

  if (!rows.length) return <div className="empty glass"><h3>No bookings yet</h3><p>Confirmed appointments and orders from this conversation will appear here.</p></div>;
  return (
    <div className="cards">
      {rows.map((r) => (
        <article key={r.ref} className="card glass">
          <header>
            <span className={`badge ${r.type}`}>{r.type === 'clinic' ? <StethoscopeIcon /> : <FlowerIcon />}</span>
            <div><strong>{r.ref}</strong><small>{r.customerName}</small></div>
            <span className={`status ${r.status}`}>{r.status}</span>
          </header>
          <dl>
            {Object.entries(r.details).filter(([k]) => !HIDE.has(k)).map(([k, v]) => (
              <div key={k}><dt>{pretty(k)}</dt><dd>{String(v)}</dd></div>
            ))}
          </dl>
        </article>
      ))}
    </div>
  );
}
