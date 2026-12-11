import { useEffect, useState } from 'react';
import { fetchBookings, type BookingRow } from '../../lib/api';

export function BookingsTable({ sessionId, refreshKey }: { sessionId?: string; refreshKey?: string }) {
  const [rows, setRows] = useState<BookingRow[]>([]);
  useEffect(() => {
    if (!sessionId) { setRows([]); return; }
    fetchBookings(sessionId).then(setRows).catch(() => setRows([]));
  }, [sessionId, refreshKey]);

  if (!rows.length) return <p className="hint">No bookings in this session yet.</p>;
  return (
    <table>
      <thead><tr><th>Ref</th><th>Type</th><th>Name</th><th>Status</th><th>Details</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.ref}>
            <td><strong>{r.ref}</strong></td><td>{r.type}</td><td>{r.customerName}</td><td>{r.status}</td>
            <td><small>{Object.entries(r.details).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</small></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
