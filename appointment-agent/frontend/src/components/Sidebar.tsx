import type { Session } from "../types";

interface Props {
  sessions: Session[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
}

function when(ts: string) {
  const d = new Date(ts.endsWith("Z") ? ts : ts + "Z");
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function Sidebar({ sessions, activeId, onSelect, onNew }: Props) {
  return (
    <nav className="sidebar">
      <button className="btn btn-primary btn-block" onClick={onNew}>
        + New conversation
      </button>
      <h2>History</h2>
      <ul className="session-list">
        {sessions.map((s) => (
          <li key={s.id}>
            <button className={`session ${s.id === activeId ? "active" : ""}`} onClick={() => onSelect(s.id)}>
              <span className={`dot dot-${s.business_type ?? "none"}`} />
              <span className="session-title">{s.title}</span>
              <span className="session-meta">
                {s.business_type ?? "—"} · {when(s.updated_at)}
                {s.last_booking_id ? ` · ${s.last_booking_id}` : ""}
              </span>
            </button>
          </li>
        ))}
        {!sessions.length && <li className="muted small">No conversations yet.</li>}
      </ul>
    </nav>
  );
}
