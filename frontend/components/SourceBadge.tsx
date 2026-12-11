const LABELS: Record<string, string> = {
  live_api: 'Live API',
  estimate: 'Estimate',
  unavailable: 'Unavailable',
  unknown: 'Unknown',
  user_provided: 'From memory',
};

/** Visual marker that keeps live data and estimates clearly distinguished. */
export function SourceBadge({ source }: { source: string }) {
  return <span className={`badge ${source}`}>{LABELS[source] ?? source}</span>;
}
