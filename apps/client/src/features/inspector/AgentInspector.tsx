import type { ChatResponse } from '@booking/shared';

export function AgentInspector({ state }: { state: ChatResponse | null }) {
  if (!state) return <aside className="panel"><h2>Agent brain</h2><p className="hint">Send a message to see what the agent understood.</p></aside>;
  return (
    <aside className="panel">
      <h2>Agent brain</h2>
      <dl>
        <dt>Intent</dt><dd><span className={`tag ${state.intent}`}>{state.intent}</span></dd>
        <dt>Stage</dt><dd><code>{state.stage}</code></dd>
        <dt>Saved details</dt>
        <dd>
          {Object.keys(state.slots).length === 0 ? <em>none yet</em> : (
            <ul>{Object.entries(state.slots).map(([k, v]) => <li key={k}><b>{k}:</b> {String(v)}</li>)}</ul>
          )}
        </dd>
        <dt>Still needed</dt>
        <dd>{state.missingFields.length ? state.missingFields.join(', ') : <em>nothing</em>}</dd>
        <dt>Tools called this turn</dt>
        <dd>
          {state.toolTrace.length === 0 ? <em>none</em> : (
            <ul>{state.toolTrace.map((t, i) => <li key={i} className={t.ok ? 'ok' : 'bad'}>{t.ok ? '✓' : '✗'} {t.tool} <small>{t.ms}ms</small></li>)}</ul>
          )}
        </dd>
        {state.bookingRef && (<><dt>Booking</dt><dd><strong>{state.bookingRef}</strong></dd></>)}
      </dl>
    </aside>
  );
}
