import type { AgentEvent } from '@/lib/types';

/**
 * Live view of the agent's reasoning loop: which graph node ran, which tools
 * the LLM decided to call (with arguments), what came back, and each decision.
 */
export function AgentTrace({ events, running }: { events: AgentEvent[]; running: boolean }) {
  const visible = events.filter((e) => e.type !== 'final');
  if (visible.length === 0 && !running) return null;

  return (
    <details className="trace" open={running}>
      <summary>
        {running && <span className="spinner" />}
        Agent trace ({visible.length} steps){running ? ': working…' : ''}
      </summary>
      <ol>
        {visible.map((e, i) => {
          switch (e.type) {
            case 'step':
              return <li key={i} className="step"><span className="muted">[{e.node}]</span> {e.message}</li>;
            case 'decision':
              return <li key={i} className="decision">🧠 {e.message}</li>;
            case 'tool_call':
              return (
                <li key={i} className="tool_call">
                  🔧 <code>{e.tool}</code> <span className="muted">{JSON.stringify(e.args)}</span>
                </li>
              );
            case 'tool_result':
              return (
                <li key={i} className={`tool_result ${e.status === 'ok' ? '' : 'bad'}`}>
                  {e.status === 'ok' ? '✅' : '⚠️'} {e.tool}: {e.message}
                </li>
              );
            case 'error':
              return <li key={i} className="error">❌ {e.message}</li>;
            default:
              return null;
          }
        })}
      </ol>
    </details>
  );
}
