import type { ToolResult } from '@/lib/types';

/** Shows why a data section is empty (not configured, API error, no results). */
export function ProviderStatus({ result, what }: { result: ToolResult<unknown> | null; what: string }) {
  if (!result) return <p className="muted">The agent has not searched for {what} in this conversation yet.</p>;
  if (result.status === 'ok') return null;
  const cls = result.status === 'no_results' ? 'info' : result.status === 'error' ? 'error' : 'warn';
  return (
    <div className={`notice ${cls}`}>
      <strong>{what[0]!.toUpperCase() + what.slice(1)} {result.status.replace('_', ' ')}</strong> ({result.provider}):{' '}
      {result.message ?? 'No data'}. Nothing has been invented in its place.
    </div>
  );
}

/** Explicit user approval before leaving to a provider's booking page. */
export function openBookingLink(url: string, label: string) {
  const ok = window.confirm(
    `You are about to open the provider's website for "${label}".\n\n` +
      'This app does NOT book or pay for anything. Prices can change. ' +
      'Any booking or payment happens only on the provider site, after you confirm there.\n\nContinue?',
  );
  if (ok) window.open(url, '_blank', 'noopener,noreferrer');
}
