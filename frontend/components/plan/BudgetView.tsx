import { formatMoney } from '@/lib/api';
import type { BudgetBreakdown } from '@/lib/types';
import { SourceBadge } from '../SourceBadge';

const LABELS: Record<string, string> = {
  flights: 'Flights',
  hotel: 'Hotel',
  food: 'Food',
  local_transport: 'Local transport',
  activities: 'Activities',
  miscellaneous: 'Miscellaneous',
};

export function BudgetView({ budget }: { budget: BudgetBreakdown | null }) {
  if (!budget) return <p className="muted">No budget has been calculated for this plan yet.</p>;
  const pct = budget.budgetLimit ? Math.min(100, (budget.total / budget.budgetLimit) * 100) : 0;
  const over = budget.withinBudget === false;

  return (
    <div>
      {budget.budgetLimit !== null && (
        <div className="card">
          <div className="row">
            <span>
              <strong>{formatMoney(budget.total, budget.currency)}</strong>
              <span className="muted"> of {formatMoney(budget.budgetLimit, budget.currency)} budget</span>
            </span>
            <span className={`badge ${over ? 'unavailable' : 'live_api'}`} style={over ? { color: 'var(--danger)', background: 'var(--danger-bg)' } : {}}>
              {over ? `Over by ${formatMoney(-(budget.difference ?? 0), budget.currency)}` : `Under by ${formatMoney(budget.difference, budget.currency)}`}
            </span>
          </div>
          <div className={`budget-bar ${over ? 'over' : ''}`}><div style={{ width: `${pct}%` }} /></div>
          <div className="small muted">
            {budget.travellers} traveller(s) · {budget.days} days / {budget.nights} nights · {formatMoney(budget.perPerson, budget.currency)} per person
          </div>
        </div>
      )}

      <table>
        <thead>
          <tr><th>Item</th><th>Source</th><th className="num">Amount</th></tr>
        </thead>
        <tbody>
          {budget.items.map((i) => (
            <tr key={i.category}>
              <td>
                <strong>{LABELS[i.category] ?? i.category}</strong>
                <div className="small muted">{i.note}</div>
              </td>
              <td><SourceBadge source={i.source} /></td>
              <td className="num">{formatMoney(i.amount, budget.currency)}</td>
            </tr>
          ))}
          <tr className="total">
            <td>Total{budget.hasUnknownItems ? ' (lower bound)' : ''}</td>
            <td />
            <td className="num">{formatMoney(budget.total, budget.currency)}</td>
          </tr>
        </tbody>
      </table>

      <ul className="small muted">
        {budget.assumptions.map((a) => <li key={a}>{a}</li>)}
      </ul>
    </div>
  );
}
