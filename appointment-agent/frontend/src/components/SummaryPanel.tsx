import type { Appointment, LastBooking, PendingAction } from "../types";

interface Props {
  pending: PendingAction | null;
  lastBooking: LastBooking | null;
  appointments: Appointment[];
  busy: boolean;
  onSend: (text: string) => void;
  onRefresh: () => void;
}

const ACTION_LABEL: Record<string, string> = { book: "New booking", reschedule: "Reschedule", cancel: "Cancellation" };

function PendingCard({ pending, busy, onSend }: { pending: PendingAction; busy: boolean; onSend: (t: string) => void }) {
  const s = pending.summary;
  const rows: [string, string | undefined][] =
    pending.action === "book"
      ? [
          ["Service", `${s.service_name} (${s.duration_minutes} min)`],
          ["With", s.provider_name],
          ["Date", s.date_display],
          ["Time", `${s.time_display} · ${s.timezone}`],
          ["Name", s.customer_name],
          ["Phone", s.contact_number],
        ]
      : pending.action === "reschedule"
      ? [
          ["Booking", s.booking_id],
          ["From", s.from],
          ["To", s.to],
        ]
      : [
          ["Booking", s.booking_id],
          ["Service", s.service_name],
          ["When", s.when],
        ];
  return (
    <section className="card card-pending">
      <header>
        <span className="pill pill-warn">Awaiting your confirmation</span>
        <h3>{ACTION_LABEL[pending.action]}</h3>
      </header>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v ?? "—"}</dd>
          </div>
        ))}
      </dl>
      <div className="card-actions">
        <button className="btn btn-primary" disabled={busy} onClick={() => onSend("Yes, confirm")}>
          Confirm
        </button>
        <button className="btn" disabled={busy} onClick={() => onSend("No, I want to change something")}>
          Change
        </button>
      </div>
    </section>
  );
}

export function SummaryPanel({ pending, lastBooking, appointments, busy, onSend, onRefresh }: Props) {
  return (
    <aside className="summary">
      <h2>Appointment summary</h2>
      {pending && <PendingCard pending={pending} busy={busy} onSend={onSend} />}
      {lastBooking && (
        <section className={`card ${lastBooking.status === "cancelled" ? "card-cancelled" : "card-confirmed"}`}>
          <header>
            <span className={`pill ${lastBooking.status === "cancelled" ? "pill-muted" : "pill-ok"}`}>{lastBooking.status}</span>
            <h3 className="ref">{lastBooking.id}</h3>
          </header>
          <dl>
            <div><dt>Service</dt><dd>{lastBooking.service_name}</dd></div>
            <div><dt>With</dt><dd>{lastBooking.provider_name}</dd></div>
            <div><dt>When</dt><dd>{lastBooking.date_display} · {lastBooking.time_display}</dd></div>
            <div><dt>Name</dt><dd>{lastBooking.customer_name}</dd></div>
          </dl>
        </section>
      )}
      {!pending && !lastBooking && (
        <p className="muted small">Booking details appear here as the agent collects them. Nothing is booked until you confirm.</p>
      )}

      <div className="db-head">
        <h2>Saved in database</h2>
        <button className="link" onClick={onRefresh} title="Reload from SQLite">↻</button>
      </div>
      <ul className="db-list">
        {appointments.map((a) => (
          <li key={a.id} className={a.status}>
            <div className="db-top">
              <code>{a.id}</code>
              <span className={`pill pill-${a.status === "confirmed" ? "ok" : "muted"}`}>{a.status}</span>
            </div>
            <div className="db-detail">{a.service} · {a.provider}</div>
            <div className="db-detail muted">{a.customer} · {a.appointment_date} {a.appointment_time}</div>
          </li>
        ))}
      </ul>
    </aside>
  );
}
