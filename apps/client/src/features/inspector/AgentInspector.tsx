import type { ChatResponse } from '@booking/shared';

const STEPS = ['Details', 'Availability', 'Confirm', 'Booked'];
const STEP_OF: Record<string, number> = { COLLECTING: 0, INTENT_DETECTED: 0, CHECKING_AVAILABILITY: 1, AWAITING_CONFIRMATION: 2, BOOKED: 3 };

export function AgentInspector({ state }: { state: ChatResponse | null }) {
  const step = state ? (STEP_OF[state.stage] ?? -1) : -1;
  const slots = state ? Object.entries(state.slots) : [];
  return (
    <aside className="panel glass" aria-label="Agent inspector">
      <div className="panel-head">
        <h3>Agent brain</h3>
        <span className={`tag ${state?.intent ?? 'unknown'}`}>{state?.intent ?? 'waiting'}</span>
      </div>

      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i < step ? 'done' : i === step ? 'now' : ''}>
            <span className="dot">{i < step ? '✓' : i + 1}</span>
            <em>{s}</em>
          </li>
        ))}
      </ol>

      <h4>Saved details</h4>
      {slots.length === 0 ? <p className="muted">Nothing saved yet.</p> : (
        <div className="kv">
          {slots.map(([k, v]) => (<div key={k}><small>{k}</small><span>{String(v)}</span></div>))}
        </div>
      )}

      <h4>Still needed</h4>
      {state && state.missingFields.length ? (
        <div className="pills">{state.missingFields.map((f) => <span key={f} className="pill">{f}</span>)}</div>
      ) : <p className="muted">{state ? 'All set ✓' : '—'}</p>}

      <h4>Tools this turn</h4>
      {state && state.toolTrace.length ? (
        <ul className="trace">
          {state.toolTrace.map((t, i) => (
            <li key={i} className={t.ok ? 'ok' : 'bad'}><span>{t.ok ? '●' : '✕'}</span>{t.tool}<small>{t.ms}ms</small></li>
          ))}
        </ul>
      ) : <p className="muted">None</p>}
    </aside>
  );
}
